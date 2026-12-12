import { CSV_FILE_NAME, CSV_MIME } from "../config";
import type { Candidate } from "./types";

const CSV_HEADERS = ["Name", "Email", "Phone", "Role", "Experience (years)", "Skills", "Notice (days)", "Relocate"];

function escapeCell(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

export function buildCsv(candidates: Candidate[]): string {
  const rows = candidates.map((c) =>
    [
      c.fullName,
      c.email,
      c.phone,
      c.currentRole,
      c.yearsOfExperience,
      c.skills,
      c.noticePeriodDays,
      c.willingToRelocate ? "Yes" : "No",
    ].map(escapeCell),
  );
  return [CSV_HEADERS, ...rows].map((row) => row.join(",")).join("\n");
}

export function downloadCsv(candidates: Candidate[]): void {
  const url = URL.createObjectURL(new Blob([buildCsv(candidates)], { type: CSV_MIME }));
  const link = document.createElement("a");
  link.href = url;
  link.download = CSV_FILE_NAME;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
