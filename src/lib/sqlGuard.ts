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
  /\block\b/i,
  // Row locks: SELECT ... FOR SHARE / FOR KEY SHARE / FOR NO KEY UPDATE.
  /\bfor\s+(share|key\s+share|no\s+key)\b/i
];

// Comments can hide intent and break the row-limit wrapper the adapters add.
const FORBIDDEN_SQL_SYNTAX = [
  { pattern: /--/, label: "SQL line comments (--)" },
  { pattern: /\/\*/, label: "SQL block comments (/* */)" },
  { pattern: /#/, label: "the '#' character (MySQL comment)" }
];

// Functions that can be called inside a plain SELECT but have side effects,
// touch the server filesystem, run dynamic SQL, or stall the server.
// The keyword checks above miss them because '_' is a word character.
const FORBIDDEN_SQL_FUNCTIONS = [
  // PostgreSQL
  "pg_terminate_backend",
  "pg_cancel_backend",
  "pg_reload_conf",
  "pg_rotate_logfile",
  "pg_switch_wal",
  "pg_promote",
  "pg_read_file",
  "pg_read_binary_file",
  "pg_ls_\\w+",
  "pg_stat_file",
  "pg_file_\\w+",
  "pg_logdir_ls",
  "pg_sleep\\w*",
  "pg_advisory\\w*",
  "pg_try_advisory\\w*",
  "pg_create_\\w+",
  "pg_drop_\\w+",
  "pg_replication_\\w+",
  "pg_logical_\\w+",
  "pg_notify",
  "lo_\\w+",
  "dblink\\w*",
  "set_config",
  "nextval",
  "setval",
  "query_to_xml\\w*",
  "query_to_json\\w*",
  "cursor_to_xml\\w*",
  "table_to_xml\\w*",
  "database_to_xml\\w*",
  "schema_to_xml\\w*",
  // MySQL
  "load_file",
  "sleep",
  "benchmark",
  "get_lock",
  "release_lock",
  "release_all_locks",
  "is_free_lock",
  "is_used_lock",
  "master_pos_wait",
  "source_pos_wait",
  "wait_for_executed_gtid_set",
  "sys_exec",
  "sys_eval"
];

const FORBIDDEN_FUNCTION_PATTERN = new RegExp(
  `(?<![\\w$])(${FORBIDDEN_SQL_FUNCTIONS.join("|")})\\s*\\(`,
  "i"
);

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

  for (const { pattern, label } of FORBIDDEN_SQL_SYNTAX) {
    if (pattern.test(trimmed)) {
      throw new ValidationError(`Queries may not contain ${label}.`);
    }
  }

  for (const pattern of FORBIDDEN_SQL_PATTERNS) {
    if (pattern.test(trimmed)) {
      throw new ValidationError("Write or session-modifying SQL is not allowed.");
    }
  }

  const fn = FORBIDDEN_FUNCTION_PATTERN.exec(trimmed);
  if (fn) {
    throw new ValidationError(`Function '${fn[1]}' is not allowed in read-only queries.`);
  }
}
