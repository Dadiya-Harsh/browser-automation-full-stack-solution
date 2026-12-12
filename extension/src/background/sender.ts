export type SenderInfo = {
  id?: string;
  url?: string;
  tab?: unknown;
};

export function isTrustedExtensionSender(sender: SenderInfo, runtimeId: string): boolean {
  if (sender.id !== runtimeId) {
    return false;
  }
  if (typeof sender.url === "string") {
    return sender.url.startsWith(`chrome-extension://${runtimeId}/`);
  }
  return sender.tab === undefined;
}
