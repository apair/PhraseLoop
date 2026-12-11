import { useCallback, useEffect, useMemo, useRef, useState, type TouchEvent } from 'react';
import { db } from '../data/db';
import { SWIPE_COMMIT_PX, previewOffset, startsInEdge, swipeDirection, type SwipeDirection } from '../lib/swipe';
import { isSessionComplete } from '../lib/timer';
import { getOrCreateSession, openSessionTimer, pauseSessionTimer, rateCard, undoRating, type RatingUndo } from '../services/session';
import type { Correction, DailySession, Group, Rating } from '../types';
import { SessionClock } from './SessionClock';

const GROUP_LABEL: Record<Group, string> = { newest: 'Newest', difficult: 'Difficult', older: 'Older' };

const RATINGS: { rating: Rating; label: string; hint: string; key: string }[] = [
  { rating: 'again', label: 'Again', hint: 'tomorrow', key: '1' },
  { rating: 'hard', label: 'Hard', hint: 'in 2 days', key: '2' },
  { rating: 'easy', label: 'Easy', hint: 'later', key: '3' },
];

/** How long the last grade can be taken back. */
const UNDO_MS = 8000;

interface UndoOffer extends RatingUndo {
  label: string;
}

interface Gesture {
  x: number;
  y: number;
  dx: number;
  dy: number;
  mode: 'reveal' | 'grade';
  cardId: string;
  onHint: boolean;
}

function gestureBlocked(target: EventTarget | null): boolean {
  if (!(target instanceof Element) || target.closest('.swipe-hint')) return false;
  return !!target.closest('button, a, summary, input, textarea, select');
}

function ratingLabel(rating: Rating): string {
  return RATINGS.find((item) => item.rating === rating)?.label ?? rating;
}

