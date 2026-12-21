/**
 * TLS mode for the database connection, from DB_SSL:
 * - "false": no TLS (local Docker database only)
 * - "verify-full": TLS and verify the server certificate against the system
 *   CA store, as the CTA cluster's Percona servers expect (fork)
 * - anything else: TLS without certificate verification (upstream default)
 */
export function databaseSslMode(raw: string | undefined = process.env.DB_SSL): false | "require" | "verify-full" {
  if (raw === "false") return false;
  if (raw === "verify-full") return "verify-full";
  return "require";
}
