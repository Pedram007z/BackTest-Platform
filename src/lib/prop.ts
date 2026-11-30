import { DAY_MS } from './calendar';
import { SYMBOL_MAP, knownPriceAt, replayBars, tradingDayStart, type Bar } from './market';
import { commissionFor, dirOf, exitPriceAt } from './trading';
import type { Trade } from './types';

/**
 * The prop challenge simulator («چالش پراپ»): a practice prop-firm account bought for free, traded on
 * the replay with the firm's rules. Each phase is a replay session of its own (Session.propId); the
 * rules are checked on every bar the replay steps through, at the worst price inside the bar, as prop
 * firms check equity. Breaking a rule fails the account at that moment (open positions are closed
 * there); reaching the profit target with the rules kept passes the phase, and the last phase ends the
 * challenge with a report card. Shared by the app and the API server (which counts the accounts).
 */

export type PropRuleId = 'dailyLoss' | 'maxLoss' | 'floatingRisk' | 'time';

export interface PropRules {
  /** Closed profit needed to pass each phase (% of the starting balance). */
  target: { on: boolean; phase1: number; phase2: number };
  /**
   * Loss in one trading day (from 17:00 New York), closed and floating, as a % of the starting balance,
   * counted from the day's start: the larger of its balance and equity, or its balance.
   */
  dailyLoss: { on: boolean; pct: number; base: 'dayStart' | 'balance' };
  /** Equity never below the starting balance (static) or the highest equity (trailing) less this %. */
  maxLoss: { on: boolean; pct: number; mode: 'static' | 'trailing' };
  /** Open positions' combined floating loss, % of the starting balance. */
  floatingRisk: { on: boolean; pct: number };
  /** Risk of one order to its stop (% of the balance): larger orders are refused. */
  tradeRisk: { on: boolean; pct: number };
  /** Trading days (a position opened) needed before a phase can pass. */
  minDays: { on: boolean; days: number };
  /** Calendar days of market time a phase may take. */
  maxDays: { on: boolean; days: number };
}

export type PropProgram = 'one' | 'two' | 'partner' | 'custom';
export type PropStatus = 'active' | 'passed' | 'failed' | 'ended';

export interface PropBreach {
  rule: PropRuleId;
  /** Market time. */
  at: number;
  /** How far it went, and the limit (% of the starting balance; days for `time`). */
  value: number;
  limit: number;
}

export interface PropPhase {
  sessionId: string;
  /** Starting balance. */
  initial: number;
  startCursor: number;
  status: PropStatus;
  /** The trading day the day-start values below belong to (when it began). */
  day: number;
  dayBalance: number;
  dayEquity: number;
  /** Highest equity at a bar's close (trailing drawdown). */
  peakEquity: number;
  /** Lowest equity at any bar's worst price. */
  minEquity: number;
  /** Largest loss in one day, largest drawdown and largest floating loss seen (% of the starting balance). */
  worstDayPct: number;
  worstDrawdownPct: number;
  worstFloatingPct: number;
  /** Market time it passed, failed or was ended. */
  endedAt?: number;
  breach?: PropBreach;
}

export interface PropAccount {
  id: string;
  /** Shown to the user, e.g. BTL-48213. */
  number: string;
  size: number;
  program: PropProgram;
  programName: string;
  rules: PropRules;
  phaseCount: 1 | 2;
  symbols: string[];
  /** The phases started so far (the last one is current). */
  phases: PropPhase[];
  status: PropStatus;
  createdAt: number;
  updatedAt: number;
}

// ---------- programs ----------

export const PROP_SIZES = [5_000, 10_000, 25_000, 50_000, 100_000, 200_000];
export const PROP_ACCOUNT_LIMIT = 200;

