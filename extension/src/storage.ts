import { STORAGE_KEYS } from "./settings";

export type Config = {
  backendUrl: string | null;
  token: string | null;
  needsReconnect: boolean;
};

export type Storage = {
  load(): Promise<Config>;
  saveBackendUrl(backendUrl: string): Promise<void>;
  saveConnection(backendUrl: string, token: string): Promise<void>;
  clearToken(markReconnect: boolean): Promise<void>;
};

// chrome.storage.local only: sync would copy the token to other devices.
export function createStorage(area: chrome.storage.StorageArea = chrome.storage.local): Storage {
  return {
    async load() {
      const stored = await area.get(Object.values(STORAGE_KEYS));
      const backendUrl = stored[STORAGE_KEYS.backendUrl];
      const token = stored[STORAGE_KEYS.token];
      return {
        backendUrl: typeof backendUrl === "string" ? backendUrl : null,
        token: typeof token === "string" && token !== "" ? token : null,
        needsReconnect: stored[STORAGE_KEYS.needsReconnect] === true,
      };
    },
    async saveBackendUrl(backendUrl) {
      await area.set({ [STORAGE_KEYS.backendUrl]: backendUrl });
    },
    async saveConnection(backendUrl, token) {
      await area.set({
        [STORAGE_KEYS.backendUrl]: backendUrl,
        [STORAGE_KEYS.token]: token,
        [STORAGE_KEYS.needsReconnect]: false,
      });
    },
    async clearToken(markReconnect) {
      // Flag first: if the worker dies between the calls, the panel still shows Reconnect.
      await area.set({ [STORAGE_KEYS.needsReconnect]: markReconnect });
      await area.remove(STORAGE_KEYS.token);
    },
  };
}
