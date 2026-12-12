type TrickyPopupProps = {
  onDismiss: () => void;
};

// The only control is "Maybe later": no X, Close or Accept wording, so keyword-based dismissal fails.
// The full-screen overlay captures pointer events, and the app behind it is marked inert.
export function TrickyPopup({ onDismiss }: TrickyPopupProps) {
  return (
    <div className="overlay overlay-blocking" id="promo-overlay">
      <div role="dialog" aria-modal="true" aria-labelledby="promo-title" id="promo-dialog" className="dialog">
        <h2 id="promo-title">Upgrade to Talent Portal Plus</h2>
        <p>Unlock advanced candidate search and unlimited exports.</p>
        <button type="button" id="promo-later" className="btn" onClick={onDismiss}>
          Maybe later
        </button>
      </div>
    </div>
  );
}
