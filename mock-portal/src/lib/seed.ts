import { ROLE_OPTIONS } from "../config";
import type { Candidate } from "./types";

const SEED_COUNT = 23;
const FIRST_NAMES = ["Asha", "Ben", "Carla", "Dev", "Elena", "Farid", "Grace", "Hiro"] as const;
const LAST_NAMES = ["Patel", "Okafor", "Silva", "Novak", "Tanaka", "Reyes"] as const;
const SKILL_SETS = ["Python, SQL", "React, TypeScript", "Figma, Research", "Selenium, Pytest"] as const;

function pick<T>(items: readonly T[], index: number): T {
  const item = items[index % items.length];
  if (item === undefined) {
    throw new Error("pick() called with an empty list");
  }
  return item;
}

export function buildSeedCandidates(): Candidate[] {
  return Array.from({ length: SEED_COUNT }, (_, index) => {
    const first = pick(FIRST_NAMES, index);
    const last = pick(LAST_NAMES, index * 3);
    return {
      id: `seed-${index + 1}`,
      fullName: `${first} ${last}`,
      email: `${first}.${last}${index + 1}@example.com`.toLowerCase(),
      phone: `555-01${String(index).padStart(2, "0")}`,
      dateOfBirth: "1992-04-15",
      currentRole: pick(ROLE_OPTIONS, index),
      yearsOfExperience: String((index % 12) + 1),
      skills: pick(SKILL_SETS, index),
      noticePeriodDays: String(((index % 4) + 1) * 15),
      willingToRelocate: index % 2 === 0,
      resumeFileName: `${first.toLowerCase()}-resume.pdf`,
    };
  });
}
