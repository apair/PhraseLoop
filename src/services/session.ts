import type { Db } from '../data/db';
import { getInstallationId } from '../data/settings';
import { toLocalDate } from '../lib/dates';
import { applyRating, emptyState } from '../lib/scheduling';
import { buildDailySession, firstUnansweredIndex } from '../lib/selection';
import { discardOpenInterval, isSessionComplete, pauseTimer, resumeTimer } from '../lib/timer';
import type { DailySession, Rating, ReviewEvent, ReviewState } from '../types';

/** Enough to reverse the most recent rating. Held in memory, not in the database. */
export interface RatingUndo {
  sessionDate: string;
  correctionId: string;
  eventId: string;
  /** Null when this rating created the card's review state. */
  previousState: ReviewState | null;
}

let sessionWrites: Promise<unknown> = Promise.resolve();

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = sessionWrites.then(task, task);
  sessionWrites = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/**
 * Return today's frozen session, creating it on first call of the local day.
 * Returns undefined (and persists nothing) when there are no cards yet, so a
 * later sync can still produce a session for the day.
 */
export async function getOrCreateSession(
  db: Db,
  now: Date = new Date(),
): Promise<DailySession | undefined> {
  const today = toLocalDate(now);
  const installationId = await getInstallationId(db);
  return enqueue(() => db.transaction('rw', db.sessions, db.corrections, db.reviewStates, async () => {
    const existing = await db.sessions.get(today);
    if (existing) return existing;
    const [corrections, stateList] = await Promise.all([
      db.corrections.toArray(),
      db.reviewStates.toArray(),
    ]);
    const states = new Map(stateList.map((s) => [s.correctionId, s]));
    const session = buildDailySession({ corrections, states, today, installationId, now });
    if (session.cardIds.length === 0) return undefined;
    await db.sessions.put(session);
    return session;
  }));
}

export async function peekSession(db: Db, now: Date = new Date()): Promise<DailySession | undefined> {
  return db.sessions.get(toLocalDate(now));
}

/** Drop today's frozen list so the next start rebuilds it. Used when the sheet URL changes. */
export async function forgetTodaySession(db: Db, now: Date = new Date()): Promise<void> {
  await enqueue(() => db.sessions.delete(toLocalDate(now)));
}

/** Forget an interval left open by a closed page, then start the clock if the day is unfinished. */
export function openSessionTimer(db: Db, date: string, now: Date = new Date()): Promise<DailySession | undefined> {
  return enqueue(() =>
    db.transaction('rw', db.sessions, async () => {
      const session = await db.sessions.get(date);
      if (!session) return undefined;
      const next = resumeTimer(discardOpenInterval(session), now);
      await db.sessions.put(next);
      return next;
    }),
  );
}

/** Stop the clock and keep the time already spent. Safe to call when the clock is already stopped. */
export function pauseSessionTimer(db: Db, date: string, now: Date = new Date()): Promise<DailySession | undefined> {
  return enqueue(() =>
    db.transaction('rw', db.sessions, async () => {
      const session = await db.sessions.get(date);
      if (!session) return undefined;
      const next = pauseTimer(session, now);
      if (next !== session) await db.sessions.put(next);
      return next;
    }),
  );
}

/** Persist a rating: state, event and session progress in one transaction. */
export async function rateCard(
  db: Db,
  sessionDate: string,
  correctionId: string,
  rating: Rating,
  now: Date = new Date(),
): Promise<{ session: DailySession; state: ReviewState; undo?: RatingUndo }> {
  return enqueue(() => db.transaction('rw', db.sessions, db.reviewStates, db.reviewEvents, async () => {
    const session = await db.sessions.get(sessionDate);
    if (!session) throw new Error(`No session for ${sessionDate}`);
    if (!session.cardIds.includes(correctionId)) {
      throw new Error('Card is not part of this session');
    }
    const existing = await db.reviewStates.get(correctionId);
    const previous = existing ?? emptyState(correctionId);
    if (session.completedCardIds.includes(correctionId)) {
      return { session, state: previous };
    }

    const { state, dueDate } = applyRating(previous, rating, toLocalDate(now), now.toISOString());
    const event: ReviewEvent = {
      id: crypto.randomUUID(),
      correctionId,
      ratedAt: now.toISOString(),
      rating,
      scheduledDueDate: dueDate,
    };
    const next: DailySession = {
      ...session,
      completedCardIds: [...session.completedCardIds, correctionId],
    };
    next.currentIndex = firstUnansweredIndex(next);
    const timed = isSessionComplete(next) ? pauseTimer(next, now) : next;
    await db.reviewStates.put(state);
    await db.reviewEvents.add(event);
    await db.sessions.put(timed);
    const undo: RatingUndo = {
      sessionDate,
      correctionId,
      eventId: event.id,
      previousState: existing ? { ...existing } : null,
    };
    return { session: timed, state, undo };
  }));
}

/**
 * Reverse the latest rating. A token that is no longer the latest rating
 * leaves the session unchanged, so a late undo cannot rewind an earlier card.
 */
export async function undoRating(db: Db, undo: RatingUndo): Promise<DailySession> {
  return enqueue(() => db.transaction('rw', db.sessions, db.reviewStates, db.reviewEvents, async () => {
    const session = await db.sessions.get(undo.sessionDate);
    if (!session) throw new Error(`No session for ${undo.sessionDate}`);
    const event = await db.reviewEvents.get(undo.eventId);
    const latest = session.completedCardIds[session.completedCardIds.length - 1];
    const previous = undo.previousState;
    const previousMatches = !previous || previous.correctionId === undo.correctionId;
    if (!event || event.correctionId !== undo.correctionId || latest !== undo.correctionId || !previousMatches) {
      return session;
    }

    const completedCardIds = session.completedCardIds.slice(0, -1);
    const next: DailySession = {
      ...session,
      completedCardIds,
      currentIndex: firstUnansweredIndex({ cardIds: session.cardIds, completedCardIds }),
    };
    if (previous) await db.reviewStates.put(previous);
    else await db.reviewStates.delete(undo.correctionId);
    await db.reviewEvents.delete(undo.eventId);
    await db.sessions.put(next);
    return next;
  }));
}
