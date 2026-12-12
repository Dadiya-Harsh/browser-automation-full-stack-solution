import type { Message, MessageType, ResponseFor } from "./messages";

// Used by the options page and side panel; only the background talks to the backend.
export async function sendMessage<M extends Message>(
  message: M,
): Promise<ResponseFor<M["type"] & MessageType>> {
  const response: unknown = await chrome.runtime.sendMessage(message);
  if (response === undefined) {
    throw new Error("The extension background did not answer.");
  }
  return response as ResponseFor<M["type"] & MessageType>;
}
