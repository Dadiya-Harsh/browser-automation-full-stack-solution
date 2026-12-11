import type { Message, PingResponse } from "../messages";

export function handleMessage(message: Message): PingResponse {
  switch (message.type) {
    case "PING":
      return { type: "PONG" };
  }
}
