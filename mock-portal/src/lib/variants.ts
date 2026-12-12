import type { PortalVersion } from "../config";

export type FieldKey =
  | "fullName"
  | "email"
  | "phone"
  | "dateOfBirth"
  | "currentRole"
  | "yearsOfExperience"
  | "skills"
  | "noticePeriodDays"
  | "willingToRelocate"
  | "resume";

export type FieldSpec = { id: string; name: string; label: string };
export type ButtonSpec = { id: string; text: string; className: string };
export type StepSpec = { title: string; legend: string; fields: FieldKey[] };

export type Variant = {
  fields: Record<FieldKey, FieldSpec>;
  steps: StepSpec[];
  buttons: { next: ButtonSpec; back: ButtonSpec; submit: ButtonSpec };
  ids: { review: string; success: string };
  dropdown: "listbox" | "menu";
};

function field(id: string, label: string, name: string = id): FieldSpec {
  return { id, name, label };
}

const V1: Variant = {
  fields: {
    fullName: field("full-name", "Full name"),
    email: field("email", "Email address"),
    phone: field("phone", "Phone number"),
    dateOfBirth: field("date-of-birth", "Date of birth"),
    currentRole: field("current-role", "Current role"),
    yearsOfExperience: field("years-of-experience", "Years of experience"),
    skills: field("skills", "Skills (comma separated)"),
    noticePeriodDays: field("notice-period", "Notice period (days)"),
    willingToRelocate: field("relocate", "Willing to relocate"),
    resume: field("resume", "Resume"),
  },
  steps: [
    { title: "Personal info", legend: "Personal information", fields: ["fullName", "email", "phone", "dateOfBirth"] },
    {
      title: "Professional",
      legend: "Professional details",
      fields: ["currentRole", "yearsOfExperience", "skills", "noticePeriodDays", "willingToRelocate"],
    },
    { title: "Documents & review", legend: "Documents and review", fields: ["resume"] },
  ],
  buttons: {
    next: { id: "next-button", text: "Next", className: "btn btn-primary" },
    back: { id: "back-button", text: "Back", className: "btn" },
    submit: { id: "submit-button", text: "Submit", className: "btn btn-primary" },
  },
  ids: { review: "review-summary", success: "success-message" },
  dropdown: "listbox",
};

// Same fields and meaning as V1, but every hook a saved selector could use has changed.
const V2: Variant = {
  fields: {
    fullName: field("candidate-name", "Candidate name", "candidateName"),
    email: field("contact-email", "Email", "contactEmail"),
    phone: field("mobile-number", "Mobile number", "mobile"),
    dateOfBirth: field("birth-date", "Birth date", "birthDate"),
    currentRole: field("role-select", "Current job title", "jobTitle"),
    yearsOfExperience: field("experience-years", "Total experience (years)", "experienceYears"),
    skills: field("key-skills", "Key skills (comma separated)", "keySkills"),
    noticePeriodDays: field("notice-days", "Notice period in days", "noticeDays"),
    willingToRelocate: field("open-to-relocation", "Open to relocation", "openToRelocation"),
    resume: field("resume-upload", "Upload resume", "resumeUpload"),
  },
  steps: [
    { title: "Candidate details", legend: "Candidate details", fields: ["email", "fullName", "dateOfBirth"] },
    {
      title: "Role and experience",
      legend: "Role and experience",
      fields: ["phone", "currentRole", "yearsOfExperience", "skills", "noticePeriodDays", "willingToRelocate"],
    },
    { title: "Resume and confirmation", legend: "Resume and confirmation", fields: ["resume"] },
  ],
  buttons: {
    next: { id: "continue-btn", text: "Continue", className: "action action-primary" },
    back: { id: "previous-btn", text: "Previous", className: "action" },
    submit: { id: "save-candidate-btn", text: "Save candidate", className: "action action-primary" },
  },
  ids: { review: "summary-panel", success: "save-confirmation" },
  dropdown: "menu",
};

const VARIANTS: Record<PortalVersion, Variant> = { v1: V1, v2: V2 };

export function getVariant(version: PortalVersion): Variant {
  return VARIANTS[version];
}