const rules = (r: Partial<PropRules>): PropRules => ({
  target: { on: true, phase1: 8, phase2: 5 },
  dailyLoss: { on: true, pct: 5, base: 'dayStart' },
  maxLoss: { on: true, pct: 10, mode: 'static' },
  floatingRisk: { on: false, pct: 2 },
  tradeRisk: { on: false, pct: 1 },
  minDays: { on: true, days: 4 },
  maxDays: { on: false, days: 30 },
  ...r,
});

export const PROP_PROGRAMS: Record<Exclude<PropProgram, 'partner' | 'custom'>, { name: string; phases: 1 | 2; rules: PropRules }> = {
  one: {
    name: 'یک‌مرحله‌ای',
    phases: 1,
    rules: rules({ target: { on: true, phase1: 10, phase2: 0 }, dailyLoss: { on: true, pct: 4, base: 'dayStart' }, maxLoss: { on: true, pct: 6, mode: 'trailing' } }),
  },
  two: { name: 'دومرحله‌ای', phases: 2, rules: rules({}) },
};

export const defaultPropRules = (): PropRules => structuredClone(PROP_PROGRAMS.two.rules);

const num = (v: unknown, min: number, max: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : d);
const on = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Rules in a known shape and range (from the user, the admin or another device). */
export function cleanPropRules(raw: unknown): PropRules {
  const d = defaultPropRules();
  const r = obj(raw);
  const t = obj(r.target),
    dl = obj(r.dailyLoss),
    ml = obj(r.maxLoss),
    fr = obj(r.floatingRisk),
    tr = obj(r.tradeRisk),
    mn = obj(r.minDays),
    mx = obj(r.maxDays);
  return {
    target: { on: on(t.on, d.target.on), phase1: num(t.phase1, 0.5, 100, d.target.phase1), phase2: num(t.phase2, 0, 100, d.target.phase2) },
    dailyLoss: { on: on(dl.on, d.dailyLoss.on), pct: num(dl.pct, 0.5, 50, d.dailyLoss.pct), base: dl.base === 'balance' ? 'balance' : 'dayStart' },
    maxLoss: { on: on(ml.on, d.maxLoss.on), pct: num(ml.pct, 0.5, 90, d.maxLoss.pct), mode: ml.mode === 'trailing' ? 'trailing' : 'static' },
    floatingRisk: { on: on(fr.on, d.floatingRisk.on), pct: num(fr.pct, 0.1, 50, d.floatingRisk.pct) },
    tradeRisk: { on: on(tr.on, d.tradeRisk.on), pct: num(tr.pct, 0.1, 10, d.tradeRisk.pct) },
    minDays: { on: on(mn.on, d.minDays.on), days: Math.round(num(mn.days, 1, 60, d.minDays.days)) },
    maxDays: { on: on(mx.on, d.maxDays.on), days: Math.round(num(mx.days, 1, 365, d.maxDays.days)) },
  };
}

export const RULE_LABEL: Record<PropRuleId, string> = {
  dailyLoss: 'حد ضرر روزانه',
  maxLoss: 'حداکثر افت کل',
  floatingRisk: 'حد ریسک شناور',
  time: 'پایان مدت چالش',
};

export const STATUS_LABEL: Record<PropStatus, string> = { active: 'فعال', passed: 'پاس شد', failed: 'رد شد', ended: 'پایان‌یافته' };

export const targetOf = (a: Pick<PropAccount, 'rules'>, phase: number) => (phase === 0 ? a.rules.target.phase1 : a.rules.target.phase2);

/** The phase a replay session belongs to. */
export function phaseOfSession(accounts: PropAccount[], sessionId: string): { account: PropAccount; index: number; phase: PropPhase } | null {
  for (const account of accounts) {
    const index = account.phases.findIndex((p) => p.sessionId === sessionId);
    if (index >= 0) return { account, index, phase: account.phases[index] };
  }
  return null;
}

export const currentPhase = (a: PropAccount): PropPhase => a.phases[a.phases.length - 1];

