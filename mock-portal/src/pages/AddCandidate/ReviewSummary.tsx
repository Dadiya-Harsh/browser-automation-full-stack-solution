import type { CandidateDraft } from "../../lib/types";
import type { FieldKey, Variant } from "../../lib/variants";

const REVIEW_KEYS: Exclude<FieldKey, "resume" | "willingToRelocate">[] = [
  "fullName",
  "email",
  "phone",
  "dateOfBirth",
  "currentRole",
  "yearsOfExperience",
  "skills",
  "noticePeriodDays",
];

type ReviewSummaryProps = { draft: CandidateDraft; variant: Variant };

function ReviewRow({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{value === "" ? "-" : value}</dd>
    </>
  );
}

export function ReviewSummary({ draft, variant }: ReviewSummaryProps) {
  return (
    <>
      <h3>Review</h3>
      <dl className="review" id={variant.ids.review}>
        {REVIEW_KEYS.map((key) => (
          <ReviewRow key={key} label={variant.fields[key].label} value={draft[key]} />
        ))}
        <ReviewRow label={variant.fields.willingToRelocate.label} value={draft.willingToRelocate ? "Yes" : "No"} />
      </dl>
    </>
  );
}
