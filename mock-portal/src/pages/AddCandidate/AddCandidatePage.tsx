import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";

import { ROUTES } from "../../config";
import { usePortalSettings } from "../../context/PortalSettingsContext";
import { addCandidate } from "../../lib/candidates";
import { EMPTY_DRAFT, type CandidateDraft } from "../../lib/types";
import { getVariant } from "../../lib/variants";
import { ReviewSummary } from "./ReviewSummary";
import { StepFields } from "./StepFields";
import { validatePersonal, validateProfessional, validateResume, type FieldErrors } from "./validation";

const RESUME_REQUIRED_MESSAGE = "Upload a resume before submitting.";

export function AddCandidatePage() {
  const { settings } = usePortalSettings();
  const variant = getVariant(settings.version);
  const lastStep = variant.steps.length - 1;
  const { next, back, submit } = variant.buttons;
  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState<CandidateDraft>(EMPTY_DRAFT);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [resumeError, setResumeError] = useState("");
  const [addedName, setAddedName] = useState("");

  // Draft lives in this component, above the steps, so values survive Next/Back.
  function patchDraft(patch: Partial<CandidateDraft>) {
    setDraft((prev) => ({ ...prev, ...patch }));
  }

  function handleResume(file: File | undefined) {
    if (!file) {
      patchDraft({ resumeFileName: "" });
      return;
    }
    const problem = validateResume(file);
    setResumeError(problem ?? "");
    patchDraft({ resumeFileName: problem ? "" : file.name });
  }

  function handleNext() {
    const found = step === 0 ? validatePersonal(draft) : validateProfessional(draft);
    setErrors(found);
    if (Object.keys(found).length === 0) setStep((prev) => prev + 1);
  }

  function handleBack() {
    setErrors({});
    setStep((prev) => prev - 1);
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (draft.resumeFileName === "") {
      setResumeError(RESUME_REQUIRED_MESSAGE);
      return;
    }
    addCandidate(draft);
    setAddedName(draft.fullName);
    setDraft(EMPTY_DRAFT);
    setStep(0);
  }

  return (
    <section>
      <h1>Add Candidate</h1>
      {addedName && (
        <p className="success" role="status" id={variant.ids.success}>
          Candidate {addedName} was added successfully. <Link to={ROUTES.candidates}>View candidates</Link>
        </p>
      )}
      <ol className="steps" aria-label="Progress">
        {variant.steps.map((item, index) => (
          <li key={item.title} aria-current={index === step ? "step" : undefined}>
            Step {index + 1}: {item.title}
          </li>
        ))}
      </ol>
      <form className="card" onSubmit={handleSubmit} noValidate>
        <StepFields
          step={variant.steps[step] ?? variant.steps[0]!}
          variant={variant}
          draft={draft}
          errors={errors}
          resumeError={resumeError}
          onChange={patchDraft}
          onResumeSelected={handleResume}
        />
        {step === lastStep && <ReviewSummary draft={draft} variant={variant} />}
        <div className="row">
          {step > 0 && (
            <button type="button" id={back.id} className={back.className} onClick={handleBack}>
              {back.text}
            </button>
          )}
          {step < lastStep && (
            <button type="button" id={next.id} className={next.className} onClick={handleNext}>
              {next.text}
            </button>
          )}
          {step === lastStep && !settings.removeSubmit && (
            <button type="submit" id={submit.id} className={submit.className}>
              {submit.text}
            </button>
          )}
        </div>
      </form>
    </section>
  );
}
