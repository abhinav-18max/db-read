import { describe, expect, it } from "vitest";
import { assertSafeMongoCollection, assertSafeMongoFilter, assertSafeMongoPipeline } from "../src/lib/mongoGuard.js";
import { ValidationError, redactSecrets } from "../src/lib/errors.js";
import { assertReadOnlySql } from "../src/lib/sqlGuard.js";
import { serializeWithinLimit } from "../src/lib/fitResult.js";

describe("assertReadOnlySql", () => {
  it("allows select queries", () => {
    expect(() => assertReadOnlySql("select * from users")).not.toThrow();
  });

  it("allows CTEs, joins and identifiers that merely contain keywords", () => {
    expect(() => assertReadOnlySql("with t as (select id, created_at, updated_by from users) select * from t")).not.toThrow();
    expect(() => assertReadOnlySql("select count(*) from orders o join users u on u.id = o.user_id")).not.toThrow();
  });

  it("rejects writes", () => {
    expect(() => assertReadOnlySql("delete from users")).toThrow(ValidationError);
  });

  it("rejects data-modifying CTEs", () => {
    expect(() => assertReadOnlySql("with d as (delete from users returning *) select * from d")).toThrow(ValidationError);
  });

  it("rejects multiple statements", () => {
    expect(() => assertReadOnlySql("select 1; select 2")).toThrow(ValidationError);
  });

  it("rejects SELECT INTO (table creation)", () => {
    expect(() => assertReadOnlySql("select * into new_table from users")).toThrow(ValidationError);
  });

  it("rejects SELECT INTO OUTFILE (filesystem write)", () => {
    expect(() => assertReadOnlySql("select * into outfile '/tmp/data.csv' from users")).toThrow(ValidationError);
  });

  it("rejects comments", () => {
    expect(() => assertReadOnlySql("select 1 -- hi")).toThrow(ValidationError);
    expect(() => assertReadOnlySql("select /* x */ 1")).toThrow(ValidationError);
    expect(() => assertReadOnlySql("select 1 # hi")).toThrow(ValidationError);
  });

  it("rejects row-locking reads", () => {
    expect(() => assertReadOnlySql("select * from users for update")).toThrow(ValidationError);
    expect(() => assertReadOnlySql("select * from users for share")).toThrow(ValidationError);
    expect(() => assertReadOnlySql("select * from users for no key update")).toThrow(ValidationError);
    expect(() => assertReadOnlySql("select * from users lock in share mode")).toThrow(ValidationError);
  });

  it.each([
    "select pg_terminate_backend(123)",
    "select pg_cancel_backend(123)",
    "select pg_read_file('/etc/passwd')",
    "select pg_ls_dir('.')",
    "select lo_import('/etc/passwd')",
    "select pg_sleep(100)",
    "select pg_advisory_lock(1)",
    "select set_config('search_path', 'evil', false)",
    "select nextval('users_id_seq')",
    "select setval('users_id_seq', 1)",
    "select dblink_exec('dbname=x', 'drop table t')",
    "select query_to_xml(chr(100)||'elete from t', true, true, '')",
    "select load_file('/etc/passwd')",
    "select sleep(100)",
    "select benchmark(100000000, md5('x'))",
    "select get_lock('x', 10)",
    "select SLEEP (5)"
  ])("rejects dangerous function: %s", (sql) => {
    expect(() => assertReadOnlySql(sql)).toThrow(ValidationError);
  });

  it("does not flag columns that share a prefix with a blocked function", () => {
    expect(() => assertReadOnlySql("select sleep_minutes, lo_threshold from metrics")).not.toThrow();
  });
});

describe("assertSafeMongoPipeline", () => {
  it("allows read-only stages", () => {
    expect(() => assertSafeMongoPipeline([{ $match: { active: true } }, { $limit: 5 }])).not.toThrow();
    expect(() => assertSafeMongoPipeline([{ $lookup: { from: "orders", localField: "_id", foreignField: "userId", as: "o" } }])).not.toThrow();
  });

  it("rejects $out", () => {
    expect(() => assertSafeMongoPipeline([{ $out: "users_copy" }])).toThrow(ValidationError);
  });

  it("rejects nested write stages", () => {
    expect(() => assertSafeMongoPipeline([{ $facet: { a: [{ $merge: "x" }] } }])).toThrow(ValidationError);
  });

  it("rejects server-side JavaScript", () => {
    expect(() => assertSafeMongoPipeline([{ $addFields: { x: { $function: { body: "function(){}", args: [], lang: "js" } } } }])).toThrow(ValidationError);
    expect(() => assertSafeMongoPipeline([{ $group: { _id: null, x: { $accumulator: {} } } }])).toThrow(ValidationError);
  });

  it("rejects $currentOp", () => {
    expect(() => assertSafeMongoPipeline([{ $currentOp: {} }])).toThrow(ValidationError);
  });

  it("rejects reading system collections via $lookup / $unionWith", () => {
    expect(() => assertSafeMongoPipeline([{ $lookup: { from: "system.users", as: "u", pipeline: [] } }])).toThrow(ValidationError);
    expect(() => assertSafeMongoPipeline([{ $unionWith: "system.views" }])).toThrow(ValidationError);
    expect(() => assertSafeMongoPipeline([{ $unionWith: { coll: "system.js" } }])).toThrow(ValidationError);
  });
});

describe("assertSafeMongoFilter", () => {
  it("allows ordinary filters", () => {
    expect(() => assertSafeMongoFilter({ age: { $gt: 18 }, $or: [{ a: 1 }, { b: 2 }] })).not.toThrow();
  });

  it("rejects $where and $function", () => {
    expect(() => assertSafeMongoFilter({ $where: "sleep(10000)" })).toThrow(ValidationError);
    expect(() => assertSafeMongoFilter({ $expr: { $function: { body: "x", args: [], lang: "js" } } })).toThrow(ValidationError);
    expect(() => assertSafeMongoFilter({ $and: [{ $where: "true" }] })).toThrow(ValidationError);
  });
});

describe("assertSafeMongoCollection", () => {
  it("rejects system collections", () => {
    expect(() => assertSafeMongoCollection("system.users")).toThrow(ValidationError);
    expect(() => assertSafeMongoCollection("users")).not.toThrow();
  });
});

describe("redactSecrets", () => {
  it("removes credentials from URIs and key/value strings", () => {
    expect(redactSecrets("failed postgresql://bob:hunter2@db:5432/app")).toBe("failed postgresql://***@db:5432/app");
    expect(redactSecrets("host=db password=hunter2 user=bob")).toBe("host=db password=*** user=bob");
  });
});

describe("serializeWithinLimit", () => {
  it("returns small results unchanged", () => {
    const result = { columns: ["a"], rows: [{ a: 1 }], rowCount: 1, truncated: false };
    expect(JSON.parse(serializeWithinLimit(result, 10_000))).toEqual(result);
  });

  it("drops rows until the payload fits", () => {
    const rows = Array.from({ length: 100 }, (_, i) => ({ i, pad: "x".repeat(100) }));
    const text = serializeWithinLimit({ columns: ["i", "pad"], rows, rowCount: 100, truncated: false }, 2_000);
    const parsed = JSON.parse(text);
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(2_000);
    expect(parsed.truncated).toBe(true);
    expect(parsed.rowCount).toBe(parsed.rows.length);
    expect(parsed.rows.length).toBeGreaterThan(0);
    expect(parsed.rows.length).toBeLessThan(100);
  });
});
