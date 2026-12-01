import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { msToKey } from '../../src/lib/calendar';
import { BAR_MS, dayIndexOf, marketSource, setRemoteDay, setRemoteMinutes } from '../../src/lib/market';
import { legacyBaseFor, planRewind, rewindBlocked, simulateTrade, withCheckpoint, type RewindPlan } from '../../src/lib/rewind';
import { closeLots } from '../../src/lib/trading';
import type { Session, Trade } from '../../src/lib/types';

// one made-up EURUSD day: flat at 1.1000 until 10:00 UTC, then up 1 pip per 5-minute bar
const DAY = Date.parse('2024-01-15T00:00:00Z');
const T0 = Date.parse('2024-01-15T10:00:00Z');
const at = (bars: number) => T0 + bars * BAR_MS;
const level = (i: number) => 1.1 + Math.max(0, i - 120) * 0.0001;

before(() => {
  marketSource.mode = 'remote';
  marketSource.remote.add('EURUSD');
  const idx = dayIndexOf(DAY);
  const bars = new Float64Array(288 * 4);
  for (let i = 0; i < 288; i++) {
    const o = level(i);
    const c = level(i + 1);
    bars.set([o, Math.max(o, c) + 0.00002, Math.min(o, c) - 0.00002, c], i * 4);
  }
  setRemoteDay('EURUSD', idx, bars);
  setRemoteMinutes('EURUSD', idx, null);
});

/**
 * The store's order actions in miniature: every action records a checkpoint (withCheckpoint),
 * advance replays the bars, rewind applies planRewind (unless rewindBlocked refuses it, as the store does).
 * `legacy`: a session of the site's earlier version, which recorded no checkpoints but kept each order
 * change in `rewindActions` ({ tradeId, time, before }, the last 300), until `update()` (this version)
 * takes over and, as the store does, keeps `legacyBase` at its first action.
 */
function replay(opts: { legacy?: boolean; session?: Partial<Session> } = {}) {
  let legacy = !!opts.legacy;
  let session: Session = {
    id: 's1',
    name: 'rewind',
    balance: 10_000,
    symbols: ['EURUSD'],
    startDate: msToKey(DAY),
    endDate: msToKey(DAY),
    cursor: T0,
    timeframe: '5m',
    activeSymbol: 'EURUSD',
    createdAt: 0,
    ...opts.session,
  };
  let trades: Trade[] = [];
  let n = 0;
  const act = (next: Trade[]) => {
    const was = trades;
    trades = next;
    if (legacy) {
      // each changed trade, whole, as it was before the change (null: the change created it)
      const prev = new Map(was.map((t) => [t.id, t]));
      const entries = next.filter((t) => prev.get(t.id) !== t).map((t) => ({ tradeId: t.id, time: session.cursor, before: prev.get(t.id) ?? null }));
      session = { ...session, rewindActions: [...((session.rewindActions as unknown[]) ?? []), ...entries].slice(-300) };
    } else {
      const legacyBase = legacyBaseFor(session, was);
      if (legacyBase) session = { ...session, legacyBase };
      session = { ...session, checkpoints: withCheckpoint(session, trades) };
    }
  };
  const r = {
    get session() {
      return session;
    },
    /** the site is updated: actions from now on record checkpoints */
    update() {
      legacy = false;
    },
    /** saved and opened again (as the browser's storage and the server keep it: JSON) */
    reload() {
      ({ session, trades } = JSON.parse(JSON.stringify({ session, trades })));
    },
    trade: (id: string) => trades.find((t) => t.id === id),
    /** a buy at the cursor's price (1.1000 around 10:00): stop 20 pips below, target 10 pips above */
    buy(p: Partial<Trade> = {}) {
      const t: Trade = {
        id: `t${++n}`,
        sessionId: 's1',
        symbol: 'EURUSD',
        side: 'buy',
        orderType: 'market',
        status: 'open',
        entry: 1.1,
        sl: 1.098,
        tp: 1.101,
        lots: 1,
        initialLots: 1,
        pointValue: 100_000,
        risk: 200,
        riskPct: 1,
        placedTime: session.cursor,
        openTime: session.cursor,
        partials: [],
        executedAt: 0,
        ...p,
      };
      act([...trades, t]);
      return t.id;
    },
    modify: (id: string, patch: Partial<Trade>) => act(trades.map((t) => (t.id === id ? { ...t, ...patch } : t))),
    close: (id: string) => act(trades.map((t) => (t.id === id ? closeLots(t, t.lots, 1.1003, session.cursor, 'manual') : t))),
    advance(to: number) {
      trades = trades.map((t) => simulateTrade(t, session.cursor, to, []));
      session = { ...session, cursor: to };
    },
    rewind(target: number) {
      if (rewindBlocked(session, trades, target)) return null;
      const plan = planRewind(session, trades, target);
      if (plan) {
        trades = plan.trades;
        session = applied(session, plan);
      }
      return plan;
    },
  };
  return r;
}

