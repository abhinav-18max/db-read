import { MongoClient, type Document } from "mongodb";
import { buildMongoConnectionOptions } from "../config/loadConfig.js";
import { ExecutionError, describeError } from "../lib/errors.js";
import { assertSafeMongoCollection, assertSafeMongoFilter, assertSafeMongoPipeline } from "../lib/mongoGuard.js";
import type { LoadedConnection, MongoQueryResult, SchemaOverview } from "../lib/types.js";
import type { DatabaseAdapter } from "./base.js";

export class MongoAdapter implements DatabaseAdapter {
  readonly connection: LoadedConnection;
  readonly #client: MongoClient;
  readonly #databaseName: string;

  constructor(connection: LoadedConnection) {
    this.connection = connection;
    const options = buildMongoConnectionOptions(connection);
    this.#databaseName = options.database;
    this.#client = new MongoClient(options.uri, options.options);
  }

  async describe(): Promise<Record<string, unknown>> {
    return {
      connection: this.connection.name,
      kind: this.connection.kind,
      database: this.#databaseName,
      host: this.connection.config.host ?? null
    };
  }

  async getSchemaOverview(): Promise<SchemaOverview> {
    try {
      const database = this.#client.db(this.#databaseName);
      const collections = (await database.listCollections({}, { nameOnly: true }).toArray())
        .filter((collection) => !collection.name.startsWith("system."));
      return {
        connection: this.connection.name,
        kind: this.connection.kind,
        summary: {
          database: this.#databaseName,
          collections: collections.map((collection) => collection.name)
        }
      };
    } catch (error: unknown) {
      throw new ExecutionError(`MongoDB schema lookup failed: ${describeError(error)}`);
    }
  }

  async runMongoFind(collection: string, filter: Record<string, unknown>, limit?: number): Promise<MongoQueryResult> {
    assertSafeMongoCollection(collection);
    assertSafeMongoFilter(filter);

    try {
      const database = this.#client.db(this.#databaseName);
      const resolvedLimit = Math.min(limit ?? this.connection.defaults.maxDocuments, this.connection.defaults.maxDocuments);
      const cursor = database.collection(collection).find(filter, { maxTimeMS: this.connection.defaults.timeoutMs }).limit(resolvedLimit + 1);
      const documents = await cursor.toArray();
      return {
        documents: documents.slice(0, resolvedLimit) as Array<Record<string, unknown>>,
        count: Math.min(documents.length, resolvedLimit),
        truncated: documents.length > resolvedLimit
      };
    } catch (error: unknown) {
      throw new ExecutionError(`MongoDB find failed: ${describeError(error)}`);
    }
  }

  async runMongoAggregate(collection: string, pipeline: unknown[], limit?: number): Promise<MongoQueryResult> {
    assertSafeMongoCollection(collection);
    assertSafeMongoPipeline(pipeline);

    try {
      const database = this.#client.db(this.#databaseName);
      const resolvedLimit = Math.min(limit ?? this.connection.defaults.maxDocuments, this.connection.defaults.maxDocuments);
      const stages: Document[] = [...(pipeline as Document[]), { $limit: resolvedLimit + 1 }];
      const documents = await database.collection(collection).aggregate(stages, { maxTimeMS: this.connection.defaults.timeoutMs }).toArray();
      return {
        documents: documents.slice(0, resolvedLimit) as Array<Record<string, unknown>>,
        count: Math.min(documents.length, resolvedLimit),
        truncated: documents.length > resolvedLimit
      };
    } catch (error: unknown) {
      throw new ExecutionError(`MongoDB aggregate failed: ${describeError(error)}`);
    }
  }

  async close(): Promise<void> {
    await this.#client.close();
  }
}
