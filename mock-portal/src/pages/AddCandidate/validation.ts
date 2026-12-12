import { RESUME_EXTENSIONS, RESUME_MAX_BYTES } from "../../config";
import type { CandidateDraft } from "../../lib/types";

export type FieldErrors = Partial<Record<keyof CandidateDraft, string>>;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validatePersonal(draft: CandidateDraft): FieldErrors {
  const errors: FieldErrors = {};
  if (draft.fullName.trim() === "") errors.fullName = "Full name is required.";
  if (!EMAIL_PATTERN.test(draft.email)) errors.email = "Enter a valid email address.";
  if (draft.dateOfBirth === "") errors.dateOfBirth = "Date of birth is required.";
  return errors;
}

export function validateProfessional(draft: CandidateDraft): FieldErrors {
  const errors: FieldErrors = {};
  if (draft.currentRole === "") errors.currentRole = "Choose a current role.";
  if (draft.yearsOfExperience === "" || Number(draft.yearsOfExperience) < 0) {
    errors.yearsOfExperience = "Enter years of experience.";
  }
  return errors;
}

export function validateResume(file: File): string | null {
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (!(RESUME_EXTENSIONS as readonly string[]).includes(extension)) {
    return "Resume must be a PDF, DOC or DOCX file.";
  }
  if (file.size > RESUME_MAX_BYTES) return "Resume must be 2 MB or smaller.";
  return null;
}
