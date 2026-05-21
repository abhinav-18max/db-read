import { ValidationError } from "./errors.js";

const READ_ONLY_KEYWORDS = new Set([
  "select",
  "with"
]);

const FORBIDDEN_SQL_PATTERNS = [
  /\binsert\b/i,
  /\bupdate\b/i,
  /\bdelete\b/i,
  /\bdrop\b/i,
  /\btruncate\b/i,
  /\balter\b/i,
  /\bcreate\b/i,
  /\bgrant\b/i,
  /\brevoke\b/i,
  /\binto\b/i,
  /\bcopy\b/i,
  /\bmerge\b/i,
  /\bcall\b/i,
  /\bdo\b/i,
  /\bset\b/i,
  /\block\b/i
];

export function assertReadOnlySql(sql: string): void {
  const trimmed = sql.trim();

  if (!trimmed) {
    throw new ValidationError("SQL query is required.");
  }

  if (trimmed.includes(";")) {
    throw new ValidationError("Only a single SQL statement is allowed.");
  }

  const firstToken = trimmed.split(/\s+/u, 1)[0]?.toLowerCase();
  if (!firstToken || !READ_ONLY_KEYWORDS.has(firstToken)) {
    throw new ValidationError(`Only read-only SQL statements are allowed. Received: ${firstToken ?? "unknown"}`);
  }

  for (const pattern of FORBIDDEN_SQL_PATTERNS) {
    if (pattern.test(trimmed)) {
      throw new ValidationError("Write or session-modifying SQL is not allowed.");
    }
  }
}
