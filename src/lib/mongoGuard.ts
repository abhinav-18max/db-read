import { ValidationError } from "./errors.js";

// Write stages, server-side JavaScript, and server-wide introspection stages.
// Checked at every nesting depth ($facet, $lookup.pipeline, $unionWith.pipeline, $expr, ...).
const FORBIDDEN_OPERATORS = new Set([
  "$out",
  "$merge",
  "$where",
  "$function",
  "$accumulator",
  "$currentOp",
  "$listSessions",
  "$listLocalSessions",
  "$planCacheStats"
]);

const MAX_DEPTH = 100;

export function assertSafeMongoCollection(name: string): void {
  if (!name.trim()) {
    throw new ValidationError("Collection name is required.");
  }

  if (name.startsWith("system.")) {
    throw new ValidationError(`System collection '${name}' is not allowed.`);
  }
}

export function assertSafeMongoFilter(filter: Record<string, unknown>): void {
  walk(filter, 0);
}

export function assertSafeMongoPipeline(pipeline: unknown[]): void {
  for (const stage of pipeline) {
    if (!stage || typeof stage !== "object" || Array.isArray(stage)) {
      throw new ValidationError("Each pipeline stage must be an object.");
    }
  }

  walk(pipeline, 0);
}

function walk(value: unknown, depth: number): void {
  if (depth > MAX_DEPTH) {
    throw new ValidationError("Query is nested too deeply.");
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      walk(item, depth + 1);
    }
    return;
  }

  if (!value || typeof value !== "object") {
    return;
  }

  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_OPERATORS.has(key)) {
      throw new ValidationError(`MongoDB operator ${key} is not allowed.`);
    }

    assertSafeCrossCollectionRef(key, child);
    walk(child, depth + 1);
  }
}

// $lookup / $graphLookup / $unionWith can read other collections; keep them away from system.*.
function assertSafeCrossCollectionRef(key: string, child: unknown): void {
  let target: unknown;

  if (key === "$lookup" || key === "$graphLookup") {
    target = (child as Record<string, unknown> | null)?.from;
  } else if (key === "$unionWith") {
    target = typeof child === "string" ? child : (child as Record<string, unknown> | null)?.coll;
  } else {
    return;
  }

  if (typeof target === "string") {
    assertSafeMongoCollection(target);
  } else if (target !== undefined && target !== null) {
    throw new ValidationError(`${key} must reference a collection by name.`);
  }
}