test('rewinding past a target reopens the position as it was, and replaying settles it again', () => {
  const r = replay();
  const id = r.buy();
  r.advance(at(20));
  assert.equal(r.trade(id)?.closeReason, 'tp');
  const closedAt = r.trade(id)?.closeTime;

  const plan = r.rewind(at(5));
  assert.ok(plan);
  assert.equal(r.session.cursor, at(5));
  assert.equal(r.trade(id)?.status, 'open');
  assert.equal(r.trade(id)?.partials.length, 0);
  assert.deepEqual(plan.changed.map((t) => t.id), [id]);
  assert.equal(plan.removed.length, 0);

  r.advance(at(20));
  assert.equal(r.trade(id)?.closeReason, 'tp');
  assert.equal(r.trade(id)?.closeTime, closedAt);
});

test('orders placed after the rewind point are removed; those up to it stay', () => {
  const r = replay();
  const first = r.buy();
  r.advance(at(3));
  const second = r.buy({ side: 'sell', orderType: 'limit', status: 'pending', entry: 1.105, sl: 1.107, tp: 1.1 });
  r.advance(at(6));
  const plan = r.rewind(at(2));
  assert.ok(plan);
  assert.deepEqual(plan.removed.map((t) => t.id), [second]);
  assert.equal(r.trade(second), undefined);
  assert.equal(r.trade(first)?.status, 'open');
  // back to a moment: what was done at that moment stays, what came after goes
  const third = r.buy();
  r.advance(at(4));
  r.rewind(at(2));
  assert.equal(r.trade(third)?.status, 'open');
  r.advance(at(3));
  r.rewind(at(2) - BAR_MS);
  assert.equal(r.trade(third), undefined);
});

test('a change made after the rewind point goes back; one made before it stays', () => {
  const r = replay();
  const id = r.buy();
  r.advance(at(2));
  r.modify(id, { sl: 1.099 });
  r.advance(at(4));
  r.modify(id, { tp: 1.1005 });
  r.advance(at(6));
  r.rewind(at(3));
  assert.equal(r.trade(id)?.sl, 1.099);
  assert.equal(r.trade(id)?.tp, 1.101);
});

test('a manual close after the rewind point is undone', () => {
  const r = replay();
  const id = r.buy();
  r.advance(at(4));
  r.close(id);
  assert.equal(r.trade(id)?.status, 'closed');
  r.rewind(at(2));
  assert.equal(r.trade(id)?.status, 'open');
  assert.equal(r.trade(id)?.closeReason, undefined);
});

test('a rewind stops at the session start and never goes forward', () => {
  const r = replay();
  const id = r.buy();
  r.advance(at(4));
  assert.equal(r.rewind(at(9)), null);
  assert.equal(r.rewind(at(4)), null);
  const plan = r.rewind(DAY - 7 * 86_400_000);
  assert.ok(plan);
  assert.equal(plan.to, DAY);
  assert.equal(r.session.cursor, DAY);
  assert.equal(r.trade(id), undefined);
  assert.equal(r.rewind(DAY - 1), null);
});

test('a journal written after the rewind point stays with a trade that stays', () => {
  const r = replay();
  const id = r.buy();
  r.advance(at(4));
  r.modify(id, { journal: { notes: 'later note' } as never });
  r.advance(at(20));
  r.rewind(at(2));
  assert.equal((r.trade(id)?.journal as { notes?: string } | undefined)?.notes, 'later note');
  // checkpoints keep no journals
  assert.ok(r.session.checkpoints?.every((c) => c.live.every((t) => t.journal === undefined)));
});

/** The session after a rewind, as the store saves it. */
function applied(session: Session, plan: RewindPlan): Session {
  const next: Session = { ...session, cursor: plan.to, checkpoints: plan.checkpoints };
  if (plan.oldHistory) {
    next.rewindActions = plan.oldHistory.rewindActions;
    delete next.legacyBase;
  }
  return next;
}

// ---------- sessions saved by the site's earlier version: no checkpoints, the changes in rewindActions ----------

const CREATED = 1705305600000; // 2024-01-15 08:00 UTC: the trade is placed
const BETWEEN = 1705305720000; // 08:02
const MOVED = 1705305900000; // 08:05: its stop goes from 1.0900 to 1.0950

