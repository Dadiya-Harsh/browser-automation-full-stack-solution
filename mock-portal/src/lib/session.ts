import { SESSION_COOKIE, SESSION_COOKIE_VALUE, SESSION_MAX_AGE_SECONDS } from "../config";

export function isLoggedIn(): boolean {
  return document.cookie
    .split("; ")
    .some((pair) => pair === `${SESSION_COOKIE}=${SESSION_COOKIE_VALUE}`);
}

export function startSession(): void {
  document.cookie = `${SESSION_COOKIE}=${SESSION_COOKIE_VALUE}; max-age=${SESSION_MAX_AGE_SECONDS}; path=/; SameSite=Lax`;
}

export function endSession(): void {
  document.cookie = `${SESSION_COOKIE}=; max-age=0; path=/`;
}
