import { EMBEDDED_FORM_URL } from "../config";

export function EmbeddedFormPage() {
  return (
    <section>
      <h1>Referrals</h1>
      <p className="muted">Refer a friend using the form below. It lives in an embedded frame.</p>
      <iframe id="referral-frame" name="referral-frame" title="Referral form" src={EMBEDDED_FORM_URL} className="frame" />
    </section>
  );
}
