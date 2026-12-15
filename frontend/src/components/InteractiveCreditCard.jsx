import { Wifi } from "lucide-react";

function detectCardNetwork(rawNumber) {
  const digits = String(rawNumber || "").replace(/\D/g, "");
  if (digits.startsWith("4")) return "VISA";
  if (/^(5[1-5]|2[2-7])/.test(digits)) return "MASTERCARD";
  if (/^3[47]/.test(digits)) return "AMEX";
  if (/^6(?:011|5)/.test(digits)) return "DISCOVER";
  return "SOLEVAULT";
}

function formatDisplayGroups(rawNumber) {
  const clean = String(rawNumber || "").replace(/\s+/g, "").slice(0, 16);
  const padded = clean.padEnd(16, "•");
  return [
    padded.slice(0, 4),
    padded.slice(4, 8),
    padded.slice(8, 12),
    padded.slice(12, 16),
  ];
}

function InteractiveCreditCard({
  cardNumber = "",
  cardHolder = "",
  cardExpiry = "",
  cardCvv = "",
  isFlipped = false,
  activeField = "",
  expiryInvalid = false,
  onToggleFlip,
}) {
  const network = detectCardNetwork(cardNumber);
  const groups = formatDisplayGroups(cardNumber);
  const displayHolder = (cardHolder || "").trim().toUpperCase() || "CARDHOLDER NAME";
  const displayExpiry = (cardExpiry || "").trim() || "MM/YY";
  const displayCvv = (cardCvv || "").trim() || "•••";

  return (
    <div
      className={`card-3d-scene ${isFlipped ? "is-flipped" : ""}`}
      onClick={onToggleFlip}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onToggleFlip?.();
        }
      }}
      aria-label={isFlipped ? "Showing back of payment card. Click to flip to front." : "Showing front of payment card. Click to flip to back."}
    >
      <div className="card-3d-inner">
        {/* Front Face */}
        <div className="card-3d-face card-3d-front">
          <div className="card-3d-track-pattern" aria-hidden="true" />
          <div className="card-3d-top">
            <div className="card-3d-chip-row">
              <div className="card-3d-chip" aria-hidden="true">
                <span />
                <span />
                <span />
                <span />
              </div>
              <Wifi size={18} strokeWidth={1.75} className="card-3d-nfc" aria-hidden="true" />
            </div>
            <span className="card-3d-network">{network}</span>
          </div>

          <div
            className={`card-3d-number ${activeField === "number" ? "is-highlighted" : ""}`}
            aria-label="Card number preview"
          >
            {groups.map((group, idx) => (
              <span key={idx} className="card-3d-group">
                {group}
              </span>
            ))}
          </div>

          <div className="card-3d-bottom">
            <div className={`card-3d-field ${activeField === "holder" ? "is-highlighted" : ""}`}>
              <span className="card-3d-label">Cardholder</span>
              <span className="card-3d-value card-3d-holder">{displayHolder}</span>
            </div>
            <div
              className={`card-3d-field card-3d-expiry-box ${
                activeField === "expiry" ? "is-highlighted" : ""
              } ${expiryInvalid ? "is-invalid" : ""}`}
            >
              <span className="card-3d-label">Valid thru</span>
              <span className="card-3d-value">{displayExpiry}</span>
            </div>
          </div>
        </div>

        {/* Back Face */}
        <div className="card-3d-face card-3d-back">
          <div className="card-3d-magstripe" aria-hidden="true" />
          <div className="card-3d-back-body">
            <div className="card-3d-sig-row">
              <div className="card-3d-signature">
                <span>{displayHolder}</span>
              </div>
              <div className={`card-3d-cvv-box ${activeField === "cvv" ? "is-highlighted" : ""}`}>
                <span className="card-3d-cvv-label">CVV</span>
                <span className="card-3d-cvv-value">{displayCvv}</span>
              </div>
            </div>
            <div className="card-3d-back-footer">
              <span>SOLEVAULT PAY · DEMO CARD</span>
              <span className="card-3d-network">{network}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default InteractiveCreditCard;