export function Review({ onExit }: { onExit: () => void }) {
  const [session, setSession] = useState<DailySession>();
  const [cards, setCards] = useState<Map<string, Correction>>(new Map());
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [coarse, setCoarse] = useState(() => window.matchMedia('(pointer: coarse)').matches);
  const [dragX, setDragX] = useState(0);
  const [undoOffer, setUndoOffer] = useState<UndoOffer>();
  const swipe = useRef<Gesture | null>(null);
  const suppressClick = useRef(false);

  useEffect(() => {
    const mq = window.matchMedia('(pointer: coarse)');
    const apply = () => setCoarse(mq.matches);
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const created = await getOrCreateSession(db);
      if (cancelled) return;
      const s = created ? await openSessionTimer(db, created.date) : undefined;
      if (cancelled) {
        if (s && !isSessionComplete(s)) await pauseSessionTimer(db, s.date);
        return;
      }
      if (s) {
        const list = await db.corrections.bulkGet(s.cardIds);
        if (cancelled) return;
        setCards(new Map(list.filter((c): c is Correction => !!c).map((c) => [c.id, c])));
      }
      setSession(s);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!session || isSessionComplete(session)) return;
    const date = session.date;
    const onVisibility = () => {
      const next = document.visibilityState === 'hidden' ? pauseSessionTimer(db, date) : openSessionTimer(db, date);
      void next.then((updated) => {
        if (updated) setSession(updated);
      });
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      void pauseSessionTimer(db, date);
    };
  }, [session?.date, session && isSessionComplete(session)]);

  useEffect(() => {
    if (!undoOffer) return;
    const timer = window.setTimeout(() => setUndoOffer(undefined), UNDO_MS);
    return () => window.clearTimeout(timer);
  }, [undoOffer?.eventId]);

  const leave = async () => {
    if (session && !isSessionComplete(session)) await pauseSessionTimer(db, session.date);
    onExit();
  };

  const total = session?.cardIds.length ?? 0;
  const index = session?.currentIndex ?? 0;
  const currentId = session?.cardIds[index];
  const card = currentId ? cards.get(currentId) : undefined;

  const rate = useCallback(
    async (rating: Rating) => {
      if (!session || !currentId || busy) return;
      setBusy(true);
      setError(undefined);
      setDragX(0);
      try {
        const result = await rateCard(db, session.date, currentId, rating);
        setSession(result.session);
        setRevealed(false);
        if (result.undo) setUndoOffer({ ...result.undo, label: ratingLabel(rating) });
      } catch (err) {
        setError(`Could not save your rating: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setBusy(false);
      }
    },
    [session, currentId, busy],
  );

  const undo = useCallback(async () => {
    if (!undoOffer || busy) return;
    setBusy(true);
    setError(undefined);
    setDragX(0);
    try {
      const restored = await undoRating(db, undoOffer);
      // Finishing the last card stops the clock. Taking that grade back means
      // the review is open again, so the clock starts. A clock that is already
      // running is left alone: opening it again would drop the current interval.
      const next = restored.timerStartedAt || isSessionComplete(restored)
        ? restored
        : (await openSessionTimer(db, restored.date)) ?? restored;
      setSession(next);
      // The answer stays open: the grade was the mistake, not the reveal.
      setRevealed(restored.cardIds[restored.currentIndex] === undoOffer.correctionId);
      setUndoOffer(undefined);
    } catch (err) {
      setError(`Could not undo that rating: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  }, [undoOffer, busy]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if ((e.key === 'z' || e.key === 'Z') && undoOffer) {
        e.preventDefault();
        void undo();
        return;
      }
      if (!revealed && (e.key === ' ' || e.key === 'Enter') && target?.tagName !== 'BUTTON') {
        e.preventDefault();
        setRevealed(true);
      } else if (revealed) {
        const match = RATINGS.find((r) => r.key === e.key);
        if (match) {
          e.preventDefault();
          void rate(match.rating);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [revealed, rate, undo, undoOffer]);

  const groupCounts = useMemo(() => {
    const counts: Record<Group, number> = { newest: 0, difficult: 0, older: 0 };
    if (session) for (const id of session.cardIds) counts[session.groups[id]]++;
    return counts;
  }, [session]);

  const clearGesture = () => {
    swipe.current = null;
    setDragX(0);
  };

  const onTouchStart = (e: TouchEvent) => {
    if (!currentId || busy || e.touches.length !== 1 || gestureBlocked(e.target)) return;
    const t = e.touches[0];
    if (startsInEdge(t.clientX, window.innerWidth)) return;
    swipe.current = {
      x: t.clientX,
      y: t.clientY,
      dx: 0,
      dy: 0,
      mode: revealed ? 'grade' : 'reveal',
      cardId: currentId,
      onHint: e.target instanceof Element && !!e.target.closest('.swipe-hint'),
    };
  };

  const onTouchMove = (e: TouchEvent) => {
    const current = swipe.current;
    if (!current || e.touches.length !== 1) {
      if (e.touches.length > 1) clearGesture();
      return;
    }
    const t = e.touches[0];
    current.dx = t.clientX - current.x;
    current.dy = t.clientY - current.y;
    setDragX(previewOffset(current.dx, current.dy, current.mode === 'grade'));
  };

  const onTouchEnd = () => {
    const current = swipe.current;
    swipe.current = null;
    setDragX(0);
    if (current?.onHint && (Math.abs(current.dx) > 10 || Math.abs(current.dy) > 10)) suppressClick.current = true;
    if (!current || current.cardId !== currentId || busy) return;
    const direction: SwipeDirection | undefined = swipeDirection(current.dx, current.dy);
    if (current.mode === 'reveal') {
      if (direction === 'right') setRevealed(true);
      return;
    }
    if (direction === 'left') void rate('again');
    else if (direction === 'right') void rate('easy');
  };

  if (loading) return <p className="muted">Loading...</p>;
  if (!session) {
    return (
      <div className="card">
        <p>No cards available yet. Sync once while online.</p>
        <button onClick={() => void leave()}>Back</button>
      </div>
    );
  }

  const undoBar = undoOffer ? (
    <div className="undo-bar" role="status">
      <span>Rated {undoOffer.label}</span>
      <button type="button" onClick={() => void undo()} disabled={busy} aria-keyshortcuts="z">
        Undo <kbd>Z</kbd>
      </button>
    </div>
  ) : null;

  if (index >= total) {
    return (
      <div className="card stack center">
        {undoBar}
        <h2>Session complete</h2>
        <p>
          You reviewed {session.completedCardIds.length} cards today ({groupCounts.newest} newest,{' '}
          {groupCounts.difficult} difficult, {groupCounts.older} older).
        </p>
        <SessionClock session={session} />
        <button className="primary" onClick={() => void leave()}>Back to home</button>
      </div>
    );
  }

  if (!card) {
    return (
      <div className="card stack">
        {undoBar}
        <p className="error" role="alert">This card is missing from local storage.</p>
        <button onClick={() => void rate('again')}>Skip</button>
      </div>
    );
  }

  const stamp = dragX === 0
    ? undefined
    : dragX > 0
      ? (revealed ? 'Easy' : 'More info')
      : 'Again';
  const stampClass = dragX > 0 ? (revealed ? 'easy' : 'info') : 'again';

  return (
    <section className="stack">
      <div className="review-head">
        <button className="link" onClick={() => void leave()}>Exit</button>
        <span aria-live="polite">
          Card {index + 1} of {total}
        </span>
        <span className={`badge badge-${session.groups[card.id]}`}>{GROUP_LABEL[session.groups[card.id]]}</span>
      </div>
      <SessionClock session={session} />
      <progress value={session.completedCardIds.length} max={total} aria-label="Session progress" />
      {undoBar}

      <article
        className={`card flash${dragX !== 0 ? ' dragging' : ''}`}
        aria-label="Flashcard"
        style={dragX !== 0 ? { transform: `translateX(${dragX}px)` } : undefined}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={clearGesture}
      >
        {stamp && (
          <p
            className={`swipe-stamp ${stampClass}`}
            style={{ opacity: Math.min(1, Math.abs(dragX) / SWIPE_COMMIT_PX) }}
            aria-hidden="true"
          >
            {stamp}
          </p>
        )}
        <p className="label">How would you say this naturally?</p>
        <p className="original" lang="en">{card.original}</p>

        {!revealed ? (
          coarse ? (
            <button
              type="button"
              className="swipe-hint"
              onClick={() => {
                if (suppressClick.current) {
                  suppressClick.current = false;
                  return;
                }
                setRevealed(true);
              }}
            >
              Swipe right for more info
            </button>
          ) : (
            <button className="primary" onClick={() => setRevealed(true)} autoFocus>
              Show answer <kbd>Space</kbd>
            </button>
          )
        ) : (
          <div className="answer stack">
            <div>
              <p className="label">Native alternatives</p>
              <p className="alts">{card.alternatives || <span className="muted">(none listed)</span>}</p>
            </div>
            <details>
              <summary>Corrected sentence &amp; explanation</summary>
              <p className="label">Corrected</p>
              <p className="corrected">{card.corrected}</p>
              {card.explanation && (
                <>
                  <p className="label">Explanation</p>
                  <p className="explanation">{card.explanation}</p>
                </>
              )}
            </details>
          </div>
        )}
      </article>

      {revealed && (
        <div className="ratings" role="group" aria-label="Rate your recall">
          {RATINGS.map((r) => (
            <button key={r.rating} className={`rate rate-${r.rating}`} disabled={busy} onClick={() => void rate(r.rating)}>
              <strong>{r.label}</strong>
              <small>{r.hint}</small>
              <kbd>{r.key}</kbd>
            </button>
          ))}
        </div>
      )}
      {revealed && (
        <p className="muted small center">
          {coarse
            ? 'Swipe left for Again, right for Easy. A natural alternative of your own that is correct counts as Easy.'
            : 'A natural alternative of your own that is correct counts as Easy.'}
        </p>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
