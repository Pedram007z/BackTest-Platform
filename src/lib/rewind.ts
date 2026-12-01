import { keyToMs } from './calendar';
import { replayBars } from './market';
import { followIdeal, processBar, type FillEvent } from './trading';
import type { ReplayCheckpoint, Session, Trade } from './types';

/**
 * Rewinding a replay session. After every order action (place, change, close, cancel, delete) the
 * session keeps a checkpoint: the cursor and its live trades. A rewind goes back to the last
 * checkpoint before its target, drops the orders placed from the target on, and replays the bars
 * from the checkpoint to the target with the same rules as the forward replay.
 */

/** A trade that bars can still change: an open or pending order, or a closed one whose ideal-R follow-up runs. */
export const isLive = (t: Trade) => t.status === 'open' || t.status === 'pending' || (t.status === 'closed' && !t.idealDone);

/** One trade through the bars between two replay positions: fills, stops and targets, then the ideal-R follow-up. */
export function simulateTrade(t: Trade, from: number, to: number, events: FillEvent[]): Trade {
  if (!isLive(t)) return t;
  let trade = t;
  for (const bar of replayBars(t.symbol, from, to)) {
    if (trade.status === 'open' || trade.status === 'pending') {
      if (trade.status === 'pending' && bar.time < trade.placedTime) continue;
      trade = processBar(trade, bar, events);
    } else if (trade.status === 'closed' && !trade.idealDone) {
      trade = followIdeal(trade, bar);
    } else break;
  }
  return trade;
}

/** Checkpoints kept per session (the oldest go first; a rewind before the oldest keeps the older trades as they are). */
export const MAX_CHECKPOINTS = 300;

/**
 * The session's checkpoints after an order action at its cursor, with `trades` (all trades, or the
 * session's) as they are now. The live trades are kept without their journals (a rewind keeps a
 * trade's journal from the current trade). One checkpoint per cursor: a later action there replaces it.
 */
export function withCheckpoint(session: Session, trades: Trade[]): ReplayCheckpoint[] {
  const live = trades.filter((t) => t.sessionId === session.id && isLive(t)).map(({ journal: _journal, ...t }) => t as Trade);
  const kept = (session.checkpoints ?? []).filter((c) => c.cursor < session.cursor);
  return [...kept, { cursor: session.cursor, live }].slice(-MAX_CHECKPOINTS);
}

/**
 * Sessions saved by the site's earlier version have no checkpoints: each order change was kept in
 * `session.rewindActions` instead, as `{ tradeId, time, before }`: the trade it changed, the replay
 * position (market time, ms) and the whole trade just before the change (null: the change created
 * it). That version kept the last 300 changes. The position is read from `time` (or `cursor` / `at`).
 */
