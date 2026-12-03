import { useEffect, useMemo, useRef, useState } from 'react';
import AuthPanel from '../AuthPanel.jsx';
import BrandLogo from '../BrandLogo.jsx';
import LoadingState from '../LoadingState.jsx';
import { apiRequest, getApiUrl, setCsrfToken } from '../../lib/api.js';
import DropdownSelect from '../DropdownSelect.jsx';
import {
  GameAnswerOptions,
  GameAudio,
  GameCompletion,
  GameBackgroundAudio,
  GameCompanion,
  GameFeedback,
  GameImage,
  GameInstructions,
  GameProgress
} from './GameComponents.jsx';
import { stopGameAudio } from '../../lib/gameAudio.js';
import SpatialGameActivity from './SpatialGameActivity.jsx';
import LearningAdventureMap from './LearningAdventureMap.jsx';

const gameNames = {
  'first-letter-trial': 'رحلة الحرف الأول',
  'word-sounds': 'فقاعات الأصوات',
  'word-match': 'صندوق الكلمات',
  'spatial-relationships': 'فين المكان؟'
};

function routeGameId() {
  const match = window.location.pathname.match(/^\/games\/([^/]+)\/?$/);
  return match ? decodeURIComponent(match[1]) : '';
}

function gameHref(gameId, childId, accessMode = 'path') {
  const query = childId
    ? `?childId=${encodeURIComponent(childId)}&accessMode=${accessMode}`
    : '';
  return `/games/${encodeURIComponent(gameId)}${query}`;
}

function shuffledIndexes(length) {
  const indexes = Array.from({ length }, (_, index) => index);
  for (let index = indexes.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [indexes[index], indexes[swapIndex]] = [indexes[swapIndex], indexes[index]];
  }
  if (indexes.length > 1 && indexes.every((value, index) => value === index)) {
    indexes.push(indexes.shift());
  }
  return indexes;
}

function GameHeader({ backHref = '/games', showAuth = true, immersive = false, onBack, logoUrl = null }) {
  return (
    <header className={`game-page__header${immersive ? ' game-page__header--immersive' : ''}`}>
      <a className="button button--small button--outline" href={backHref} onClick={onBack}>العودة</a>
      {immersive ? <strong>عالم حرف للتعلّم واللعب</strong> : <BrandLogo compact homeHref="/" logoUrl={logoUrl} />}
      {showAuth && <AuthPanel logoUrl={logoUrl} />}
    </header>
  );
}

