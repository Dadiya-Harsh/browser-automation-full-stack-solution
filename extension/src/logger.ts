import { LOG_PREFIX } from "./settings";

// Callers pass short messages and error text only. Never pass a token or request headers.
export const logger = {
  warn: (message: string): void => console.warn(LOG_PREFIX, message),
  error: (message: string): void => console.error(LOG_PREFIX, message),
};

// Name only: an error message can echo request data, and the token must never reach a log.
export function errorText(error: unknown): string {
  return error instanceof Error ? error.name : "unknown error";
}