/** The sample: a buy placed at CREATED with its stop at 1.09, moved to 1.095 at MOVED, played to 08:30. */
function sample(history?: (first: Trade) => unknown[]) {
  const first: Trade = {
    id: 'tr1',
    sessionId: 's1',
    symbol: 'EURUSD',
    side: 'buy',
    orderType: 'market',
    status: 'open',
    entry: 1.1,
    sl: 1.09,
    tp: 1.12,
    lots: 1,
    initialLots: 1,
    pointValue: 100_000,
    risk: 1000,
    riskPct: 1,
    placedTime: CREATED,
    openTime: CREATED,
    partials: [],
    executedAt: 0,
  };
  const session: Session = {
    id: 's1',
    name: 'old',
    balance: 100_000,
    symbols: ['EURUSD'],
    startDate: msToKey(DAY),
    endDate: msToKey(DAY),
    cursor: CREATED + 30 * 60_000,
    timeframe: '1m',
    activeSymbol: 'EURUSD',
    createdAt: 0,
    rewindActions: history
      ? history(first)
      : [
          { tradeId: 'tr1', time: CREATED, before: null },
          { tradeId: 'tr1', time: MOVED, before: first },
        ],
  };
  const trades: Trade[] = [{ ...first, sl: 1.095, journal: { notes: 'kept' } as never }];
  return { session, trades };
}

/** A rewind as the store does it: refused when rewindBlocked says so, else planRewind applied. */
function rewindOf(state: { session: Session; trades: Trade[] }, target: number) {
  if (rewindBlocked(state.session, state.trades, target)) return null;
  const plan = planRewind(state.session, state.trades, target);
  return plan && { plan, session: applied(state.session, plan), trades: plan.trades };
}

const reopen = <T>(v: T): T => JSON.parse(JSON.stringify(v));

for (const reopened of [false, true]) {
  test(`an old session${reopened ? ' (saved and opened again)' : ''}: rebuilt from rewindActions at ${BETWEEN}, ${MOVED} and before ${CREATED}`, () => {
    const open = () => (reopened ? reopen(sample()) : sample());

    // between the placement and the stop's move: open, with the first stop
    const a = rewindOf(open(), BETWEEN);
    assert.ok(a);
    assert.equal(a.session.cursor, BETWEEN);
    assert.equal(a.trades.length, 1);
    assert.equal(a.trades[0].status, 'open');
    assert.equal(a.trades[0].sl, 1.09);
    assert.equal((a.trades[0].journal as { notes?: string } | undefined)?.notes, 'kept', 'the journal stays');
    assert.deepEqual(a.plan.changed.map((t) => t.id), ['tr1']);
    assert.equal(a.plan.from, null, 'no bars replayed');
    assert.deepEqual(a.session.rewindActions, [{ tradeId: 'tr1', time: CREATED, before: null }], 'the move is undone, so it leaves the history');

    // exactly when the stop was moved: the move stays
    const b = rewindOf(open(), MOVED);
    assert.ok(b);
    assert.equal(b.trades[0].status, 'open');
    assert.equal(b.trades[0].sl, 1.095);
    assert.equal(b.plan.changed.length, 0);
    assert.equal((b.session.rewindActions as unknown[]).length, 2);

    // at the placement itself the trade is there; before it, it is not
    assert.equal(rewindOf(open(), CREATED)?.trades[0].sl, 1.09);
    const c = rewindOf(open(), CREATED - 60_000);
    assert.ok(c);
    assert.equal(c.trades.length, 0);
    assert.deepEqual(c.plan.removed.map((t) => t.id), ['tr1']);
    assert.deepEqual(c.session.rewindActions, []);

    // a rewound session saved and opened again stays as it was rebuilt
    const saved = reopen({ session: a.session, trades: a.trades });
    assert.equal(saved.trades[0].sl, 1.09);
    assert.equal(saved.session.cursor, BETWEEN);
  });
}

test('an old session: the change\u2019s position may be saved as `cursor`', () => {
  const s = sample((first) => [
    { tradeId: 'tr1', cursor: CREATED, before: null },
    { tradeId: 'tr1', cursor: MOVED, before: first },
  ]);
  assert.equal(rewindOf(s, BETWEEN)?.trades[0].sl, 1.09);
});

test('an old session whose history is not enough: refused, nothing guessed', () => {
  // the earlier version kept the last 300 changes: the trade's placement and anything until MOVED are gone
  const trimmed = sample((first) => [
    { tradeId: 'tr1', time: MOVED, before: first },
    ...Array.from({ length: 299 }, (_, i) => ({ tradeId: `gone${i}`, time: MOVED + (i + 1) * 1000, before: null })),
  ]);
  for (const state of [trimmed, reopen(trimmed)]) {
    assert.equal(rewindBlocked(state.session, state.trades, BETWEEN), 'legacy');
    assert.equal(rewindOf(state, BETWEEN), null);
    assert.equal(rewindOf(state, MOVED)?.trades[0].sl, 1.095, 'from the oldest kept change on, it is complete');
    assert.equal(rewindOf(state, CREATED - 60_000)?.trades.length, 0, 'before the placement needs no history');
  }
  // a history that can't be read
  const unreadable = sample(() => [{ tradeId: 'tr1', when: 'yesterday' }]);
  assert.equal(rewindBlocked(unreadable.session, unreadable.trades, BETWEEN), 'legacy');
  assert.equal(rewindOf(unreadable, CREATED - 60_000)?.trades.length, 0);
  // a whole trade that does not look like one
  const broken = sample(() => [{ tradeId: 'tr1', time: MOVED, before: { sl: 1.09 } }]);
  assert.equal(rewindBlocked(broken.session, broken.trades, BETWEEN), 'legacy');
});

