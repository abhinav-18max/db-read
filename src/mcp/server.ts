import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { createAdapter } from "../adapters/createAdapter.js";
import { maskConnection } from "../config/loadConfig.js";
import type { LoadedConfig } from "../config/loadConfig.js";
import { ExecutionError, ValidationError } from "../lib/errors.js";
import { serializeWithinLimit } from "../lib/fitResult.js";
import { createRequire } from "node:module";

const { version: packageVersion } = createRequire(import.meta.url)("../../package.json") as { version: string };

export async function startMcpServer(config: LoadedConfig): Promise<void> {
  const server = new McpServer({
    name: "db-read",
    version: packageVersion
  });

  const maxResultBytes = config.defaults.maxResultBytes;
  const adapters = new Map(
    Array.from(config.activeEnvironment.connections.values()).map((connection) => [connection.name, createAdapter(connection)])
  );

  server.registerResource(
    "connections",
    "dbread://connections",
    {
      title: "Configured DB connections",
      description: "Configured database connections for the active environment.",
      mimeType: "application/json"
    },
    async () => ({
      contents: [{
        uri: "dbread://connections",
        mimeType: "application/json",
        text: JSON.stringify(Array.from(config.activeEnvironment.connections.values()).map(maskConnection), null, 2)
      }]
    })
  );

  for (const [name, adapter] of adapters.entries()) {
    server.registerResource(
      `${name}-schema`,
      `dbread://connections/${name}/schema`,
      {
        title: `${name} schema overview`,
        description: `High-level schema overview for ${name}.`,
        mimeType: "application/json"
      },
      async () => {
        const overview = await withAdapter(adapter, () => adapter.getSchemaOverview());
        return {
          contents: [{
            uri: `dbread://connections/${name}/schema`,
            mimeType: "application/json",
            text: JSON.stringify(overview, null, 2)
          }]
        };
      }
    );
  }

  server.registerTool(
    "list_connections",
    {
      title: "List connections",
      description: "List the configured database connections for the active environment."
    },
    async () => ({
      content: [{
        type: "text",
        text: JSON.stringify(Array.from(config.activeEnvironment.connections.values()).map(maskConnection), null, 2)
      }]
    })
  );

  server.registerTool(
    "describe_connection",
    {
      title: "Describe connection",
      description: "Describe one configured database connection.",
      inputSchema: {
        name: z.string().min(1)
      }
    },
    async ({ name }: { name: string }) => {
      const adapter = requireAdapter(adapters, name);
      const description = await withAdapter(adapter, () => adapter.describe());
      return {
        content: [{
          type: "text",
          text: JSON.stringify(description, null, 2)
        }]
      };
    }
  );

  server.registerTool(
    "get_schema_overview",
    {
      title: "Get schema overview",
      description: "Inspect the high-level schema for one configured connection.",
      inputSchema: {
        name: z.string().min(1)
      }
    },
    async ({ name }: { name: string }) => {
      const adapter = requireAdapter(adapters, name);
      const overview = await withAdapter(adapter, () => adapter.getSchemaOverview());
      return {
        content: [{
          type: "text",
          text: JSON.stringify(overview, null, 2)
        }]
      };
    }
  );

  server.registerTool(
    "sql_query",
    {
      title: "Run SQL query",
      description: "Run a single read-only SQL query against a PostgreSQL or MySQL connection.",
      inputSchema: {
        name: z.string().min(1),
        sql: z.string().min(1)
      }
    },
    async ({ name, sql }: { name: string; sql: string }) => {
      const adapter = requireAdapter(adapters, name);
      if (!adapter.runSqlQuery) {
        throw new ValidationError(`Connection '${name}' does not support SQL queries.`);
      }

      const result = await withAdapter(adapter, () => adapter.runSqlQuery!(sql));
      return {
        content: [{
          type: "text",
          text: serializeWithinLimit(result, maxResultBytes)
        }]
      };
    }
  );

  server.registerTool(
    "mongo_find",
    {
      title: "Run Mongo find",
      description: "Run a read-only MongoDB find query against one collection.",
      inputSchema: {
        name: z.string().min(1),
        collection: z.string().min(1),
        filter: z.record(z.string(), z.unknown()).default({}),
        limit: z.number().int().positive().optional()
      }
    },
    async ({ name, collection, filter, limit }: {
      name: string;
      collection: string;
      filter: Record<string, unknown>;
      limit?: number;
    }) => {
      const adapter = requireAdapter(adapters, name);
      if (!adapter.runMongoFind) {
        throw new ValidationError(`Connection '${name}' does not support MongoDB find queries.`);
      }

      const result = await withAdapter(adapter, () => adapter.runMongoFind!(collection, filter, limit));
      return {
        content: [{
          type: "text",
          text: serializeWithinLimit(result, maxResultBytes)
        }]
      };
    }
  );

  server.registerTool(
    "mongo_aggregate",
    {
      title: "Run Mongo aggregate",
      description: "Run a read-only MongoDB aggregation pipeline.",
      inputSchema: {
        name: z.string().min(1),
        collection: z.string().min(1),
        pipeline: z.array(z.unknown()),
        limit: z.number().int().positive().optional()
      }
    },
    async ({ name, collection, pipeline, limit }: {
      name: string;
      collection: string;
      pipeline: unknown[];
      limit?: number;
    }) => {
      const adapter = requireAdapter(adapters, name);
      if (!adapter.runMongoAggregate) {
        throw new ValidationError(`Connection '${name}' does not support MongoDB aggregation.`);
      }

      const result = await withAdapter(adapter, () => adapter.runMongoAggregate!(collection, pipeline, limit));
      return {
        content: [{
          type: "text",
          text: serializeWithinLimit(result, maxResultBytes)
        }]
      };
    }
  );

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

function requireAdapter<T>(adapters: Map<string, T>, name: string): T {
  const adapter = adapters.get(name);
  if (!adapter) {
    throw new ValidationError(`Unknown connection '${name}'.`);
  }
  return adapter;
}

async function withAdapter<T>(adapter: { connection: { defaults: { timeoutMs: number } } }, fn: () => Promise<T>): Promise<T> {
  const timeoutMs = adapter.connection.defaults.timeoutMs;
  let timeout: NodeJS.Timeout | undefined;

  try {
    return await Promise.race([
      fn(),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new ExecutionError(`Operation timed out after ${timeoutMs}ms.`)), timeoutMs);
      })
    ]);
  } finally {
    if (timeout) {
      clearTimeout(timeout);
    }
  }
}
