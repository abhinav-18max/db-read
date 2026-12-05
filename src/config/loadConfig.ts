import { readFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { ConfigError } from "../lib/errors.js";
import type {
  ConfigDefaults,
  ConnectionConfig,
  ConnectionKind,
  DbReadConfig,
  LoadedConnection,
  LoadedEnvironment
} from "../lib/types.js";

const DEFAULTS: ConfigDefaults = {
  timeoutMs: 10_000,
  maxRows: 1_000,
  maxDocuments: 1_000,
  maxResultBytes: 1_000_000
};

const baseConnectionSchema = z.object({
  kind: z.enum(["postgres", "mysql", "mongodb"]),
  uri: z.string().min(1).optional(),
  host: z.string().min(1).optional(),
  port: z.number().int().positive().optional(),
  user: z.string().min(1).optional(),
  password: z.string().min(1).optional(),
  database: z.string().min(1).optional(),
  ssl: z.boolean().optional(),
  sslAllowInvalidCertificates: z.boolean().optional(),
  options: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional()
});

const configSchema = z.object({
  version: z.literal(1),
  defaultEnvironment: z.string().min(1).optional(),
  defaults: z.object({
    timeoutMs: z.number().int().positive().optional(),
    maxRows: z.number().int().positive().optional(),
    maxDocuments: z.number().int().positive().optional(),
    maxResultBytes: z.number().int().positive().optional()
  }).optional(),
  environments: z.record(z.string(), z.object({
    connections: z.record(z.string(), baseConnectionSchema)
  }))
});

export interface LoadConfigOptions {
  configPath: string;
  environment?: string;
  connectionNames?: string[];
}

export interface LoadedConfig {
  configPath: string;
  defaults: ConfigDefaults;
  activeEnvironment: LoadedEnvironment;
  environments: string[];
}

export async function loadConfig(options: LoadConfigOptions): Promise<LoadedConfig> {
  const resolvedPath = path.resolve(options.configPath);
  const raw = await readFile(resolvedPath, "utf8").catch((error: unknown) => {
    throw new ConfigError(`Unable to read config file at ${resolvedPath}: ${String(error)}`);
  });

  const parsed = expandEnvVars(parse(raw) as unknown, "");
  const config = configSchema.safeParse(parsed);

  if (!config.success) {
    throw new ConfigError(`Invalid config file: ${config.error.message}`);
  }

  const defaults: ConfigDefaults = {
    ...DEFAULTS,
    ...config.data.defaults
  };

  const environmentName = options.environment ?? config.data.defaultEnvironment ?? firstEnvironmentName(config.data);
  const envConfig = config.data.environments[environmentName];

  if (!envConfig) {
    throw new ConfigError(`Environment '${environmentName}' was not found in ${resolvedPath}.`);
  }

  const requestedNames = options.connectionNames?.length ? new Set(options.connectionNames) : null;
  const connections = new Map<string, LoadedConnection>();

  for (const [name, connection] of Object.entries(envConfig.connections)) {
    if (requestedNames && !requestedNames.has(name)) {
      continue;
    }

    validateConnectionShape(name, connection);
    connections.set(name, {
      name,
      environment: environmentName,
      kind: connection.kind,
      config: connection,
      defaults
    });
  }

  if (requestedNames) {
    for (const name of requestedNames) {
      if (!connections.has(name)) {
        throw new ConfigError(`Connection '${name}' was not found in environment '${environmentName}'.`);
      }
    }
  }

  return {
    configPath: resolvedPath,
    defaults,
    activeEnvironment: {
      name: environmentName,
      connections
    },
    environments: Object.keys(config.data.environments)
  };
}

const ENV_REF = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

// Replace ${NAME} in any string value with process.env.NAME, so secrets can stay out of the file.
function expandEnvVars(value: unknown, at: string): unknown {
  if (typeof value === "string") {
    return value.replace(ENV_REF, (_match, name: string) => {
      const resolved = process.env[name];
      if (resolved === undefined) {
        throw new ConfigError(`Environment variable '${name}' referenced at '${at || "<root>"}' is not set.`);
      }
      return resolved;
    });
  }

  if (Array.isArray(value)) {
    return value.map((item, index) => expandEnvVars(item, `${at}[${index}]`));
  }

  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, child]) => [key, expandEnvVars(child, at ? `${at}.${key}` : key)])
    );
  }

  return value;
}

function firstEnvironmentName(config: DbReadConfig): string {
  const name = Object.keys(config.environments)[0];
  if (!name) {
    throw new ConfigError("At least one environment is required.");
  }
  return name;
}

function validateConnectionShape(name: string, connection: ConnectionConfig): void {
  const hasUri = Boolean(connection.uri);
  const hasHostShape = Boolean(connection.host && connection.user && connection.database);

  if (!hasUri && !hasHostShape) {
    throw new ConfigError(`Connection '${name}' must define either 'uri' or host/user/database fields.`);
  }

  if (connection.kind === "mongodb" && !connection.database) {
    throw new ConfigError(`MongoDB connection '${name}' requires 'database'.`);
  }
}

export function maskConnection(connection: LoadedConnection): Record<string, unknown> {
  return {
    name: connection.name,
    environment: connection.environment,
    kind: connection.kind,
    database: connection.config.database ?? null,
    host: connection.config.host ?? null,
    hasUri: Boolean(connection.config.uri),
    ssl: connection.config.ssl ?? false
  };
}

export function buildSqlConnectionOptions(connection: LoadedConnection): Record<string, unknown> {
  const options = { ...(connection.config.options ?? {}) };

  const ssl = connection.config.ssl
    ? { rejectUnauthorized: !connection.config.sslAllowInvalidCertificates }
    : undefined;

  if (connection.config.uri) {
    return {
      connectionString: connection.config.uri,
      ssl,
      ...options
    };
  }

  return {
    host: connection.config.host,
    port: connection.config.port,
    user: connection.config.user,
    password: connection.config.password,
    database: connection.config.database,
    ssl,
    ...options
  };
}

export function buildMongoConnectionOptions(connection: LoadedConnection): {
  uri: string;
  database: string;
  options: Record<string, unknown>;
} {
  const database = connection.config.database;
  if (!database) {
    throw new ConfigError(`MongoDB connection '${connection.name}' is missing 'database'.`);
  }

  if (connection.config.uri) {
    return {
      uri: connection.config.uri,
      database,
      options: { ...(connection.config.options ?? {}) }
    };
  }

  const auth = connection.config.user
    ? `${encodeURIComponent(connection.config.user)}:${encodeURIComponent(connection.config.password ?? "")}@`
    : "";
  const host = connection.config.host ?? "localhost";
  const port = connection.config.port ?? 27017;

  return {
    uri: `${connection.config.uri ?? `mongodb://${auth}${host}:${port}`}`,
    database,
    options: {
      ...(connection.config.ssl ? { tls: true } : {}),
      ...(connection.config.ssl && connection.config.sslAllowInvalidCertificates ? { tlsAllowInvalidCertificates: true } : {}),
      ...(connection.config.options ?? {})
    }
  };
}
