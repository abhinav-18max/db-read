import mysql from "mysql2/promise";
import { buildSqlConnectionOptions } from "../config/loadConfig.js";
import { ExecutionError, describeError } from "../lib/errors.js";
import { assertReadOnlySql } from "../lib/sqlGuard.js";
import type { LoadedConnection, SchemaOverview, SqlQueryResult } from "../lib/types.js";
import type { DatabaseAdapter } from "./base.js";

export class MysqlAdapter implements DatabaseAdapter {
  readonly connection: LoadedConnection;
  readonly #pool: mysql.Pool;

  constructor(connection: LoadedConnection) {
    this.connection = connection;
    this.#pool = mysql.createPool({
      ...buildSqlConnectionOptions(connection),
      waitForConnections: true,
      connectionLimit: 5,
      queueLimit: 0
    });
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
    const [rows] = await this.#readOnly((conn) => conn.query<mysql.RowDataPacket[]>({
      timeout: this.connection.defaults.timeoutMs,
      sql: `
        select table_schema, table_name
        from information_schema.tables
        where table_schema not in ('information_schema', 'mysql', 'performance_schema', 'sys')
        order by table_schema, table_name
        limit ?
      `,
      values: [this.connection.defaults.maxRows]
    })).catch((error: unknown) => {
      throw new ExecutionError(`MySQL schema lookup failed: ${describeError(error)}`);
    });

    const grouped = new Map<string, string[]>();

    for (const row of rows) {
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
    const timeoutMs = Math.floor(this.connection.defaults.timeoutMs);
    // The optimizer hint makes MySQL (5.7.8+) stop the query server-side; MariaDB ignores it.
    const limitedSql = `select /*+ MAX_EXECUTION_TIME(${timeoutMs}) */ * from (${sql}) as db_read_subquery limit ${this.connection.defaults.maxRows + 1}`;

    try {
      const [rows, fields] = await this.#readOnly((conn) => conn.query<mysql.RowDataPacket[]>({ sql: limitedSql, timeout: timeoutMs }));
      const limitedRows = rows.slice(0, this.connection.defaults.maxRows) as Array<Record<string, unknown>>;
      return {
        columns: (fields ?? []).map((field) => field.name),
        rows: limitedRows,
        rowCount: limitedRows.length,
        truncated: rows.length > this.connection.defaults.maxRows
      };
    } catch (error: unknown) {
      throw new ExecutionError(`MySQL query failed: ${describeError(error)}`);
    }
  }

  // Runs fn inside a READ ONLY transaction so the server itself refuses writes.
  async #readOnly<T>(fn: (conn: mysql.PoolConnection) => Promise<T>): Promise<T> {
    const conn = await this.#pool.getConnection();

    try {
      await conn.query("START TRANSACTION READ ONLY");
      return await fn(conn);
    } finally {
      try {
        await conn.query("ROLLBACK");
        conn.release();
      } catch {
        // A client-side timeout leaves the connection unusable; drop it from the pool.
        conn.destroy();
      }
    }
  }

  async close(): Promise<void> {
    await this.#pool.end();
  }
}