export function newPhase(sessionId: string, initial: number, startCursor: number): PropPhase {
  return {
    sessionId,
    initial,
    startCursor,
    status: 'active',
    day: tradingDayStart(startCursor),
    dayBalance: initial,
    dayEquity: initial,
    peakEquity: initial,
    minEquity: initial,
    worstDayPct: 0,
    worstDrawdownPct: 0,
    worstFloatingPct: 0,
  };
}

// ---------- the numbers of a phase ----------

const filled = (t: Trade) => t.status === 'open' || t.status === 'closed';
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Distinct trading days on which a position was opened. */
export function tradingDays(trades: Trade[]): number {
  return new Set(trades.filter(filled).map((t) => tradingDayStart(t.openTime))).size;
}

/** Starting balance plus everything closed by `time` (all of it when omitted). */
export function balanceAt(initial: number, trades: Trade[], time = Infinity): number {
  let b = initial;
  for (const t of trades) for (const p of t.partials) if (p.time <= time) b += p.pnl;
  return round2(b);
}

/** Lots still open at `time`: opened by then, less what was closed by then. */
function lotsAt(t: Trade, time: number): number {
  if (!filled(t) || t.openTime > time) return 0;
  const closed = t.partials.reduce((s, p) => (p.time <= time ? s + p.lots : s), 0);
  return Math.max(0, t.initialLots - closed);
}

/** Floating dollars of `lots` closed at the chart (bid) price `bid`. */
const floatingAt = (t: Trade, lots: number, bid: number) => (exitPriceAt(t, bid) - t.entry) * dirOf(t.side) * t.pointValue * lots - commissionFor(t, lots);

/** Where a position is worst inside a bar: the low for buys, the high (plus the spread) for sells. */
const worstBid = (t: Trade, bar: Bar) => (t.side === 'buy' ? bar.low : bar.high);

export interface PropLive {
  balance: number;
  equity: number;
  floating: number;
  /** % of the starting balance used of each limit (0 when the rule is off). */
  dayLossPct: number;
  drawdownPct: number;
  floatingPct: number;
  /** Closed profit (% of the starting balance) and the target (0: none). */
  profitPct: number;
  targetPct: number;
  days: number;
  /** Equity the daily and overall limits stop at. */
  dayFloor: number | null;
  maxFloor: number | null;
}

/** The phase's figures at the session's cursor (for the panels). */
export function propLive(account: PropAccount, phaseIndex: number, trades: Trade[], cursor: number): PropLive {
  const phase = account.phases[phaseIndex];
  const r = account.rules;
  const initial = phase.initial;
  const balance = balanceAt(initial, trades);
  const floating = round2(trades.filter((t) => t.status === 'open').reduce((s, t) => s + floatingAt(t, t.lots, knownPriceAt(t.symbol, cursor) ?? t.entry), 0));
  const equity = round2(balance + floating);
  const sameDay = tradingDayStart(cursor) === phase.day;
  const dayBase = sameDay
    ? r.dailyLoss.base === 'balance'
      ? phase.dayBalance
      : Math.max(phase.dayBalance, phase.dayEquity)
    : r.dailyLoss.base === 'balance'
      ? balance
      : Math.max(balance, equity);
  const peak = Math.max(phase.peakEquity, equity);
  const ref = r.maxLoss.mode === 'trailing' ? peak : initial;
  const pct = (v: number) => round2((v / initial) * 100);
  return {
    balance,
    equity,
    floating,
    dayLossPct: Math.max(0, pct(dayBase - equity)),
    drawdownPct: Math.max(0, pct(ref - equity)),
    floatingPct: Math.max(0, pct(-floating)),
    profitPct: pct(balance - initial),
    targetPct: r.target.on ? targetOf(account, phaseIndex) : 0,
    days: tradingDays(trades),
    dayFloor: r.dailyLoss.on ? round2(dayBase - (initial * r.dailyLoss.pct) / 100) : null,
    maxFloor: r.maxLoss.on ? round2(ref - (initial * r.maxLoss.pct) / 100) : null,
  };
}

// ---------- checking a replay step ----------

