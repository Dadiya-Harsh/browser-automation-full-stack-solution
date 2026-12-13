export const queryKeys = {
  auth: {
    me: ["auth", "me"] as const,
  },
  health: ["health"] as const,
  overview: ["overview"] as const,
  documents: {
    all: ["documents"] as const,
    list: (params: Record<string, unknown>) => ["documents", "list", params] as const,
    detail: (id: string) => ["documents", "detail", id] as const,
  },
  profiles: {
    all: ["profiles"] as const,
    list: (params: Record<string, unknown>) => ["profiles", "list", params] as const,
    detail: (id: string) => ["profiles", "detail", id] as const,
  },
  credentials: {
    all: ["credentials"] as const,
    list: (params: Record<string, unknown>) => ["credentials", "list", params] as const,
  },
  workflows: {
    all: ["workflows"] as const,
    list: (params: Record<string, unknown>) => ["workflows", "list", params] as const,
    detail: (id: string) => ["workflows", "detail", id] as const,
  },
  runs: {
    all: ["runs"] as const,
    list: (params: Record<string, unknown>) => ["runs", "list", params] as const,
    detail: (id: string) => ["runs", "detail", id] as const,
    pausedCount: ["runs", "pausedCount"] as const,
    live: (id: string) => ["runs", "live", id] as const,
    downloads: (id: string) => ["runs", "downloads", id] as const,
  },
  runSteps: {
    all: ["run-steps"] as const,
    detail: (id: string) => ["run-steps", "detail", id] as const,
    prunedDom: (id: string) => ["run-steps", "pruned-dom", id] as const,
  },
  heals: {
    all: ["heals"] as const,
    list: (params: Record<string, unknown>) => ["heals", "list", params] as const,
    detail: (id: string) => ["heals", "detail", id] as const,
  },
  tokens: {
    all: ["tokens"] as const,
  },
  extension: {
    status: ["extension", "status"] as const,
  },
  mappings: {
    all: ["mappings"] as const,
    list: (params: Record<string, unknown>) => ["mappings", "list", params] as const,
    detail: (id: string) => ["mappings", "detail", id] as const,
  },
  settings: ["settings"] as const,
};
