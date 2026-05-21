import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config/loadConfig.js";
import { ConfigError } from "../src/lib/errors.js";

describe("loadConfig", () => {
  it("loads the default environment", async () => {
    const file = await writeConfig(`
version: 1
defaultEnvironment: dev
environments:
  dev:
    connections:
      app:
        kind: postgres
        uri: postgresql://readonly@localhost:5432/app
`);

    const loaded = await loadConfig({ configPath: file });
    expect(loaded.activeEnvironment.name).toBe("dev");
    expect(loaded.activeEnvironment.connections.size).toBe(1);
  });

  it("filters requested connections", async () => {
    const file = await writeConfig(`
version: 1
environments:
  dev:
    connections:
      pg:
        kind: postgres
        uri: postgresql://readonly@localhost:5432/app
      mongo:
        kind: mongodb
        uri: mongodb://readonly@localhost:27017
        database: analytics
`);

    const loaded = await loadConfig({ configPath: file, connectionNames: ["mongo"] });
    expect(Array.from(loaded.activeEnvironment.connections.keys())).toEqual(["mongo"]);
  });

  it("rejects invalid connection shapes", async () => {
    const file = await writeConfig(`
version: 1
environments:
  dev:
    connections:
      pg:
        kind: postgres
`);

    await expect(loadConfig({ configPath: file })).rejects.toBeInstanceOf(ConfigError);
  });
});

async function writeConfig(content: string): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), "db-read-config-"));
  const file = path.join(directory, ".db-read.yml");
  await writeFile(file, content.trimStart(), "utf8");
  return file;
}