export interface PropStep {
  phase: PropPhase;
  /** The rule broken first, with the end of the bar it broke in and each open position's close price there. */
  breach?: PropBreach & { closePrices: Record<string, number> };
}

/**
 * Checks the replay's move from `from` to `to` with the session's trades as they are at `to`
 * (positions are followed through the bars at their worst price inside each bar). Returns the phase's
 * updated figures and the first rule broken, if any.
 */
export function checkPropStep(account: PropAccount, phaseIndex: number, trades: Trade[], from: number, to: number): PropStep {
  const r = account.rules;
  const phase: PropPhase = { ...account.phases[phaseIndex] };
  const initial = phase.initial;
  const live = trades.filter((t) => filled(t) && t.openTime < to && (t.status === 'open' || (t.closeTime ?? 0) >= from));
  const symbols = [...new Set(live.map((t) => t.symbol))];
  const bars = new Map<string, Map<number, Bar>>();
  const times = new Set<number>();
  for (const sym of symbols) {
    const m = new Map<number, Bar>();
    for (const b of replayBars(sym, from, to)) {
      m.set(b.time, b);
      times.add(b.time);
    }
    bars.set(sym, m);
  }
  const last = new Map<string, number>(symbols.map((s) => [s, knownPriceAt(s, from) ?? 0]));
  const lengthAt = new Map<number, number>();
  for (const m of bars.values()) for (const b of m.values()) lengthAt.set(b.time, Math.min(lengthAt.get(b.time) ?? Infinity, b.ms));

  const dayLimit = r.dailyLoss.on ? (initial * r.dailyLoss.pct) / 100 : Infinity;
  const maxLimit = r.maxLoss.on ? (initial * r.maxLoss.pct) / 100 : Infinity;
  const floatLimit = r.floatingRisk.on ? (initial * r.floatingRisk.pct) / 100 : Infinity;
  const pct = (v: number) => round2((v / initial) * 100);
  let lastEquity = equityAt(from);

  function equityAt(time: number): number {
    let eq = balanceAt(initial, trades, time);
    for (const t of live) {
      const lots = lotsAt(t, time);
      if (lots > 0) eq += floatingAt(t, lots, knownPriceAt(t.symbol, time) ?? t.entry);
    }
    return eq;
  }

  function newDay(time: number) {
    const day = tradingDayStart(time);
    if (day <= phase.day) return;
    phase.day = day;
    phase.dayBalance = balanceAt(initial, trades, time);
    phase.dayEquity = round2(lastEquity);
  }

  for (const time of [...times].sort((a, b) => a - b)) {
    newDay(time);
    const end = time + (lengthAt.get(time) ?? 0);
    const balance = balanceAt(initial, trades, end);
    let worst = 0;
    let atClose = 0;
    const closePrices: Record<string, number> = {};
    for (const t of live) {
      const lots = lotsAt(t, end);
      const bar = bars.get(t.symbol)?.get(time);
      if (bar) last.set(t.symbol, bar.close);
      if (lots <= 0) continue;
      const bid = bar ? worstBid(t, bar) : (last.get(t.symbol) ?? t.entry);
      worst += floatingAt(t, lots, bid);
      atClose += floatingAt(t, lots, last.get(t.symbol) ?? t.entry);
      closePrices[t.id] = exitPriceAt(t, bid);
    }
    const low = balance + worst;
    const dayBase = r.dailyLoss.base === 'balance' ? phase.dayBalance : Math.max(phase.dayBalance, phase.dayEquity);
    const ref = r.maxLoss.mode === 'trailing' ? phase.peakEquity : initial;
    const dayLoss = dayBase - low;
    const drawdown = ref - low;
    phase.worstDayPct = Math.max(phase.worstDayPct, pct(dayLoss));
    phase.worstDrawdownPct = Math.max(phase.worstDrawdownPct, pct(drawdown));
    phase.worstFloatingPct = Math.max(phase.worstFloatingPct, pct(-worst));
    phase.minEquity = round2(Math.min(phase.minEquity, low));
    const broken: PropBreach | null =
      dayLoss >= dayLimit
        ? { rule: 'dailyLoss', at: end, value: pct(dayLoss), limit: r.dailyLoss.pct }
        : drawdown >= maxLimit
          ? { rule: 'maxLoss', at: end, value: pct(drawdown), limit: r.maxLoss.pct }
          : -worst >= floatLimit
            ? { rule: 'floatingRisk', at: end, value: pct(-worst), limit: r.floatingRisk.pct }
            : null;
    if (broken) {
      phase.status = 'failed';
      phase.endedAt = end;
      phase.breach = broken;
      return { phase, breach: { ...broken, closePrices } };
    }
    lastEquity = balance + atClose;
    phase.peakEquity = round2(Math.max(phase.peakEquity, lastEquity));
  }

  newDay(to);
  lastEquity = equityAt(to);
  phase.peakEquity = round2(Math.max(phase.peakEquity, lastEquity));
  if (r.maxDays.on && to - phase.startCursor >= r.maxDays.days * DAY_MS) {
    const at = phase.startCursor + r.maxDays.days * DAY_MS;
    phase.status = 'failed';
    phase.endedAt = at;
    phase.breach = { rule: 'time', at, value: r.maxDays.days, limit: r.maxDays.days };
    return { phase, breach: { ...phase.breach, closePrices: {} } };
  }
  return { phase };
}

