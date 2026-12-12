import { CustomDropdown } from "../../components/CustomDropdown";
import { MenuDropdown } from "../../components/MenuDropdown";
import { TextField } from "../../components/TextField";
import { RESUME_ACCEPT, ROLE_OPTIONS } from "../../config";
import type { CandidateDraft } from "../../lib/types";
import type { FieldKey, FieldSpec, StepSpec, Variant } from "../../lib/variants";
import type { FieldErrors } from "./validation";

type StepFieldsProps = {
  step: StepSpec;
  variant: Variant;
  draft: CandidateDraft;
  errors: FieldErrors;
  resumeError: string;
  onChange: (patch: Partial<CandidateDraft>) => void;
  onResumeSelected: (file: File | undefined) => void;
};

const INPUT_TYPES: Partial<Record<FieldKey, string>> = {
  email: "email",
  phone: "tel",
  dateOfBirth: "date",
  yearsOfExperience: "number",
  noticePeriodDays: "number",
};

type TextKey = Exclude<FieldKey, "currentRole" | "willingToRelocate" | "resume">;

function ErrorLine({ message }: { message: string | undefined }) {
  if (!message) return null;
  return (
    <p className="error" role="alert">
      {message}
    </p>
  );
}

export function StepFields({ step, variant, draft, errors, resumeError, onChange, onResumeSelected }: StepFieldsProps) {
  function renderField(key: FieldKey) {
    const spec: FieldSpec = variant.fields[key];
    if (key === "currentRole") {
      const Dropdown = variant.dropdown === "menu" ? MenuDropdown : CustomDropdown;
      return (
        <div key={key}>
          <Dropdown
            id={spec.id}
            name={spec.name}
            label={spec.label}
            options={ROLE_OPTIONS}
            value={draft.currentRole}
            onChange={(currentRole) => onChange({ currentRole })}
          />
          <ErrorLine message={errors.currentRole} />
        </div>
      );
    }
    if (key === "willingToRelocate") {
      return (
        <div key={key} className="field checkbox">
          <input
            id={spec.id}
            name={spec.name}
            type="checkbox"
            checked={draft.willingToRelocate}
            onChange={(event) => onChange({ willingToRelocate: event.target.checked })}
          />
          <label htmlFor={spec.id}>{spec.label}</label>
        </div>
      );
    }
    if (key === "resume") {
      return (
        <div key={key} className="field">
          <label htmlFor={spec.id}>{spec.label}</label>
          <input
            id={spec.id}
            name={spec.name}
            type="file"
            accept={RESUME_ACCEPT}
            onChange={(event) => onResumeSelected(event.target.files?.[0])}
          />
          {draft.resumeFileName && <p className="muted">Selected: {draft.resumeFileName}</p>}
          <ErrorLine message={resumeError} />
        </div>
      );
    }
    const textKey: TextKey = key;
    return (
      <TextField
        key={key}
        id={spec.id}
        name={spec.name}
        label={spec.label}
        type={INPUT_TYPES[key]}
        value={draft[textKey]}
        error={errors[textKey]}
        onChange={(value) => onChange({ [textKey]: value })}
      />
    );
  }

  return (
    <fieldset>
      <legend>{step.legend}</legend>
      {step.fields.map(renderField)}
    </fieldset>
  );
}
