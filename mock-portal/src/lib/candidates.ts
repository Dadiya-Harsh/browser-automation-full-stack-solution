import { STORAGE_KEY_CANDIDATES } from "../config";
import { buildSeedCandidates } from "./seed";
import type { Candidate, CandidateDraft } from "./types";

export function loadCandidates(): Candidate[] {
  const raw = window.localStorage.getItem(STORAGE_KEY_CANDIDATES);
  if (raw === null) {
    const seeded = buildSeedCandidates();
    saveCandidates(seeded);
    return seeded;
  }
  return JSON.parse(raw) as Candidate[];
}

function saveCandidates(candidates: Candidate[]): void {
  window.localStorage.setItem(STORAGE_KEY_CANDIDATES, JSON.stringify(candidates));
}

export function addCandidate(draft: CandidateDraft): Candidate {
  // crypto.randomUUID() only exists in secure contexts, and the portal is served over plain http inside Docker.
  const candidate: Candidate = { ...draft, id: `cand-${Date.now()}-${Math.random().toString(36).slice(2)}` };
  saveCandidates([...loadCandidates(), candidate]);
  return candidate;
}

export function searchCandidates(candidates: Candidate[], query: string): Candidate[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") {
    return candidates;
  }
  return candidates.filter((c) =>
    [c.fullName, c.email, c.currentRole, c.skills].some((value) => value.toLowerCase().includes(needle)),
  );
}

export function paginate<T>(items: T[], page: number, pageSize: number): T[] {
  const start = (page - 1) * pageSize;
  return items.slice(start, start + pageSize);
}

export function pageCount(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(total / pageSize));
}