/** Whether the phase has passed: the target reached in closed profit, enough trading days, nothing open. */
export function phasePassed(account: PropAccount, phaseIndex: number, trades: Trade[]): boolean {
  const r = account.rules;
  if (!r.target.on) return false;
  const phase = account.phases[phaseIndex];
  if (trades.some((t) => t.status === 'open')) return false;
  if (r.minDays.on && tradingDays(trades) < r.minDays.days) return false;
  return balanceAt(phase.initial, trades) >= phase.initial * (1 + targetOf(account, phaseIndex) / 100) - 0.005;
}

/** Largest stop distance (price) a position of `lots` may have under the per-trade risk rule. */
export function maxStopDistance(account: PropAccount, balance: number, pointValue: number, lots: number): number {
  if (!account.rules.tradeRisk.on || pointValue <= 0 || lots <= 0) return Infinity;
  return (balance * account.rules.tradeRisk.pct) / 100 / (pointValue * lots);
}

/** A new account's number: BTL- and five digits. */
export const propNumber = () => `BTL-${String(10_000 + Math.floor(Math.random() * 90_000))}`;

/** The account's status from its phases. */
export function accountStatus(a: Pick<PropAccount, 'phases' | 'phaseCount'>): PropStatus {
  const last = a.phases[a.phases.length - 1];
  if (!last) return 'active';
  if (last.status === 'failed' || last.status === 'ended') return last.status;
  if (last.status === 'passed') return a.phases.length >= a.phaseCount ? 'passed' : 'active';
  return 'active';
}

/** Short description of the rules, e.g. "روزانه ۵٪ · کل ۱۰٪". */
export function rulesSummary(r: PropRules): string {
  const fa = (n: number) =>
    String(n)
      .replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[+d])
      .replace('.', '٫');
  const parts: string[] = [];
  if (r.dailyLoss.on) parts.push(`روزانه ${fa(r.dailyLoss.pct)}٪`);
  if (r.maxLoss.on) parts.push(`کل ${fa(r.maxLoss.pct)}٪${r.maxLoss.mode === 'trailing' ? ' دنباله‌دار' : ''}`);
  if (r.floatingRisk.on) parts.push(`شناور ${fa(r.floatingRisk.pct)}٪`);
  return parts.join(' · ') || 'بدون حد ضرر';
}

export const propSymbolsValid = (symbols: string[]) => symbols.length > 0 && symbols.every((s) => s in SYMBOL_MAP);
