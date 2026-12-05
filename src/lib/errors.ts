export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

export class ExecutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExecutionError";
  }
}

/**
 * Turn a driver error into a message that is safe to hand back to the MCP client:
 * strips credentials from connection strings and keeps only the error's message.
 */
export function describeError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return redactSecrets(raw);
}

export function redactSecrets(text: string): string {
  return text
    // scheme://user:password@host  ->  scheme://***@host
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, "$1***@")
    // password=... / pwd=... in key/value connection strings
    .replace(/\b(password|pwd)\s*=\s*[^\s;&]+/gi, "$1=***");
}