function GameCatalog({ settings }) {
  const [games, setGames] = useState([]);
  const [allGames, setAllGames] = useState([]);
  const [assignedPaths, setAssignedPaths] = useState([]);
  const [journeyLevels, setJourneyLevels] = useState([]);
  const [totalStars, setTotalStars] = useState(0);
  const [starsByGame, setStarsByGame] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [errorCode, setErrorCode] = useState('');
  const [catalogView, setCatalogView] = useState(
    () => new URLSearchParams(window.location.search).get('view') === 'all' ? 'all' : 'recommended'
  );
  const [subscriptionActive, setSubscriptionActive] = useState(false);
  const childId = new URLSearchParams(window.location.search).get('childId') ?? '';

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setErrorCode('');
    setGames([]);
    setAllGames([]);
    setAssignedPaths([]);
    setJourneyLevels([]);
    setTotalStars(0);
    setStarsByGame({});
    const request = childId
      ? Promise.all([
        apiRequest(`/api/v1/children/${encodeURIComponent(childId)}/learning-activities`),
        apiRequest(`/api/v1/children/${encodeURIComponent(childId)}/learning-journey`),
        apiRequest(`/api/v1/children/${encodeURIComponent(childId)}/rewards`),
        apiRequest('/api/v1/games'),
        apiRequest('/api/v1/auth/subscription')
      ])
      : apiRequest('/api/v1/games');
    request
      .then((result) => {
        if (!active) return;
        if (childId) {
          const [catalog, journey, rewards, publicCatalog, billing] = result;
          setGames(catalog.activities);
          setAllGames(publicCatalog.games);
          setAssignedPaths(catalog.paths);
          setJourneyLevels(journey.levels);
          setTotalStars(rewards.totalStars);
          setStarsByGame(rewards.starsByGame ?? {});
          setSubscriptionActive(billing.subscription?.status === 'active');
        } else {
          setGames(result.games);
        }
      })
      .catch((requestError) => {
        if (active) {
          setError(requestError.message);
          setErrorCode(requestError.code ?? '');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [childId]);

  return (
    <div className="game-page game-page--catalog" style={{
      '--blue': settings.colors.primary,
      '--teal': settings.colors.teal,
      '--purple': settings.colors.purple,
      '--yellow': settings.colors.yellow,
      '--coral': settings.colors.coral,
      '--ink': settings.colors.ink ?? '#273DA8',
      '--muted': settings.colors.muted ?? '#7884B5'
    }}>
      <GameHeader backHref={childId ? `/dashboard?section=profile&childId=${encodeURIComponent(childId)}` : '/'} logoUrl={settings.logoUrl} />
      <main className="game-page__main">
        <header className="game-page__intro">
          <span className="dashboard-eyebrow">حرف · ألعاب تعليمية</span>
          <h1>{childId ? 'هيا نبدأ المغامرة!' : 'اختاروا لعبة وابدأوا معًا'}</h1>
          <p>{childId
            ? 'اكتشف المحطات، واجتز التحديات، واجمع النجوم في رحلتك التعليمية.'
            : 'أنشطة قصيرة للتدرب على أصوات الحروف والكلمات. النتائج تعليمية وليست تشخيصًا.'}</p>
        </header>
        {loading && <LoadingState compact message="بنجهز الألعاب لك…" />}
        {error && (
          <div className="game-error" role="alert">
            <p>{error}</p>
            {errorCode === 'LEARNING_CONSENT_REQUIRED' && childId && (
              <a className="button button--outline"
                href={`/dashboard?section=profile&childId=${encodeURIComponent(childId)}`}>
                إدارة موافقة حفظ أنشطة التعلّم
              </a>
            )}
          </div>
        )}
        {childId && !loading && !error && (
          <nav className="game-catalog__tabs" role="tablist" aria-label="اختيار الألعاب">
            <button type="button" role="tab" aria-selected={catalogView === 'recommended'}
              onClick={() => setCatalogView('recommended')}>الألعاب الموصى بها</button>
            <button type="button" role="tab" aria-selected={catalogView === 'all'}
              onClick={() => setCatalogView('all')}>كل الألعاب ({allGames.length})</button>
          </nav>
        )}
        {!loading && !error && childId && catalogView === 'recommended' && assignedPaths.length === 0 && (
          <section className="game-message-card" role="status">
            <h2>لم يتم تحديد المسار التعليمي لطفلك بعد.</h2>
            <p>أكملوا الاستبيان للحصول على ألعاب مناسبة، أو افتحوا «كل الألعاب» للعب أي لعبة منشورة ومتاحة.</p>
            <a className="button button--primary"
              href={`/dashboard?section=profile&childId=${encodeURIComponent(childId)}`}>
              الانتقال إلى ملف الطفل لإكمال الاستبيان
            </a>
          </section>
        )}
        {!loading && !error && childId && catalogView === 'recommended' && assignedPaths.length > 0 && games.length === 0 && (
          <p className="game-message-card" role="status">المسار التعليمي الحالي لا يحتوي على أنشطة متاحة حاليًا.</p>
        )}
        {!loading && !error && childId && catalogView === 'recommended' && assignedPaths.length > 0 && games.length > 0 && (
          <LearningAdventureMap
            games={games}
            levels={journeyLevels}
            assignedPaths={assignedPaths}
            totalStars={totalStars}
            starsByGame={starsByGame}
            gameHref={(id) => gameHref(id, childId)}
          />
        )}
        {!loading && !error && childId && catalogView === 'all' && allGames.length > 0 && (
          <div className="game-catalog" aria-label="كل الألعاب المنشورة">
            {allGames.map((game) => {
              const isRecommended = games.some(({ id }) => id === game.id);
              const needsSubscription = game.access !== 'trial' && !subscriptionActive;
              return (
                <article className={`game-card${game.access === 'trial' ? ' game-card--trial' : ''}`} key={game.id}>
                  <span className="game-card__animal" aria-hidden="true">
                    {game.companionAnimalImageUrl
                      ? <GameImage src={game.companionAnimalImageUrl} alt="" className="game-card__animal-image" />
                      : game.companionAnimal}
                  </span>
                  <span className="game-card__tag">
                    {game.access === 'trial' ? 'مجانية' : isRecommended ? 'موصى بها' : 'تحتاج اشتراكًا نشطًا'}
                  </span>
                  <h2>{game.title}</h2>
                  <p>{game.description}</p>
                  <span className="game-card__meta">{game.questionCount} أسئلة قصيرة · {game.companion}</span>
                  {needsSubscription
                    ? <a className="button button--primary game-catalog__action" href="/dashboard?section=billing">عرض الاشتراك</a>
                    : <a className="button button--primary game-catalog__action" href={gameHref(game.id, childId, 'all')}>
                      {game.access === 'trial' ? 'ابدأ مجانًا' : 'ابدأ اللعبة'}
                    </a>}
                  {game.access === 'trial'
                    ? <small>اللعب مجاني للزوار، ولا تُحفظ نتيجته في سجل الطفل.</small>
                    : <small>تتطلب اللعبة اشتراكًا نشطًا وموافقة حفظ أنشطة التعلّم للطفل.</small>}
                </article>
              );
            })}
          </div>
        )}
        {!loading && !error && childId && catalogView === 'all' && allGames.length === 0 && (
          <p className="game-message-card" role="status">لا توجد ألعاب منشورة متاحة حاليًا.</p>
        )}
        {!loading && !error && !childId && games.length > 0 && (
          <div className="game-catalog" aria-label="الألعاب المتاحة">
            {games.map((game) => (
              <article className={`game-card${game.access === 'trial' ? ' game-card--trial' : ''}`} key={game.id}>
                <span className="game-card__animal" aria-hidden="true">
                  {game.companionAnimalImageUrl
                    ? <GameImage src={game.companionAnimalImageUrl} alt="" className="game-card__animal-image" />
                    : game.companionAnimal}
                </span>
                <span className="game-card__tag">{game.access === 'trial' ? 'مجانية للزوار' : 'لولي الأمر'}</span>
                <h2>{game.title}</h2>
                <p>{game.description}</p>
                <span className="game-card__meta">{game.questionCount} أسئلة قصيرة · {game.companion}</span>
                {game.activityStatus === 'upcoming'
                  ? <button className="button button--primary" type="button" disabled>نشاط قادم في المسار</button>
                  : <a className="button button--primary" href={gameHref(game.id, childId)}>
                    {game.access === 'trial' ? 'جرّب اللعبة' : game.activityStatus === 'completed' ? 'إعادة النشاط' : 'ابدأ النشاط'}
                  </a>}
                {game.access !== 'trial' && (
                  <small>يتطلب حساب ولي أمر معتمدًا، وموافقة حفظ بيانات التعلّم لحفظ النتيجة.</small>
                )}
              </article>
            ))}
          </div>
        )}
        {!loading && !error && !childId && games.length === 0 && (
          <p className="game-message-card" role="status">لا توجد ألعاب متاحة حاليًا.</p>
        )}
      </main>
    </div>
  );
}

function GamePlay({ gameId }) {
  const [game, setGame] = useState(null);
  const [children, setChildren] = useState([]);
  const [selectedChildId, setSelectedChildId] = useState('');
  const [hasConsent, setHasConsent] = useState(false);
  const [activityAccess, setActivityAccess] = useState('checking');
  const [loading, setLoading] = useState(true);
  const [started, setStarted] = useState(false);
  const [questionIndex, setQuestionIndex] = useState(0);
  const [answerResults, setAnswerResults] = useState([]);
  const [feedback, setFeedback] = useState(null);
  const [feedbackAudioState, setFeedbackAudioState] = useState('');
  const [spatialCompanionState, setSpatialCompanionState] = useState('');
  const [audioPlayed, setAudioPlayed] = useState(false);
  const [audioFailed, setAudioFailed] = useState(false);
  const [matchedPairs, setMatchedPairs] = useState([]);
  const [selectedMatchLeft, setSelectedMatchLeft] = useState(null);
  const [selectedMatchRight, setSelectedMatchRight] = useState(null);
  const [matchingMessage, setMatchingMessage] = useState('');
  const [rightPairOrder, setRightPairOrder] = useState([]);
  const [submittingAnswer, setSubmittingAnswer] = useState(false);
  const [savingAttempt, setSavingAttempt] = useState(false);
  const [completion, setCompletion] = useState(null);
  const [nextActivity, setNextActivity] = useState(null);
  const [saved, setSaved] = useState(false);
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState('');
  const previewMode = useMemo(
    () => new URLSearchParams(window.location.search).get('preview') ?? '',
    []
  );
  const previewStepIndex = useMemo(() => {
    const stepIndex = Number(new URLSearchParams(window.location.search).get('step'));
    return Number.isInteger(stepIndex) && stepIndex >= 0 ? stepIndex : 0;
  }, []);
  const startedAt = useRef(0);
  const submissionId = useRef('');
  const completionRequestInFlight = useRef(false);
  const attemptAlreadySaved = useRef(false);
  const answerRequestInFlight = useRef(false);
  const nextQuestionRef = useRef(null);
  const requestedChildId = useMemo(
    () => new URLSearchParams(window.location.search).get('childId') ?? '',
    []
  );
  const accessMode = useMemo(
    () => new URLSearchParams(window.location.search).get('accessMode') === 'all' ? 'all' : 'path',
    []
  );
  const enteredFromHomepage = useMemo(
    () => new URLSearchParams(window.location.search).get('source') === 'home',
    []
  );
  const isAdminPreview = previewMode === 'admin';
  const isTrial = game?.access === 'trial' || isAdminPreview;

  useEffect(() => {
    if (!completion) return undefined;
    const frame = window.requestAnimationFrame(() => {
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      window.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [completion]);

  useEffect(() => {
    if (game?.template !== 'picture-matching' || !feedback || completion) return undefined;
    const feedbackAudioUrl = game.assets?.[feedback.correct ? 'correct' : 'encouragement']?.audioUrl;
    if (!muted && feedbackAudioUrl
      && !['ended', 'error', 'stopped'].includes(feedbackAudioState)) return undefined;
    const timer = window.setTimeout(() => {
      setFeedback(null);
      setFeedbackAudioState('');
      setSelectedMatchLeft(null);
      setSelectedMatchRight(null);
      setMatchingMessage('');
    }, !muted && feedbackAudioUrl && feedbackAudioState === 'ended'
      ? 250
      : feedback.correct ? 750 : 1100);
    return () => window.clearTimeout(timer);
  }, [game, feedback, feedbackAudioState, completion, muted]);

  useEffect(() => {
    let active = true;
    async function loadGame() {
      setLoading(true);
      setError('');
      try {
        const { game: loadedGame } = await apiRequest(
          isAdminPreview
            ? `/api/v1/admin/games/${encodeURIComponent(gameId)}/preview`
            : `/api/v1/games/${encodeURIComponent(gameId)}${accessMode === 'all' && requestedChildId
              ? `?childId=${encodeURIComponent(requestedChildId)}&accessMode=all`
              : ''}`,
          isAdminPreview ? { cache: 'no-store' } : undefined
        );
        if (!active) return;
        setGame(loadedGame);

        if (isAdminPreview) {
          const session = await apiRequest('/api/v1/auth/session');
          if (session.csrfToken) setCsrfToken(session.csrfToken);
          return;
        }

        if (loadedGame.access === 'trial') return;

        const session = await apiRequest('/api/v1/auth/session');
        if (session.csrfToken) setCsrfToken(session.csrfToken);
        const result = await apiRequest('/api/v1/children');
        if (!active) return;
        const activeChildren = result.children.filter((child) => child.status === 'active');
        setChildren(activeChildren);
        setSelectedChildId(activeChildren.some((child) => child.id === requestedChildId)
          ? requestedChildId
          : activeChildren[0]?.id ?? '');
      } catch (requestError) {
        if (active) setError(requestError.message);
      } finally {
        if (active) setLoading(false);
      }
    }

    loadGame();
    return () => {
      active = false;
    };
  }, [accessMode, gameId, isAdminPreview, requestedChildId]);

  useEffect(() => {
    if (!selectedChildId || game?.access !== 'parent') {
      setHasConsent(false);
      setActivityAccess(game?.access === 'trial' || isAdminPreview ? 'available' : 'checking');
      return undefined;
    }
    let active = true;
    setActivityAccess('checking');
    setHasConsent(false);
    setError('');
    Promise.all([
      apiRequest(`/api/v1/children/${selectedChildId}/consents`),
      apiRequest(`/api/v1/games/${encodeURIComponent(gameId)}?childId=${encodeURIComponent(selectedChildId)}&accessMode=${accessMode}`)
    ])
      .then(([{ consents }]) => {
        if (!active) return;
        setHasConsent(consents.some((consent) => consent.consentType === 'learning_data' && consent.granted));
        setActivityAccess('available');
      })
      .catch((requestError) => {
        if (!active) return;
        setActivityAccess(requestError.code === 'LEARNING_CONSENT_REQUIRED'
          ? 'consent-required'
          : requestError.status === 409 ? 'locked' : 'unavailable');
        if (requestError.code !== 'LEARNING_CONSENT_REQUIRED' && requestError.status !== 409) {
          setError(requestError.message);
        }
      });
    return () => {
      active = false;
    };
  }, [accessMode, game, gameId, isAdminPreview, selectedChildId]);

  const childPathId = selectedChildId || requestedChildId;
  const returnHref = isAdminPreview
    ? '/admin'
    : isTrial
      ? requestedChildId
        ? `/games?childId=${encodeURIComponent(requestedChildId)}&view=all`
        : enteredFromHomepage ? '/#trial-games' : '/games'
      : requestedChildId
        ? `/games?childId=${encodeURIComponent(childPathId)}${accessMode === 'all' ? '&view=all' : ''}`
        : '/dashboard';
  const returnLabel = isAdminPreview
    ? 'العودة إلى المكتبة'
    : isTrial
      ? requestedChildId
        ? 'كل ألعاب الطفل'
        : enteredFromHomepage ? 'العودة للألعاب المجانية' : 'كل الألعاب'
      : requestedChildId ? 'العودة لمسار الطفل' : 'لوحة الأسرة';
  const currentQuestion = game?.questions[questionIndex];
  const feedbackAudioUrl = feedback
    ? game?.assets?.[feedback.correct ? 'correct' : 'encouragement']?.audioUrl
    : null;
  const companionAssetEvent = feedback
    ? feedback.correct ? 'correct' : 'encouragement'
    : game?.template === 'spatial-relationships'
      && ['correct', 'encouragement'].includes(spatialCompanionState)
      ? spatialCompanionState
      : 'listening';
  const companionState = feedback
    ? feedback.correct ? 'correct' : 'encouragement'
    : submittingAnswer ? 'thinking'
      : game?.template === 'spatial-relationships' && spatialCompanionState
        ? spatialCompanionState
      : game?.template === 'audio-choice' && !audioPlayed ? 'listening'
        : started ? 'reading' : 'idle';

  const startGame = () => {
    stopGameAudio();
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    setError('');
    setAnswerResults([]);
    setFeedback(null);
    setFeedbackAudioState('');
    setSpatialCompanionState('listening');
    setAudioPlayed(false);
    setAudioFailed(false);
    setMatchedPairs([]);
    setSelectedMatchLeft(null);
    setSelectedMatchRight(null);
    setMatchingMessage('');
    setRightPairOrder(game?.template === 'picture-matching' ? shuffledIndexes(game.questions.length) : []);
    submissionId.current = crypto.randomUUID();
    completionRequestInFlight.current = false;
    attemptAlreadySaved.current = false;
    setQuestionIndex(0);
    setCompletion(null);
    setNextActivity(null);
    setSaved(false);
    startedAt.current = Date.now();
    setStarted(true);
  };

  const selectAnswer = async (answerIndex, targetQuestionIndex = questionIndex) => {
    if (submittingAnswer || answerRequestInFlight.current || feedback) return;
    if (answerIndex === -1) {
      setAnswerResults((current) => {
        const next = [...current];
        next[targetQuestionIndex] = false;
        return next;
      });
    }
    answerRequestInFlight.current = true;
    setSubmittingAnswer(true);
    setError('');
    try {
      const answerPath = isAdminPreview
        ? `/api/v1/admin/games/${encodeURIComponent(gameId)}/preview/answer`
        : `/api/v1/games/${encodeURIComponent(gameId)}/answer`;
      const { answer } = await apiRequest(answerPath, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          questionIndex: targetQuestionIndex,
          answerIndex,
          gameVersion: game.version,
          submissionId: submissionId.current,
          ...(!isTrial ? { childId: selectedChildId } : {}),
          ...(accessMode === 'all' && !isTrial ? { accessMode: 'all' } : {})
        })
      });
      setAnswerResults((current) => {
        const next = [...current];
        next[targetQuestionIndex] = answer.correct;
        return next;
      });
      setFeedback({ ...answer, answerIndex, skipped: answerIndex === -1, playbackId: crypto.randomUUID() });
      setFeedbackAudioState('');
      if (answer.correct && game.template === 'matching-pairs') {
        setMatchedPairs((current) => [...new Set([...current, answerIndex])]);
      }
      if (game.template === 'picture-matching') {
        if (answer.correct) {
          setMatchedPairs((current) => [...new Set([...current, targetQuestionIndex])]);
        }
      }
    } catch (requestError) {
      setError(requestError.message);
      if (game.template === 'picture-matching') setSelectedMatchLeft(null);
    } finally {
      answerRequestInFlight.current = false;
      setSubmittingAnswer(false);
    }
  };

  const completeGame = async () => {
    if (completionRequestInFlight.current || attemptAlreadySaved.current) return;
    const durationSeconds = Math.min(3600, Math.max(0, Math.round((Date.now() - startedAt.current) / 1000)));
    if (isTrial) {
      attemptAlreadySaved.current = true;
      const totalQuestions = game.template === 'spatial-relationships'
        ? game.spatial.steps.length
        : game.questions.length;
      const correctCount = game.template === 'spatial-relationships'
        ? totalQuestions
        : answerResults.filter(Boolean).length;
      setCompletion({
        correctCount,
        totalQuestions,
        scorePercent: Math.round((correctCount / totalQuestions) * 100),
        companion: game.companion,
        companionAnimal: game.companionAnimal,
        instructions: game.instructions,
        assets: game.assets
      });
      setNextActivity(null);
      return;
    }

    completionRequestInFlight.current = true;
    setSavingAttempt(true);
    setError('');
    try {
      const { attempt } = await apiRequest(`/api/v1/games/${encodeURIComponent(gameId)}/attempts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          childId: selectedChildId,
          submissionId: submissionId.current,
          gameVersion: game.version,
          ...(accessMode === 'all' ? { accessMode: 'all' } : {}),
          durationSeconds
        })
      });
      attemptAlreadySaved.current = true;
      setSaved(true);
      try {
        const { progress } = await apiRequest(`/api/v1/children/${encodeURIComponent(selectedChildId)}/learning-progress`);
        const activities = progress.paths.flatMap((path) => path.activities);
        setNextActivity(activities.find((activity) => (
          activity.status === 'available' && activity.gameId !== gameId
        )) ?? null);
      } catch (progressError) {
        setError(`تم حفظ المحاولة، لكن تعذر تحميل النشاط التالي: ${progressError.message}`);
      }
      setCompletion({
        correctCount: attempt.correctCount,
        totalQuestions: attempt.totalQuestions,
        scorePercent: Math.round((attempt.correctCount / attempt.totalQuestions) * 100),
        rewards: attempt.rewards,
        companion: game.companion,
        companionAnimal: game.companionAnimal,
        instructions: game.instructions,
        assets: game.assets
      });
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      completionRequestInFlight.current = false;
      setSavingAttempt(false);
    }
  };

  const nextQuestion = () => {
    stopGameAudio();
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    if (questionIndex + 1 === game.questions.length) {
      void completeGame();
      return;
    }
    setQuestionIndex((current) => current + 1);
    setMatchedPairs([]);
    setSelectedMatchLeft(null);
    setFeedback(null);
    setFeedbackAudioState('');
    setAudioPlayed(false);
    setAudioFailed(false);
  };

  useEffect(() => {
    nextQuestionRef.current = nextQuestion;
  }, [nextQuestion]);

  useEffect(() => {
    if (!feedback || !game || game.template === 'picture-matching') return undefined;
    if (!muted && feedbackAudioUrl
      && !['ended', 'error', 'stopped'].includes(feedbackAudioState)) return undefined;
    const timer = window.setTimeout(
      () => nextQuestionRef.current?.(),
      !muted && feedbackAudioUrl && feedbackAudioState === 'ended'
        ? 250
        : feedback.correct ? 1400 : 1800
    );
    return () => window.clearTimeout(timer);
  }, [feedback, feedbackAudioState, feedbackAudioUrl, game, questionIndex, muted]);

  const completePictureMatching = (leftIndex, rightIndex) => {
    if (submittingAnswer || answerRequestInFlight.current || feedback || matchedPairs.includes(leftIndex)) return;
    if (leftIndex === null) {
      setMatchingMessage('اختار صورة من المجموعة الأولى ثم ابحث عن مثيلتها.');
      return;
    }
    if (matchedPairs.includes(rightIndex)) return;
    setSelectedMatchRight(rightIndex);
    void selectAnswer(rightIndex, leftIndex);
  };

  useEffect(() => {
    if (game?.template !== 'picture-matching' || !started
      || matchedPairs.length !== game.questions.length || completion) return;
    void completeGame();
  }, [game, started, matchedPairs, completion]);

  return (
    <div className="game-page game-page--play">
      <GameHeader
        backHref={returnHref}
        showAuth={false}
        immersive
        onBack={(event) => {
          if (started && !completion && !window.confirm('لم تُحفظ نتيجة هذا النشاط بعد. هل تريد الخروج الآن؟')) {
            event.preventDefault();
            return;
          }
          stopGameAudio();
          if ('speechSynthesis' in window) window.speechSynthesis.cancel();
        }}
      />
      <main className="game-page__main game-page__main--play game-world">
        <div className="game-world__toolbar">
          <span>{selectedChildId ? `نلعب مع ${children.find((child) => child.id === selectedChildId)?.displayName ?? 'صديقنا'}` : 'مساحة لعب آمنة'}</span>
          <button type="button" className="button button--small button--outline"
            aria-pressed={muted} onClick={() => {
              const nextMuted = !muted;
              setMuted(nextMuted);
              if (nextMuted) {
                stopGameAudio();
                if ('speechSynthesis' in window) window.speechSynthesis.cancel();
              }
            }}>
            {muted ? 'تشغيل الصوت' : 'كتم الصوت'}
          </button>
        </div>
        {loading && <LoadingState message="بنجهز تحدي اليوم…" />}
        {!loading && error && !game && (
          <section className="game-message-card" role="alert">
            <h1>تعذر فتح اللعبة</h1>
            <p>{error === 'Sign in to continue.'
              ? 'تحتاج الألعاب المخصصة للأسر إلى تسجيل دخول ولي أمر معتمد.'
              : error}</p>
            <div className="game-message-card__actions">
              <a className="button button--outline" href="/">العودة للموقع وتسجيل الدخول</a>
              <a className="button button--primary" href="/games">الألعاب المتاحة للزوار</a>
            </div>
          </section>
        )}
        {game && (
          <>
            <header className="game-play__heading">
              <span className="dashboard-eyebrow">{isTrial ? 'لعبة مجانية للزوار' : 'نشاط لملف الطفل'}</span>
              <h1>{game.title}</h1>
              <p>{game.description}</p>
            </header>
            {!isTrial && !started && !completion && (
              <section className="game-child-select">
                {children.length === 0
                  ? <p>لا يوجد ملف طفل نشط للعب. أنشئ ملفًا أو أعد تفعيل ملف من لوحة الأسرة.</p>
                  : (
                    <label>اللعب لملف الطفل
                      <DropdownSelect value={selectedChildId} onChange={(event) => setSelectedChildId(event.target.value)}>
                        {children.map((child) => (
                          <option value={child.id} key={child.id}>{child.displayName}</option>
                        ))}
                      </DropdownSelect>
                    </label>
                  )}
                {children.length > 0 && !hasConsent && (
                  <p className="game-consent-note" role="status">
                    يلزم منح موافقة «حفظ أنشطة التعلّم» من ملف الطفل قبل حفظ نتيجة هذا النشاط.
                    <a href="/dashboard">إدارة الموافقات</a>
                  </p>
                )}
                {activityAccess === 'checking' && <p className="dashboard-loading" role="status">جارٍ التحقق من ترتيب النشاط…</p>}
                {activityAccess === 'locked' && (
                  <p className="game-consent-note" role="status">
                    هذا النشاط قادم في المسار. أكملوا النشاط المتاح أولًا، ويمكنكم تكرار الأنشطة السابقة.
                  </p>
                )}
                {activityAccess === 'unavailable' && error && (
                  <p className="game-consent-note" role="alert">{error}</p>
                )}
              </section>
            )}
            {completion ? (
              <GameCompletion
                result={completion}
                isTrial={isTrial}
                accessMode={accessMode}
                onCompanionState={setSpatialCompanionState}
                saved={saved}
                muted={muted}
                nextActivity={nextActivity}
                childId={selectedChildId}
                returnLabel={returnLabel}
                onReplay={startGame}
                onReturn={returnHref}
              />
            ) : (
              <div className={`game-stage${started ? ' game-stage--active' : ' game-stage--welcome'}`}>
                <GameCompanion
                  animal={game.companionAnimal}
                  animalImageUrl={game.companionAnimalImageUrl}
                  name={game.companion}
                  state={started ? companionState : 'welcome'}
                  imageUrl={started
                    ? game.assets?.[companionAssetEvent]?.imageUrl
                    : game.assets?.welcome?.imageUrl}
                  animationUrl={started ? game.assets?.[companionAssetEvent]?.animationUrl : undefined}
                />
                <div className="game-stage__content" key={started ? questionIndex : 'welcome'}>
                    <GameBackgroundAudio
                      audioUrl={game.assets?.background?.audioUrl}
                      active={started && !completion && !feedback && !submittingAnswer && !savingAttempt}
                      muted={muted}
                    />
                    {!started ? (
                    <GameInstructions
                      game={game}
                      disabled={!isTrial && (!selectedChildId || !hasConsent || activityAccess !== 'available')}
                      audioEnabled
                      muted={muted}
                      onStart={startGame}
                    />
                  ) : (
                      game.template === 'spatial-relationships' ? (
                      <SpatialGameActivity
                        game={game}
                        gameId={gameId}
                        childId={selectedChildId}
                        submissionId={submissionId.current}
                        muted={muted}
                        isTrial={isTrial}
                        isAdminPreview={isAdminPreview}
                        initialStepIndex={isAdminPreview ? previewStepIndex : 0}
                        accessMode={accessMode}
                        onCompanionState={setSpatialCompanionState}
                        onStepComplete={(stepIndex) => setAnswerResults((current) => {
                          const next = [...current];
                          next[stepIndex] = true;
                          return next;
                        })}
                        onComplete={() => void completeGame()}
                      />
                    ) : <section className="game-activity" aria-labelledby="game-question">
                    <GameProgress
                      current={game.template === 'picture-matching' ? matchedPairs.length : questionIndex + 1}
                      total={game.questions.length}
                      label={game.template === 'picture-matching' ? 'الأزواج المكتملة' : 'السؤال'}
                    />
                    {game.template === 'picture-matching' && (
                      <div className="game-activity__content game-picture-matching" aria-labelledby="game-question">
                        <div className="game-picture-matching__heading">
                          <h2 id="game-question">وصّل كل صورة بمثيلتها</h2>
                          <p>اختار صورة من المجموعة الأولى، ثم اضغط على الصورة المطابقة لها.</p>
                        </div>
                        <div className="game-picture-matching__groups">
                          <section className="game-picture-matching__group" aria-label="المجموعة الأولى">
                            <h3>المجموعة الأولى</h3>
                            <div className="game-picture-matching__cards">
                              {game.questions.map((question, pairIndex) => {
                                const matched = matchedPairs.includes(pairIndex);
                                const selected = selectedMatchLeft === pairIndex;
                                return (
                                  <button
                                    type="button"
                                    className={`game-picture-matching__card${selected ? ' is-selected' : ''}${matched ? ' is-matched' : ''}`}
                                    key={`left-${pairIndex}`}
                                    disabled={matched || submittingAnswer || savingAttempt || Boolean(feedback)}
                                    aria-pressed={selected}
                                    aria-label={`${matched ? 'تمت المطابقة: ' : selected ? 'الصورة المختارة: ' : 'اختر الصورة: '}${question.promptImageAlt || question.prompt}`}
                                    onClick={() => {
                                      setSelectedMatchLeft(pairIndex);
                                      setMatchingMessage('اختار الآن الصورة المطابقة من المجموعة الثانية.');
                                    }}
                                  >
                                    <GameImage src={question.promptImageUrl} alt={question.promptImageAlt || question.prompt}
                                      className="game-picture-matching__image" />
                                    <span>{question.prompt.replace(/^وصل صورة\s*/u, '')}</span>
                                    {matched && <small aria-hidden="true">تمت المطابقة ✓</small>}
                                  </button>
                                );
                              })}
                            </div>
                          </section>
                          <section className="game-picture-matching__group" aria-label="المجموعة الثانية">
                            <h3>المجموعة الثانية</h3>
                            <div className="game-picture-matching__cards">
                              {rightPairOrder.map((pairIndex) => {
                                const question = game.questions[pairIndex];
                                if (!question) return null;
                                const matched = matchedPairs.includes(pairIndex);
                                const selected = selectedMatchRight === pairIndex;
                                return (
                                  <button
                                    type="button"
                                    className={`game-picture-matching__card${selected ? ' is-selected' : ''}${matched ? ' is-matched' : ''}${feedback?.answerIndex === pairIndex && !feedback.correct ? ' is-incorrect' : ''}`}
                                    key={`right-${pairIndex}`}
                                    disabled={matched || submittingAnswer || savingAttempt || Boolean(feedback)}
                                    aria-pressed={selected}
                                    aria-label={`${matched ? 'تمت المطابقة: ' : selected ? 'الصورة المختارة: ' : 'اختر الصورة: '}${question.optionImageAltTexts?.[pairIndex] || question.options[pairIndex]}`}
                                    onClick={() => completePictureMatching(selectedMatchLeft, pairIndex)}
                                  >
                                    <GameImage src={question.optionImageUrls?.[pairIndex]}
                                      alt={question.optionImageAltTexts?.[pairIndex] || question.options[pairIndex]}
                                      className="game-picture-matching__image" />
                                    <span>{question.options[pairIndex]}</span>
                                    {matched && <small aria-hidden="true">تمت المطابقة ✓</small>}
                                  </button>
                                );
                              })}
                            </div>
                          </section>
                        </div>
                        {(matchingMessage || feedback) && (
                          <>
                            <p className={`game-picture-matching__feedback${feedback?.correct ? ' is-correct' : feedback ? ' is-incorrect' : ''}`}
                              role="status" aria-live="polite">
                              {feedback ? feedback.correct ? 'برافو! ممتاز!' : 'حاول مرة تانية!' : matchingMessage}
                            </p>
                            {feedbackAudioUrl && (
                              <GameAudio
                                text=""
                                label={feedback.correct ? 'الإجابة الصحيحة' : 'التشجيع'}
                                audioUrl={feedbackAudioUrl}
                                allowSpeech={false}
                                muted={muted}
                                autoPlayKey={feedback.playbackId}
                                onPlaybackStateChange={setFeedbackAudioState}
                              />
                            )}
                          </>
                        )}
                        {savingAttempt && <p className="dashboard-loading" role="status">جارٍ حفظ نتيجة اللعبة…</p>}
                      </div>
                    )}
                    {game.template !== 'picture-matching' && currentQuestion && (
                      <div className="game-activity__content">
                          <div className="game-question-row">
                            <h2 id="game-question">{currentQuestion.prompt}</h2>
                            {game.template === 'audio-choice' ? (
                              currentQuestion.promptAudioUrl
                                ? <GameAudio
                                  text=""
                                  label="صوت الحيوان"
                                  audioUrl={currentQuestion.promptAudioUrl}
                                  key={`animal-audio-${questionIndex}`}
                                  allowSpeech={false}
                                  prominent
                                  muted={muted}
                                  autoPlayKey={started ? questionIndex : undefined}
                                  onPlaybackStateChange={(state) => {
                                    setAudioPlayed(state === 'ended');
                                    setAudioFailed(state === 'error' || state === 'stopped');
                                  }}
                                />
                                : <p className="game-audio__error" role="alert">لم يُعيّن صوت موثّق لهذا السؤال بعد.</p>
                            ) : (
                              <GameAudio
                                text={currentQuestion.prompt}
                                label="السؤال"
                                audioUrl={currentQuestion.promptAudioUrl ?? game.assets?.listening?.audioUrl}
                                key={`question-audio-${questionIndex}`}
                                muted={muted}
                                autoPlayKey={started ? questionIndex : undefined}
                              />
                            )}
                          </div>
                          {game.template === 'matching-pairs' ? (
                            <div
                              className="game-matching-prompt"
                              aria-label="العنصر المطلوب مطابقته. يمكنك سحب الاختيار إلى هنا أو الضغط عليه."
                              onDragOver={(event) => event.preventDefault()}
                              onDrop={(event) => {
                                event.preventDefault();
                                const droppedIndex = Number(event.dataTransfer.getData('text/plain'));
                                if (Number.isInteger(droppedIndex) && droppedIndex >= 0
                                  && droppedIndex < currentQuestion.options.length) {
                                  void selectAnswer(droppedIndex);
                                }
                              }}
                            >
                              {currentQuestion.promptImageUrl
                                ? <GameImage className="game-question-image" src={currentQuestion.promptImageUrl}
                                  alt={currentQuestion.promptImageAlt ?? ''} />
                                : <span className="game-image-placeholder game-question-image" role="img" aria-label="الصورة غير متوفرة">▧</span>}
                              <strong>{currentQuestion.prompt.replace(/^(أين صورة|أين صورة الـ|أين|اختر صورة)\s*/u, '')}</strong>
                            </div>
                          ) : currentQuestion.promptImageUrl ? (
                            <GameImage className="game-question-image" src={currentQuestion.promptImageUrl}
                              alt={currentQuestion.promptImageAlt ?? ''} />
                          ) : null}
                          <GameAnswerOptions
                            options={currentQuestion.options}
                            optionImageUrls={currentQuestion.optionImageUrls}
                            optionImageAltTexts={currentQuestion.optionImageAltTexts}
                            matchingPairs={game.template === 'matching-pairs'}
                            audioChoice={game.template === 'audio-choice'}
                            selected={feedback?.answerIndex}
                            answerCorrect={feedback?.correct}
                            disabled={Boolean(feedback) || submittingAnswer || savingAttempt
                              || (game.template === 'audio-choice' && !audioPlayed && !muted)}
                            disabledOptions={game.template === 'matching-pairs' ? matchedPairs : []}
                            onSelect={selectAnswer}
                          />
                          {game.template === 'audio-choice' && (!currentQuestion.promptAudioUrl || audioFailed) && !feedback && (
                            <button type="button" className="button button--outline game-skip-button"
                              disabled={submittingAnswer || savingAttempt} onClick={() => void selectAnswer(-1)}>
                              تجاوز السؤال بأمان
                            </button>
                          )}
                          {game.template === 'audio-choice' && muted && !feedback && (
                          <p className="game-audio__error" role="status">الصوت مكتوم. يمكنك تفعيل الصوت أو اختيار الصورة للمتابعة.</p>
                          )}
                          {feedback && (
                            <>
                              <GameFeedback
                                correct={feedback.correct}
                                skipped={feedback.skipped}
                                correctFeedback={currentQuestion.correctFeedback}
                                incorrectFeedback={currentQuestion.incorrectFeedback}
                              />
                              {feedbackAudioUrl && (
                                <GameAudio
                                  text=""
                                  label={feedback.correct ? 'الإجابة الصحيحة' : 'التشجيع'}
                                  audioUrl={feedbackAudioUrl}
                                  allowSpeech={false}
                                  muted={muted}
                                  autoPlayKey={feedback.playbackId}
                                  onPlaybackStateChange={setFeedbackAudioState}
                                />
                              )}
                              <button
                                type="button"
                                className="button button--primary game-next-button"
                                disabled={savingAttempt || (!muted && feedbackAudioUrl
                                  && !['ended', 'error', 'stopped'].includes(feedbackAudioState))}
                                onClick={nextQuestion}
                              >
                                {savingAttempt ? 'جارٍ حفظ المحاولة…' : !muted && feedbackAudioUrl
                                  && !['ended', 'error', 'stopped'].includes(feedbackAudioState)
                                  ? 'جارٍ تشغيل صوت الإجابة…'
                                  : questionIndex + 1 === game.questions.length ? 'إنهاء اللعبة' : 'السؤال التالي'}
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </section>
                  )}
                </div>
              </div>
            )}
            {error && game && <p className="game-error" role="alert">{error}</p>}
            <p className="game-privacy-note">
              {isTrial
                ? 'اللعب المجاني للزوار لا يحفظ إجاباتك أو بياناتك الشخصية.'
                : 'لا تُحفظ إجابات كل سؤال؛ يُسجل فقط ملخص النتيجة عند موافقة ولي الأمر.'}
            </p>
          </>
        )}
      </main>
    </div>
  );
}

export default function GamesPage({ settings }) {
  const gameId = routeGameId();
  return gameId ? <GamePlay gameId={gameId} /> : <GameCatalog settings={settings} />;
}
