// One discriminated union for every message between the extension's parts.
export type Message = { type: "PING" };

export type PingResponse = { type: "PONG" };

export function isMessage(value: unknown): value is Message {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    (value as { type: unknown }).type === "PING"
  );
}
