import type { LoadedConnection } from "../lib/types.js";
import type { DatabaseAdapter } from "./base.js";
import { MongoAdapter } from "./mongoAdapter.js";
import { MysqlAdapter } from "./mysqlAdapter.js";
import { PostgresAdapter } from "./postgresAdapter.js";

export function createAdapter(connection: LoadedConnection): DatabaseAdapter {
  switch (connection.kind) {
    case "postgres":
      return new PostgresAdapter(connection);
    case "mysql":
      return new MysqlAdapter(connection);
    case "mongodb":
      return new MongoAdapter(connection);
  }
}
