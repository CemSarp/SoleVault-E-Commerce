import { useState } from "react";
import { Star } from "lucide-react";

import { extractErrorMessage } from "../lib/format";
import { httpRequest } from "../lib/http";

function ReviewSubmissionForm({ sneakerId, accessToken, onSubmitted }) {
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [successAt, setSuccessAt] = useState(0);
  const [lastSubmissionHadComment, setLastSubmissionHadComment] = useState(false);

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (rating < 1 || rating > 5) {
      setError("Choose a rating between 1 and 5 stars.");
      return;
    }
    setLoading(true);
    setError("");
    const trimmedComment = comment.trim();
    try {
      await httpRequest(`/api/products/sneakers/${sneakerId}/reviews/create/`, {
        method: "POST",
        token: accessToken,
        body: {
          rating,
          ...(trimmedComment ? { comment: trimmedComment } : {}),
        },
      });
      setLastSubmissionHadComment(Boolean(trimmedComment));
      setRating(0);
      setComment("");
      setSuccessAt(Date.now());
      onSubmitted?.();
    } catch (err) {
      setError(extractErrorMessage(err, "Could not submit your review."));
    } finally {
      setLoading(false);
    }
  };

  return (
    <form className="review-form" onSubmit={handleSubmit}>
      {successAt ? (
        <p className="review-success" role="status" key={successAt}>
          {lastSubmissionHadComment
            ? "Your review has been submitted and is awaiting moderation."
            : "Your rating has been saved."}
        </p>
      ) : null}

      <div className="form-group">
        <span className="review-form-label">Rating</span>
        <div className="review-stars-picker" role="radiogroup" aria-label="Star rating">
          {[1, 2, 3, 4, 5].map((star) => {
            const active = rating >= star;
            return (
              <button
                key={star}
                type="button"
                className={`review-star-btn${active ? " is-active" : ""}`}
                onClick={() => setRating(star)}
                aria-label={`Rate ${star} star${star > 1 ? "s" : ""}`}
                aria-pressed={rating === star}
              >
                <Star
                  size={18}
                  strokeWidth={1.5}
                  fill={active ? "currentColor" : "none"}
                  aria-hidden="true"
                />
              </button>
            );
          })}
        </div>
      </div>

      <div className="form-group">
        <label htmlFor="review-comment" className="review-form-label">
          Comment (optional)
        </label>
        <textarea
          id="review-comment"
          value={comment}
          onChange={(event) => setComment(event.target.value)}
          placeholder="Share sizing, comfort, or build notes"
          rows={4}
        />
      </div>

      {error ? <p className="review-error" role="alert">{error}</p> : null}

      <button type="submit" className="sv-btn-primary" disabled={loading}>
        {loading
          ? "Submitting..."
          : comment.trim()
            ? "Submit review"
            : "Submit rating"}
      </button>
    </form>
  );
}

export default ReviewSubmissionForm;
