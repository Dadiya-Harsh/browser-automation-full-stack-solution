export type Candidate = {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  dateOfBirth: string;
  currentRole: string;
  yearsOfExperience: string;
  skills: string;
  noticePeriodDays: string;
  willingToRelocate: boolean;
  resumeFileName: string;
};

export type CandidateDraft = Omit<Candidate, "id">;

export const EMPTY_DRAFT: CandidateDraft = {
  fullName: "",
  email: "",
  phone: "",
  dateOfBirth: "",
  currentRole: "",
  yearsOfExperience: "",
  skills: "",
  noticePeriodDays: "",
  willingToRelocate: false,
  resumeFileName: "",
};
