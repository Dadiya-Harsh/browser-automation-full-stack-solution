type CookieConsentModalProps = {
  onDismiss: () => void;
};

export function CookieConsentModal({ onDismiss }: CookieConsentModalProps) {
  return (
    <div className="overlay">
      <div role="dialog" aria-modal="true" aria-labelledby="cookie-title" id="cookie-consent" className="dialog">
        <h2 id="cookie-title">We use cookies</h2>
        <p>This portal uses cookies to keep you signed in and to remember your preferences.</p>
        <div className="row">
          <button type="button" id="cookie-accept" className="btn btn-primary" onClick={onDismiss}>
            Accept
          </button>
          <button type="button" id="cookie-close" className="btn" onClick={onDismiss}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
