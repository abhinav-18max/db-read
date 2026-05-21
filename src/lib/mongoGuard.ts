import { ValidationError } from "./errors.js";

const FORBIDDEN_STAGES = new Set(["$out", "$merge"]);

export function assertSafeMongoCollection(name: string): void {
  if (!name.trim()) {
    throw new ValidationError("Collection name is required.");
  }
}

export function assertSafeMongoPipeline(pipeline: unknown[]): void {
  for (const stage of pipeline) {
    if (!stage || typeof stage !== "object" || Array.isArray(stage)) {
      throw new ValidationError("Each pipeline stage must be an object.");
    }

    for (const key of Object.keys(stage as Record<string, unknown>)) {
      if (FORBIDDEN_STAGES.has(key)) {
        throw new ValidationError(`Aggregation stage ${key} is not allowed.`);
      }
    }
  }
}
