/**
 * Split a SQL file into statements the way psql does: on `;` outside of
 * string literals, quoted identifiers, dollar-quoted bodies ($$ … $$,
 * $tag$ … $tag$) and comments.
 *
 * The line-based splitter it replaces cut `DO $$ … $$;` blocks apart at the
 * first `;` inside them, so a fresh database could not be migrated with
 * scripts/db/run-migrations.ts (fork: QA/prod on the CTA cluster are created
 * by that runner, not by the Docker init script or the AWS Lambda).
 */

function isTagStart(ch: string): boolean {
  return (ch >= "A" && ch <= "Z") || (ch >= "a" && ch <= "z") || ch === "_";
}

function isTagChar(ch: string): boolean {
  return isTagStart(ch) || (ch >= "0" && ch <= "9");
}

/** The dollar-quote delimiter starting at `i` ("$$" or "$tag$"), or null. */
function dollarTagAt(text: string, i: number): string | null {
  if (text[i + 1] === "$") return "$$";
  if (!isTagStart(text[i + 1] ?? "")) return null;
  let j = i + 2;
  while (j < text.length && isTagChar(text[j])) j++;
  return text[j] === "$" ? text.slice(i, j + 1) : null;
}

/** End (exclusive) of a quoted literal starting at `i`; doubled quotes escape. */
function quotedEnd(text: string, i: number): number {
  const quote = text[i];
  let j = i + 1;
  while (j < text.length) {
    if (text[j] !== quote) {
      j++;
    } else if (text[j + 1] === quote) {
      j += 2;
    } else {
      return j + 1;
    }
  }
  return text.length;
}

function endAfter(text: string, from: number, delimiter: string): number {
  const at = text.indexOf(delimiter, from);
  return at === -1 ? text.length : at + delimiter.length;
}

/**
 * Where the token starting at `i` ends, when it is one the splitter must skip
 * whole (comment, quoted text, dollar-quoted body); null for anything else.
 */
function skippedTokenEnd(text: string, i: number): number | null {
  const ch = text[i];
  const next = text[i + 1];
  if (ch === "-" && next === "-") return endAfter(text, i, "\n");
  if (ch === "/" && next === "*") return endAfter(text, i + 2, "*/");
  if (ch === "'" || ch === '"') return quotedEnd(text, i);
  if (ch === "$") {
    const tag = dollarTagAt(text, i);
    if (tag) return endAfter(text, i + tag.length, tag);
  }
  return null;
}

function stripComments(statement: string): string {
  return statement.replace(/--[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
}

export function splitSqlStatements(sqlContent: string): string[] {
  const statements: string[] = [];
  let start = 0;
  let i = 0;

  const push = (end: number) => {
    const trimmed = sqlContent.slice(start, end).trim();
    // A chunk that is only comments is not a statement.
    if (trimmed && stripComments(trimmed).trim()) statements.push(trimmed);
    start = end;
  };

  while (i < sqlContent.length) {
    const skipTo = skippedTokenEnd(sqlContent, i);
    if (skipTo !== null) {
      i = skipTo;
    } else if (sqlContent[i] === ";") {
      i++;
      push(i);
    } else {
      i++;
    }
  }
  push(sqlContent.length);
  return statements;
}
