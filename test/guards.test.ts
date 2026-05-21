import { describe, expect, it } from "vitest";
import { assertSafeMongoPipeline } from "../src/lib/mongoGuard.js";
import { ValidationError } from "../src/lib/errors.js";
import { assertReadOnlySql } from "../src/lib/sqlGuard.js";

describe("assertReadOnlySql", () => {
  it("allows select queries", () => {
    expect(() => assertReadOnlySql("select * from users")).not.toThrow();
  });

  it("rejects writes", () => {
    expect(() => assertReadOnlySql("delete from users")).toThrow(ValidationError);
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
});

describe("assertSafeMongoPipeline", () => {
  it("allows read-only stages", () => {
    expect(() => assertSafeMongoPipeline([{ $match: { active: true } }, { $limit: 5 }])).not.toThrow();
  });

  it("rejects $out", () => {
    expect(() => assertSafeMongoPipeline([{ $out: "users_copy" }])).toThrow(ValidationError);
  });
});
