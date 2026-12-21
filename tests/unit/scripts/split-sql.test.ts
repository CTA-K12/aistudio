/** @jest-environment node */

import { splitSqlStatements } from "@/scripts/db/split-sql"

describe("splitSqlStatements (psql-like)", () => {
  it("splits plain statements and drops comment-only chunks", () => {
    expect(
      splitSqlStatements("-- header\nCREATE TABLE a (id int);\n\n/* note */\nINSERT INTO a VALUES (1);\n-- trailing\n")
    ).toEqual(["-- header\nCREATE TABLE a (id int);", "/* note */\nINSERT INTO a VALUES (1);"])
  })

  it("keeps a DO $$ block with inner semicolons whole", () => {
    const sql = [
      "DO $$",
      "BEGIN",
      "    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 't') THEN",
      "        CREATE TRIGGER t BEFORE UPDATE ON x FOR EACH ROW EXECUTE FUNCTION f();",
      "    END IF;",
      "END $$;",
      "SELECT 1;",
    ].join("\n")
    const statements = splitSqlStatements(sql)
    expect(statements).toHaveLength(2)
    expect(statements[0]).toMatch(/^DO \$\$[\s\S]*END \$\$;$/)
    expect(statements[1]).toBe("SELECT 1;")
  })

  it("respects tagged dollar quotes, string literals with ; and escaped quotes", () => {
    const sql = [
      "CREATE FUNCTION f() RETURNS text AS $body$ SELECT 'a;b'; $body$ LANGUAGE sql;",
      "INSERT INTO t VALUES ('it''s; fine', \"col;name\");",
      "SELECT '-- not a comment;';",
    ].join("\n")
    expect(splitSqlStatements(sql)).toEqual([
      "CREATE FUNCTION f() RETURNS text AS $body$ SELECT 'a;b'; $body$ LANGUAGE sql;",
      "INSERT INTO t VALUES ('it''s; fine', \"col;name\");",
      "SELECT '-- not a comment;';",
    ])
  })

  it("does not treat $1-style parameters as dollar quotes", () => {
    expect(splitSqlStatements("PREPARE p AS SELECT $1; SELECT 2;")).toEqual([
      "PREPARE p AS SELECT $1;",
      "SELECT 2;",
    ])
  })
})
