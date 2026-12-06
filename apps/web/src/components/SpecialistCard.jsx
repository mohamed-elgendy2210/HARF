import { getApiUrl } from '../lib/api.js';
import { displayNameOrFallback } from '../lib/displayName.js';
import defaultSpecialistImage from '../../../../Branding/Character/have-Idea.png';

export default function SpecialistCard({ specialist, specialistPlaceholderUrl = null }) {
  const displayName = displayNameOrFallback(specialist.displayName);
  const portraitUrl = specialist.profilePhotoUrl
    ? getApiUrl(specialist.profilePhotoUrl)
    : specialistPlaceholderUrl
      ? getApiUrl(specialistPlaceholderUrl)
      : defaultSpecialistImage;
  return (
    <article className="specialist-card">
      <span className="specialist-card__portrait-wrap">
        <img
          className="specialist-card__portrait specialist-card__portrait--landscape"
          src={portraitUrl}
          alt={specialist.profilePhotoUrl ? `الصورة الشخصية لـ${displayName}` : `صورة بديلة للأخصائي ${displayName}`}
          onError={(event) => {
            event.currentTarget.onerror = null;
            event.currentTarget.src = defaultSpecialistImage;
          }}
        />
      </span>
      <h3>{displayName}</h3>
      <strong>{specialist.specialty}</strong>
      <p>{specialist.credentials}</p>
      <p>{specialist.bio}</p>
      <div className="specialist-card__footer">
        {specialist.appointmentAvailable ? (
          <>
            <p className="specialist-card__price">
              {new Intl.NumberFormat('ar-EG', {
                style: 'currency',
                currency: specialist.appointmentCurrency
              }).format(specialist.appointmentPriceMinor / 100)}
              {' · '}{specialist.appointmentDurationMinutes} دقيقة
            </p>
            <a className="button button--small button--primary specialist-card__booking" href="/dashboard?section=specialists">
              عرض المواعيد والحجز
            </a>
          </>
        ) : <p className="specialist-card__unavailable">لا تتوفر مواعيد للحجز حاليًا.</p>}
      </div>
    </article>
  );
}
