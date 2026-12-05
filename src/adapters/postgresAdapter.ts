import pg from "pg";
import { buildSqlConnectionOptions } from "../config/loadConfig.js";
import { ExecutionError, describeError } from "../lib/errors.js";
import { assertReadOnlySql } from "../lib/sqlGuard.js";
import type { LoadedConnection, SchemaOverview, SqlQueryResult } from "../lib/types.js";
import type { DatabaseAdapter } from "./base.js";

export class PostgresAdapter implements DatabaseAdapter {
  readonly connection: LoadedConnection;
  readonly #pool: pg.Pool;

  constructor(connection: LoadedConnection) {
    this.connection = connection;
    this.#pool = new pg.Pool(buildSqlConnectionOptions(connection));
  }

  async describe(): Promise<Record<string, unknown>> {
    return {
      connection: this.connection.name,
      kind: this.connection.kind,
      database: this.connection.config.database ?? null,
      host: this.connection.config.host ?? null
    };
  }

  async getSchemaOverview(): Promise<SchemaOverview> {
    const sql = `
      select table_schema, table_name
      from information_schema.tables
      where table_schema not in ('pg_catalog', 'information_schema')
      order by table_schema, table_name
      limit $1
    `;

    const result = await this.#readOnly((client) => client.query(sql, [this.connection.defaults.maxRows]))
      .catch((error: unknown) => {
        throw new ExecutionError(`PostgreSQL schema lookup failed: ${describeError(error)}`);
      });
    const grouped = new Map<string, string[]>();

    for (const row of result.rows) {
      const schema = String(row.table_schema);
      const table = String(row.table_name);
      const tables = grouped.get(schema) ?? [];
      tables.push(table);
      grouped.set(schema, tables);
    }

    return {
      connection: this.connection.name,
      kind: this.connection.kind,
      summary: Object.fromEntries(grouped)
    };
  }

  async runSqlQuery(sql: string): Promise<SqlQueryResult> {
    assertReadOnlySql(sql);
    const limitedSql = `select * from (${sql}) as db_read_subquery limit ${this.connection.defaults.maxRows + 1}`;

    try {
      const result = await this.#readOnly((client) => client.query(limitedSql));
      const rows = result.rows.slice(0, this.connection.defaults.maxRows);
      return {
        columns: result.fields.map((field: pg.FieldDef) => field.name),
        rows,
        rowCount: rows.length,
        truncated: result.rows.length > this.connection.defaults.maxRows
      };
    } catch (error: unknown) {
      throw new ExecutionError(`PostgreSQL query failed: ${describeError(error)}`);
    }
  }

  // Runs fn inside a READ ONLY transaction with a server-side statement timeout,
  // so the database itself refuses writes and stops runaway queries.
  async #readOnly<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await this.#pool.connect();
    let broken = false;

    try {
      await client.query("BEGIN READ ONLY");
      await client.query(`SET LOCAL statement_timeout = ${Math.floor(this.connection.defaults.timeoutMs)}`);
      return await fn(client);
    } finally {
      try {
        await client.query("ROLLBACK");
      } catch {
        broken = true;
      }
      client.release(broken);
    }
  }

  async close(): Promise<void> {
    await this.#pool.end();
  }
}
