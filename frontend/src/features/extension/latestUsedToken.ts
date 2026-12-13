import type { TokenRead } from "../../api/types";

export function latestUsedToken(tokens: TokenRead[]): TokenRead | null {
  let latest: TokenRead | null = null;
  for (const token of tokens) {
    if (token.last_used_at === null) {
      continue;
    }
    if (latest === null || Date.parse(token.last_used_at) > Date.parse(latest.last_used_at ?? "")) {
      latest = token;
    }
  }
  return latest;
}
