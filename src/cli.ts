#!/usr/bin/env node
import process from "node:process";
import { loadConfig } from "./config/loadConfig.js";
import { ConfigError, ExecutionError, ValidationError, redactSecrets } from "./lib/errors.js";
import { startMcpServer } from "./mcp/server.js";

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);

  switch (command) {
    case "serve":
      await serveCommand(args);
      return;
    case "validate-config":
      await validateConfigCommand(args);
      return;
    default:
      printUsage();
      process.exitCode = 1;
  }
}

async function serveCommand(args: string[]): Promise<void> {
  const options = parseArgs(args);
  const config = await loadConfig({
    configPath: options.configPath,
    environment: options.environment,
    connectionNames: options.connections
  });

  await startMcpServer(config);
}

async function validateConfigCommand(args: string[]): Promise<void> {
  const options = parseArgs(args);
  const config = await loadConfig({
    configPath: options.configPath,
    environment: options.environment,
    connectionNames: options.connections
  });

  process.stdout.write(
    `${JSON.stringify({
      ok: true,
      environment: config.activeEnvironment.name,
      connectionCount: config.activeEnvironment.connections.size
    }, null, 2)}\n`
  );
}

function parseArgs(args: string[]): {
  configPath: string;
  environment?: string;
  connections?: string[];
} {
  let configPath = ".db-read.yml";
  let environment: string | undefined;
  let connections: string[] | undefined;

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    const next = args[index + 1];

    if (arg === "--config" && next) {
      configPath = next;
      index += 1;
      continue;
    }

    if (arg === "--env" && next) {
      environment = next;
      index += 1;
      continue;
    }

    if (arg === "--connections" && next) {
      connections = next.split(",").map((value) => value.trim()).filter(Boolean);
      index += 1;
      continue;
    }
  }

  return { configPath, environment, connections };
}

function printUsage(): void {
  process.stderr.write(
    [
      "Usage:",
      "  db-read serve --env <environment> [--config .db-read.yml] [--connections a,b,c]",
      "  db-read validate-config [--env <environment>] [--config .db-read.yml] [--connections a,b,c]"
    ].join("\n") + "\n"
  );
}

main().catch((error: unknown) => {
  const message = error instanceof ConfigError || error instanceof ValidationError || error instanceof ExecutionError
    ? error.message
    : String(error);
  process.stderr.write(`${redactSecrets(message)}\n`);
  process.exitCode = 1;
});
