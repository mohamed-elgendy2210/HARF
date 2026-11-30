import happyMascot from '../../../../Branding/Character/happy.png';

export default function LoadingState({
  message = 'جارٍ التحميل…',
  compact = false,
  className = ''
}) {
  return (
    <div className={`loading-state${compact ? ' loading-state--compact' : ''} ${className}`.trim()}
      role="status" aria-live="polite" aria-busy="true">
      <span className="loading-state__character" aria-hidden="true">
        <img src={happyMascot} alt="" />
      </span>
      <span className="loading-state__dots" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      <span className="loading-state__message">{message}</span>
    </div>
  );
}