interface OldAction {
  tradeId: string;
  time: number;
  before: Trade | null;
  /** The entry as it is saved (kept unchanged when the history is trimmed). */
  raw: unknown;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const STATUSES = new Set(['pending', 'open', 'closed', 'cancelled']);
const tradeLike = (v: Record<string, unknown>) =>
  typeof v.status === 'string' &&
  STATUSES.has(v.status) &&
  ['entry', 'sl', 'tp', 'lots', 'placedTime', 'openTime'].every((k) => typeof v[k] === 'number' && Number.isFinite(v[k] as number)) &&
  Array.isArray(v.partials);

/** Whether a session carries the earlier version's order history (`rewindActions`). */
export function hasLegacyHistory(session: Session): boolean {
  const h = session.rewindActions;
  if (Array.isArray(h)) return h.length > 0;
  return !!h && typeof h === 'object' && Object.keys(h).length > 0;
}

/** The old history in the order it was kept, or null when any entry can't be read (then nothing is guessed from it). */
function readOldHistory(session: Session): OldAction[] | null {
  const h = session.rewindActions;
  if (!Array.isArray(h)) return null;
  const out: OldAction[] = [];
  for (const raw of h) {
    if (!isObj(raw) || typeof raw.tradeId !== 'string' || !raw.tradeId) return null;
    const time = [raw.time, raw.cursor, raw.at].find((v) => typeof v === 'number' && Number.isFinite(v)) as number | undefined;
    if (time === undefined || !('before' in raw)) return null;
    const before = raw.before;
    if (before !== null && (!isObj(before) || !tradeLike(before) || (before.id !== undefined && before.id !== raw.tradeId))) return null;
    out.push({ tradeId: raw.tradeId, time, before: before as Trade | null, raw });
  }
  return out;
}

/**
 * The session's live trades just before this version's first order action in a session that has the
 * old history (and so no checkpoints yet): with it, a rewind to before that action still finds the
 * trades as the old version left them, though this version changed them since. Returned to be kept
 * on the session as `legacyBase`; undefined when there is nothing to keep.
 */
export function legacyBaseFor(session: Session, tradesBefore: Trade[]): ReplayCheckpoint | undefined {
  if (!hasLegacyHistory(session) || session.legacyBase || session.checkpoints?.length) return undefined;
  const live = tradesBefore.filter((t) => t.sessionId === session.id && isLive(t)).map(({ journal: _journal, ...t }) => t as Trade);
  return { cursor: session.cursor, live };
}

/** Nothing in the trade happened after `to`: placed, filled, partly closed and closed by then. */
const settledBy = (t: Trade, to: number) =>
  t.placedTime <= to &&
  (t.status === 'pending' || t.status === 'cancelled' || t.openTime <= to) &&
  t.partials.every((p) => p.time <= to) &&
  (t.status !== 'closed' || (t.closeTime !== undefined && t.closeTime <= to));

/** Finished by `to`: nothing can change it after. */
const closedBy = (t: Trade, to: number) => t.status === 'closed' && t.closeTime !== undefined && t.closeTime <= to;

/**
 * The session's trades at `to` rebuilt from the old history, for a rewind with no checkpoint at or
 * before `to`. Each trade starts from its state now (or, when this version changed it since, from
 * `legacyBase`); the old changes kept after `to` are undone from the last to the first, each one
 * putting its `before` in place of the trade (null: the trade did not exist yet, and goes). Null when
 * the history can't tell a trade's state at `to`: it can't be read, it was trimmed before the trade's
 * changes after `to` (the oldest kept entry is after `to` and the trade's creation is not kept), this
 * version changed the trade and no `legacyBase` was kept, or the result still shows something that
 * happened after `to` (a fill, a partial close or a close that the history did not record).
 */
function fromOldHistory(session: Session, mine: Trade[], to: number): { trades: Trade[]; history: unknown } | null {
  const placed = mine.filter((t) => t.placedTime <= to);
  const need = placed.filter((t) => !closedBy(t, to));
  const acts = readOldHistory(session);
  if (!need.length) return { trades: placed, history: acts ? acts.filter((a) => a.time <= to).map((a) => a.raw) : session.rewindActions };
  if (!acts) return null;
  const oldest = Math.min(...acts.map((a) => a.time));
  const base = session.legacyBase ? new Map(session.legacyBase.live.map((t) => [t.id, t])) : null;
  const changedSince = !base && !!session.checkpoints?.length;
  const trades: Trade[] = [];
  for (const t of placed) {
    if (closedBy(t, to)) {
      trades.push(t);
      continue;
    }
    const created = acts.some((a) => a.tradeId === t.id && a.before === null);
    if (to < oldest && !created) return null;
    // stable by time: changes at the same position stay in the order they were made
    const later = acts.filter((a) => a.tradeId === t.id && a.time > to).sort((a, b) => a.time - b.time);
    let state: Trade | null;
    if (later.length) {
      state = t;
      for (let i = later.length - 1; i >= 0; i--) state = later[i].before;
    } else if (base) {
      state = base.get(t.id) ?? t;
    } else if (changedSince) {
      return null;
    } else {
      state = t;
    }
    if (state === null) continue;
    const rebuilt = { ...state, id: t.id, sessionId: t.sessionId, journal: t.journal } as Trade;
    if (!rebuilt.journal) delete rebuilt.journal;
    if (!settledBy(rebuilt, to)) return null;
    trades.push(rebuilt);
  }
  return { trades, history: acts.filter((a) => a.time <= to).map((a) => a.raw) };
}

/**
 * Why a session can't go back to `target`, or null when it can:
 * - 'prop': a prop challenge never goes back;
 * - 'legacy': a session saved by the site's earlier version (see `fromOldHistory`), where no checkpoint
 *   is at or before the new cursor and the old history is not enough to tell its orders' state there.
 *   Nothing is guessed: the rewind is refused.
 */
export function rewindBlocked(session: Session, all: Trade[], target: number): 'prop' | 'legacy' | null {
  if (session.propId) return 'prop';
  if (!hasLegacyHistory(session)) return null;
  const to = Math.max(keyToMs(session.startDate), Math.min(target, session.cursor));
  if (to >= session.cursor) return null;
  if ((session.checkpoints ?? []).some((c) => c.cursor <= to)) return null;
  return fromOldHistory(session, all.filter((t) => t.sessionId === session.id), to) ? null : 'legacy';
}

export interface RewindPlan {
  /** The new cursor: the target, kept between the session's start and the current cursor. */
  to: number;
  /** Orders placed after `to`: a rewind removes them (with their journals). */
  removed: Trade[];
  /** Orders that go back to how they were at `to` (open or pending again, an earlier stop or target…). */
  changed: Trade[];
  /** The session's trades after the rewind. */
  trades: Trade[];
  /** The session's checkpoints that stay (those up to `to`). */
  checkpoints: ReplayCheckpoint[];
  /** Where the bars are replayed from (the checkpoint used), or null when nothing is replayed. */
  from: number | null;
  /** Rebuilt from the old history: its entries that stay (those up to `to`); `legacyBase` is dropped. */
  oldHistory?: { rewindActions: unknown };
}

/**
 * What a rewind of a session to `target` does: the session goes back to how it was at the new
 * cursor. Orders placed after it never happened and go. The others go back to the last checkpoint
 * at or before it (see `withCheckpoint`), and the bars from there to the new cursor are replayed
 * with the same rules as the forward replay: fills, stops, targets and the trader's changes after
 * it are undone, and everything done up to it (at the new cursor itself too) stays.
 * With no checkpoint there, a session saved by the earlier version is rebuilt from its old history
 * (see `fromOldHistory`; null when it is not enough, as `rewindBlocked` says). Other trades from
 * before checkpoints existed (and before the oldest kept one) stay as they are.
 * Null when the target is not before the cursor. The session's start is the limit.
 */
export function planRewind(session: Session, all: Trade[], target: number): RewindPlan | null {
  const to = Math.max(keyToMs(session.startDate), Math.min(target, session.cursor));
  if (to >= session.cursor) return null;
  const checkpoints = (session.checkpoints ?? []).filter((c) => c.cursor <= to);
  const base = checkpoints[checkpoints.length - 1];
  const mine = all.filter((t) => t.sessionId === session.id);
  const removed = mine.filter((t) => t.placedTime > to);
  const now = new Map(mine.map((t) => [t.id, t]));
  const changedFrom = (trades: Trade[]) =>
    trades.filter((t) => {
      const n = now.get(t.id);
      return !!n && (n.status !== t.status || n.sl !== t.sl || n.tp !== t.tp || n.entry !== t.entry || n.lots !== t.lots || n.partials.length !== t.partials.length);
    });

  if (!base && hasLegacyHistory(session)) {
    const old = fromOldHistory(session, mine, to);
    if (!old) return null;
    const kept = new Set(old.trades.map((t) => t.id));
    return {
      to,
      removed: mine.filter((t) => !kept.has(t.id)),
      changed: changedFrom(old.trades),
      trades: old.trades,
      checkpoints,
      from: null,
      oldHistory: { rewindActions: old.history },
    };
  }

  const live = new Map((base?.live ?? []).map((t) => [t.id, t]));
  let trades = mine
    .filter((t) => t.placedTime <= to)
    .map((t) => {
      const was = live.get(t.id);
      return was ? ({ ...was, journal: t.journal } as Trade) : t;
    });
  if (base) trades = trades.map((t) => (live.has(t.id) ? simulateTrade(t, base.cursor, to, []) : t));
  return { to, removed, changed: changedFrom(trades), trades, checkpoints, from: base ? base.cursor : null };
}
