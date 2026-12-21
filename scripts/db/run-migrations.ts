/**
 * Database Migration Runner for Local Development
 * Issue #607 - Local Development Environment
 *
 * This script runs database migrations against the local PostgreSQL instance.
 * It mirrors the logic in the AWS Lambda db-init-handler but runs locally.
 *
 * Usage:
 *   bun run db:migrate          # Run all pending migrations
 *   npm run db:migrate          # Same with npm
 *   tsx scripts/db/run-migrations.ts  # Direct execution
 *
 * Environment Variables:
 *   DATABASE_URL - PostgreSQL connection string (default: local docker)
 *   DB_SSL - Set to 'false' for local development without SSL
 */


import path from "node:path";
import postgres from "postgres";
import { scriptLogger as log } from "./script-logger";
import { INITIAL_SETUP_FILES, MIGRATION_FILES, SCHEMA_DIR } from "./migration-manifest";
import { validatedFs } from "@/lib/filesystem/validated-fs";
import { databaseSslMode } from "@/lib/db/ssl-mode";
import { splitSqlStatements } from "./split-sql";

// Default to local PostgreSQL connection
const DATABASE_URL =
  process.env.DATABASE_URL ||
  "postgresql://postgres:postgres@localhost:5432/aistudio";
const sslMode = databaseSslMode();

const schemaPath = path.join(process.cwd(), SCHEMA_DIR);

async function executeStatements(
  sql: ReturnType<typeof postgres>,
  statements: string[]
): Promise<void> {
  for (const statement of statements) {
    const trimmed = statement.trim();
    if (!trimmed || trimmed === ";") continue;

    try {
      await sql.unsafe(trimmed);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const isIdempotentConflict =
        message.includes("already exists") ||
        message.includes("duplicate key");
      if (!isIdempotentConflict) throw error;
    }
  }
}

async function main(): Promise<void> {
  log.section("AI Studio - Database Migration Runner");
  log.info("Database", { url: DATABASE_URL.replace(/:\/\/.*@/, "://*****@") });
  log.info("SSL", { mode: sslMode === false ? "off" : sslMode });

  const sql = postgres(DATABASE_URL, {
    ssl: sslMode,
    max: 1,
    idle_timeout: 20,
    connect_timeout: 10,
  });

  try {
    // Test connection
    log.info("Testing database connection...");
    await sql`SELECT 1`;
    log.success("Connection successful");

    // Ensure migration_log table exists
    await sql`
      CREATE TABLE IF NOT EXISTS migration_log (
        id SERIAL PRIMARY KEY,
        step_number INTEGER NOT NULL,
        description TEXT NOT NULL,
        sql_executed TEXT,
        status VARCHAR(20) DEFAULT 'pending',
        error_message TEXT,
        executed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `;

    // A brand-new database (QA/prod on the CTA cluster) has no schema yet:
    // apply the initial setup files (001-005) first, as the Docker init script
    // does locally. Guarded on the users table so an existing database is
    // never touched by them.
    await runInitialSetupIfEmpty(sql);

    // Get already-run migrations
    const completedMigrations = await sql`
      SELECT description FROM migration_log WHERE status = 'completed'
    `;
    const completedSet = new Set(completedMigrations.map((r) => r.description));

    log.info("Processing migrations...");

    let runCount = 0;
    let skipCount = 0;
    let failCount = 0;

    for (const migrationFile of MIGRATION_FILES) {
      if (completedSet.has(migrationFile)) {
        log.debug(`SKIP: ${migrationFile} (already run)`);
        skipCount++;
        continue;
      }

      const filePath = path.join(schemaPath, migrationFile);

      if (!validatedFs.existsSync(filePath)) {
        log.warn(`Migration file not found: ${migrationFile}`);
        continue;
      }

      log.info(`Running: ${migrationFile}`);
      const startTime = Date.now();

      try {
        const sqlContent = validatedFs.readFileSync(filePath, "utf8");

        // Split and execute statements
        await executeStatements(sql, splitSqlStatements(sqlContent));

        // Record success
        const duration = Date.now() - startTime;
        await sql`
          INSERT INTO migration_log (step_number, description, sql_executed, status)
          SELECT COALESCE(MAX(step_number), 0) + 1, ${migrationFile}, 'File executed', 'completed'
          FROM migration_log
        `;

        log.success(`${migrationFile} (${duration}ms)`);
        runCount++;
      } catch (err: unknown) {
        const error = err as Error;
        log.fail(`${migrationFile}: ${error.message}`);
        failCount++;

        // Record failure
        await sql`
          INSERT INTO migration_log (step_number, description, sql_executed, status, error_message)
          SELECT COALESCE(MAX(step_number), 0) + 1, ${migrationFile}, 'File execution failed', 'failed', ${error.message}
          FROM migration_log
        `;

        throw error;
      }
    }

    log.section("Migration Summary");
    log.info("Results", {
      run: runCount,
      skipped: skipCount,
      failed: failCount,
      total: MIGRATION_FILES.length,
    });
  } finally {
    await sql.end();
  }
}

async function runInitialSetupIfEmpty(sql: ReturnType<typeof postgres>): Promise<void> {
  const [row] = await sql<{ exists: boolean }[]>`
    SELECT to_regclass('public.users') IS NOT NULL AS exists
  `;
  if (row?.exists) return;

  log.section("Empty database: applying initial setup files");
  for (const setupFile of INITIAL_SETUP_FILES) {
    const filePath = path.join(schemaPath, setupFile);
    if (!validatedFs.existsSync(filePath)) {
      throw new Error(`Initial setup file not found: ${setupFile}`);
    }
    log.info(`Running: ${setupFile}`);
    const sqlContent = validatedFs.readFileSync(filePath, "utf8");
    await executeStatements(sql, splitSqlStatements(sqlContent));
    await sql`
      INSERT INTO migration_log (step_number, description, sql_executed, status)
      SELECT COALESCE(MAX(step_number), 0) + 1, ${setupFile}, 'File executed', 'completed'
      FROM migration_log
    `;
    log.success(setupFile);
  }
}


main().catch((error) => {
  log.error("Migration failed", { error: error.message });
  process.exit(1);
});
