type NewsletterModalProps = {
  onDismiss: () => void;
};

// v2 surprise popup with ordinary, clearly labelled dismiss controls.
export function NewsletterModal({ onDismiss }: NewsletterModalProps) {
  return (
    <div className="overlay">
      <div role="dialog" aria-modal="true" aria-labelledby="newsletter-title" id="newsletter-popup" className="dialog">
        <h2 id="newsletter-title">Get weekly hiring tips</h2>
        <p>Join our newsletter for interview guides and talent market news.</p>
        <div className="row">
          <button type="button" id="newsletter-subscribe" className="action action-primary" onClick={onDismiss}>
            Subscribe
          </button>
          <button type="button" id="newsletter-dismiss" className="action" onClick={onDismiss}>
            No thanks
          </button>
        </div>
      </div>
    </div>
  );
}
