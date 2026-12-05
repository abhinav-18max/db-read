# db-read

`db-read` is a read-only MCP server for coding agents that need safe access to PostgreSQL, MySQL, and MongoDB. It supports both hosted and local databases through a git-ignored `.db-read.yml`.

## Features

- One MCP server for PostgreSQL, MySQL, and MongoDB
- Environment-based config: `dev`, `staging`, `prod`
- Local and hosted connection support via `uri` or explicit host settings
- Read-only guards for SQL and MongoDB aggregation
- MCP tools for listing connections, describing them, inspecting schema, and running read queries

## Config

Copy `.db-read.example.yml` to `.db-read.yml` and fill in your credentials.

Any string value can reference an environment variable as `${NAME}`, so secrets can stay out of the file (for example `password: ${BILLING_DB_PASSWORD}`). Loading fails if a referenced variable is not set.

```yaml
version: 1
defaultEnvironment: dev
defaults:
  timeoutMs: 10000
  maxRows: 1000
  maxDocuments: 1000
  maxResultBytes: 1000000   # cap on the JSON returned per call; extra rows are dropped
environments:
  dev:
    connections:
      app_pg:
        kind: postgres
        uri: postgresql://readonly:secret@localhost:5432/app
      billing_mysql:
        kind: mysql
        host: db.example.com
        port: 3306
        user: readonly
        password: ${BILLING_DB_PASSWORD}
        database: billing
        ssl: true   # certificates are verified; set sslAllowInvalidCertificates: true only for self-signed dev servers
      analytics_mongo:
        kind: mongodb
        uri: mongodb+srv://readonly:secret@cluster.example.mongodb.net
        database: analytics
```

## CLI

```bash
npm run build
node dist/cli.js validate-config --config .db-read.yml
node dist/cli.js serve --env dev --config .db-read.yml
```

## MCP client examples

Codex-style stdio config:

```json
{
  "mcpServers": {
    "db-read": {
      "command": "node",
      "args": [
        "/absolute/path/to/db-read/dist/cli.js",
        "serve",
        "--env",
        "dev",
        "--config",
        "/absolute/path/to/project/.db-read.yml"
      ]
    }
  }
}
```

Cursor and Claude Code can use the same `stdio` command/args pattern.

## Safety model

The guards below are defence in depth. **The most important control is a database user that only has read access.** Don't point db-read at an account that can write.

- **Database-enforced read-only:** PostgreSQL queries run in a `BEGIN READ ONLY` transaction and MySQL queries in `START TRANSACTION READ ONLY`, which are always rolled back.
- **SQL guard:** only one `SELECT`/`WITH` statement is allowed. Write and session keywords are rejected, as are comments, row locks (`FOR UPDATE/SHARE`) and side-effecting functions such as `pg_terminate_backend`, `pg_read_file`, `lo_import`, `dblink`, `set_config`, `nextval`, `query_to_xml`, `pg_sleep`, `load_file`, `sleep`, `benchmark` and `get_lock`.
- **MongoDB guard:** only `find` and `aggregate` are available. `$out`, `$merge`, `$where`, `$function`, `$accumulator`, `$currentOp` and similar operators are rejected at any depth. `system.*` collections can't be queried, either directly or through `$lookup`/`$unionWith`.
- **Server-side timeouts:** PostgreSQL uses `statement_timeout`, MySQL uses `MAX_EXECUTION_TIME` and MongoDB uses `maxTimeMS`, so a timed-out query is stopped on the server, not just abandoned.
- **Limits:** `maxRows`, `maxDocuments` and `maxResultBytes` are applied to every call.
- **TLS:** with `ssl: true`, certificates are verified unless you set `sslAllowInvalidCertificates: true`.
- **Error redaction:** credentials in connection strings are removed from error messages.
- **Prompt injection:** query results are passed to your AI agent as-is. Data stored in the database (for example user-written text) can contain instructions aimed at the agent, so treat results as untrusted.
