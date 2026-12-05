export type ConnectionKind = "postgres" | "mysql" | "mongodb";

export interface ConfigDefaults {
  timeoutMs: number;
  maxRows: number;
  maxDocuments: number;
  maxResultBytes: number;
}

interface BaseConnectionConfig {
  kind: ConnectionKind;
  uri?: string;
  host?: string;
  port?: number;
  user?: string;
  password?: string;
  database?: string;
  ssl?: boolean;
  sslAllowInvalidCertificates?: boolean;
  options?: Record<string, string | number | boolean>;
}

export interface PostgresConnectionConfig extends BaseConnectionConfig {
  kind: "postgres";
}

export interface MysqlConnectionConfig extends BaseConnectionConfig {
  kind: "mysql";
}

export interface MongoConnectionConfig extends BaseConnectionConfig {
  kind: "mongodb";
}

export type ConnectionConfig =
  | PostgresConnectionConfig
  | MysqlConnectionConfig
  | MongoConnectionConfig;

export interface EnvironmentConfig {
  connections: Record<string, ConnectionConfig>;
}

export interface DbReadConfig {
  version: 1;
  defaultEnvironment?: string;
  defaults?: Partial<ConfigDefaults>;
  environments: Record<string, EnvironmentConfig>;
}

export interface LoadedConnection {
  name: string;
  environment: string;
  kind: ConnectionKind;
  config: ConnectionConfig;
  defaults: ConfigDefaults;
}

export interface LoadedEnvironment {
  name: string;
  connections: Map<string, LoadedConnection>;
}

export interface SqlQueryResult {
  columns: string[];
  rows: Array<Record<string, unknown>>;
  rowCount: number;
  truncated: boolean;
}

export interface MongoQueryResult {
  documents: Array<Record<string, unknown>>;
  count: number;
  truncated: boolean;
}

export interface SchemaOverview {
  connection: string;
  kind: ConnectionKind;
  summary: Record<string, unknown>;
}