test('an old session: a close the history did not record (a target hit by the bars) is not undone by guessing', () => {
  const r = replay({ legacy: true });
  r.advance(at(10));
  const id = r.buy({ entry: 1.101, sl: 1.099, tp: 1.1015 });
  r.advance(at(20));
  assert.equal(r.trade(id)?.closeReason, 'tp');
  assert.equal(r.rewind(at(12)), null);
  assert.equal(r.trade(id)?.status, 'closed');
  assert.ok(r.rewind(at(9)), 'before the placement still works');
  assert.equal(r.trade(id), undefined);
});

/** The old version: a buy at candle 10, its stop moved at 15, played to 20; then this version moves it at 22 and 26. */
function updated() {
  const r = replay({ legacy: true });
  r.advance(at(10));
  const id = r.buy({ entry: 1.101, sl: 1.099, tp: 1.12 });
  r.advance(at(15));
  r.modify(id, { sl: 1.1012 });
  r.advance(at(20));
  r.reload();
  r.update();
  r.advance(at(22));
  r.modify(id, { sl: 1.1018 });
  r.advance(at(26));
  r.modify(id, { sl: 1.1022 });
  r.advance(at(30));
  return { r, id };
}

test('an old session after the update: checkpoints after its first action, the old history before it', () => {
  const one = updated();
  assert.equal(one.r.session.legacyBase?.cursor, at(22));
  assert.equal(one.r.session.legacyBase?.live[0].sl, 1.1012, 'as the old version left it');
  assert.ok(one.r.rewind(at(24)));
  assert.equal(one.r.trade(one.id)?.sl, 1.1018);

  const two = updated();
  assert.ok(two.r.rewind(at(21)));
  assert.equal(two.r.trade(two.id)?.sl, 1.1012, 'before this version\u2019s first change');
  assert.ok(two.r.rewind(at(12)));
  assert.equal(two.r.trade(two.id)?.sl, 1.099);
  assert.equal(two.r.trade(two.id)?.status, 'open');
  // played on and changed again: the next rewind finds it as it is now
  two.r.advance(at(14));
  two.r.modify(two.id, { sl: 1.0995 });
  two.r.advance(at(18));
  assert.ok(two.r.rewind(at(13)));
  assert.equal(two.r.trade(two.id)?.sl, 1.099);

  // changed by this version before it kept legacyBase: before its first checkpoint only the old history tells
  const three = updated();
  const s = { ...three.r.session };
  delete s.legacyBase;
  assert.equal(rewindBlocked(s, [three.r.trade(three.id)!], at(21)), 'legacy');
  assert.equal(rewindBlocked(s, [three.r.trade(three.id)!], at(12)), null);
});

test('an old session: orders closed before the rewind point do not stop it', () => {
  const r = replay({ legacy: true });
  r.advance(at(2));
  const id = r.buy();
  r.advance(at(4));
  r.close(id);
  r.advance(at(10));
  const plan = r.rewind(at(6));
  assert.ok(plan);
  assert.equal(r.trade(id)?.status, 'closed');
  assert.equal(r.trade(id)?.closeTime, at(4));
});

test('a session without checkpoints or old history rewinds as before; a prop challenge never goes back', () => {
  const r = replay({ legacy: true });
  r.advance(at(2));
  const id = r.buy();
  r.advance(at(6));
  const plain = { ...r.session, rewindActions: undefined };
  assert.equal(rewindBlocked(plain, [r.trade(id)!], at(4)), null);
  assert.equal(rewindBlocked({ ...plain, rewindActions: [] }, [r.trade(id)!], at(4)), null);

  const prop = replay({ session: { propId: 'pa1' } });
  const p = prop.buy();
  prop.advance(at(6));
  for (const target of [at(1), at(4), DAY]) assert.equal(rewindBlocked(prop.session, [prop.trade(p)!], target), 'prop');
  assert.equal(prop.rewind(at(4)), null);
  assert.equal(prop.session.cursor, at(6));
  assert.equal(prop.trade(p)?.status, 'open');
  // an old prop session too
  const oldProp = sample();
  oldProp.session.propId = 'pa1';
  assert.equal(rewindBlocked(oldProp.session, oldProp.trades, BETWEEN), 'prop');
});
