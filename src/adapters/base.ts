import type { LoadedConnection, MongoQueryResult, SchemaOverview, SqlQueryResult } from "../lib/types.js";

export interface DatabaseAdapter {
  readonly connection: LoadedConnection;
  describe(): Promise<Record<string, unknown>>;
  getSchemaOverview(): Promise<SchemaOverview>;
  runSqlQuery?(sql: string): Promise<SqlQueryResult>;
  runMongoFind?(collection: string, filter: Record<string, unknown>, limit?: number): Promise<MongoQueryResult>;
  runMongoAggregate?(collection: string, pipeline: unknown[], limit?: number): Promise<MongoQueryResult>;
  close(): Promise<void>;
}
