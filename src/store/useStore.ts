import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { getSession, type Session as AuthSession } from '../lib/auth';
import { DAY_MS, addDays, keyToMs, localDayKey, msToKey } from '../lib/calendar';
import { BAR_MS, SYMBOL_MAP, pointValueUsd, priceAt, roundToTick, tradingDayStart } from '../lib/market';
import { closeLots, exitPriceAt, lotsForRisk, sessionCommission, sessionSpread, type FillEvent } from '../lib/trading';
import { legacyBaseFor, planRewind, rewindBlocked, simulateTrade, withCheckpoint, type RewindPlan } from '../lib/rewind';
import type { ChartPane, Checklist, GoToPreset, JournalEntry, LayoutId, NewsFilters, OrderType, PineScript, Session, Side, Strategy, Trade, UserProfile } from '../lib/types';
import { local } from '../lib/storage';
import { buildSeed, type SeedData } from './seed';
import type { WorkspaceBase } from '../services/workspace';
import { DEFAULT_CHART_TZ } from '../lib/timezone';
import type { ChartStyleOverrides } from '../chart/style';
import type { ChartPrefs, DrawDefault, IndicatorDefault } from '../services/chartPrefs';
import {
  accountStatus,
  balanceAt,
  checkPropStep,
  currentPhase,
  maxStopDistance,
  newPhase,
  phaseOfSession,
  phasePassed,
  propNumber,
  type PropAccount,
  type PropPhase,
  type PropProgram,
  type PropRules,
} from '../lib/prop';

export const uid = (prefix: string) => `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

// Each account keeps its own dashboard data under its own key.
const LEGACY_KEY = 'backtest-dashboard:v1';
export const storeKey = (userId?: string) => `backtest-dashboard:v2:${userId ?? 'guest'}`;
const STORE_VERSION = 3;

export type Theme = 'dark' | 'light';

export interface NewSessionInput {
  name: string;
  balance: number;
  symbols: string[];
  startDate: string;
  endDate: string;
  strategyId?: string;
  checklistId?: string;
}

export interface NewPropInput {
  size: number;
  program: PropProgram;
  programName: string;
  rules: PropRules;
  phaseCount: 1 | 2;
  symbols: string[];
  startDate: string;
  /** The last day the market data runs to without a gap. */
  endDate: string;
}

export interface PlaceOrderInput {
  sessionId: string;
  symbol: string;
  side: Side;
  orderType: OrderType;
  entry: number;
  sl: number;
  tp: number;
  riskPct: number;
  strategyId?: string;
  journal?: JournalEntry;
}

export const DEFAULT_NEWS_FILTERS: NewsFilters = { currencies: [], showPast: true, showFuture: true, impacts: ['high'] };

/**
 * Where this browser stands with the account's data on the server (services/workspaceSync). Saved with
 * the data itself, so the two always match after a reload.
 */
export interface SyncMeta {
  /** The server's copy as last agreed (null: this browser has not synced with the account yet). */
  base: WorkspaceBase | null;
  /** Changes sent whose answer has not come back: `base` is what the server has once they arrive. */
  inflight?: { pid: string; base: WorkspaceBase };
}

interface State {
  user: UserProfile;
  strategies: Strategy[];
  checklists: Checklist[];
  sessions: Session[];
  trades: Trade[];
  dailySeconds: Record<string, number>;
  replayedMs: number;
  goToPresets: GoToPreset[];
  /** Pine scripts of the strategy tester, newest first. */
  scripts: PineScript[];
  /** Prop challenge accounts (lib/prop), newest first. */
  propAccounts: PropAccount[];
  newsFilters: NewsFilters;
  theme: Theme;
  /** IANA time zone of the chart's axis, the replay clock and Go To. */
  chartTz: string;
  /** The chart's colours the user changed (chart/style.ts); the rest follow the theme. */
  chartStyle: ChartStyleOverrides;
  /** Built-in chart: starred drawing tools, shown in the floating favorites bar. */
  favTools: string[];
  /** TradingView chart: the library's favorites settings (services/workspace TV_FAVORITE_KEYS). */
  tvFavorites: Record<string, string>;
  /** TradingView chart: the library's other settings (each tool's last style, chart defaults…), by key. */
  tvSettings: Record<string, string>;
  /** Built-in chart: each drawing tool's style for new drawings. */
  drawDefaults: Record<string, DrawDefault>;
  /** Built-in chart: indicator settings saved as default. */
  indicatorDefaults: Record<string, IndicatorDefault>;
  /** The replay chart's own options (services/chartPrefs). */
  chartPrefs: ChartPrefs;
  sidebarCollapsed: boolean;
  hasDemoData: boolean;
  sync?: SyncMeta;

  setTheme: (t: Theme) => void;
  setChartTz: (tz: string) => void;
  setChartStyle: (style: ChartStyleOverrides) => void;
  toggleFavTool: (tool: string) => void;
  setTvFavorite: (key: string, value: string | null) => void;
  setTvSetting: (key: string, value: string | null) => void;
  setDrawDefault: (type: string, props: DrawDefault | null) => void;
  setIndicatorDefault: (type: string, def: IndicatorDefault | null) => void;
  setChartPrefs: (patch: Partial<ChartPrefs>) => void;
  toggleSidebar: () => void;
  updateUser: (patch: Partial<UserProfile>) => void;

  addStrategy: (s: Pick<Strategy, 'name' | 'description'>) => Strategy;
  updateStrategy: (id: string, patch: Partial<Pick<Strategy, 'name' | 'description'>>) => void;
  deleteStrategy: (id: string) => void;

  addChecklist: (c: Pick<Checklist, 'name' | 'items'>) => Checklist;
  updateChecklist: (id: string, patch: Partial<Pick<Checklist, 'name' | 'items'>>) => void;
  deleteChecklist: (id: string) => void;

  addScript: (s: Pick<PineScript, 'name' | 'code'>) => PineScript;
  updateScript: (id: string, patch: Partial<Omit<PineScript, 'id' | 'createdAt'>>) => void;
  deleteScript: (id: string) => void;

  /** A prop challenge account and the replay session of its first phase (the free plan's limit is checked by the caller). */
  createPropAccount: (input: NewPropInput) => PropAccount;
  /** The next phase of an account whose current phase passed: a new session from the next trading day. */
  startPropPhase: (accountId: string) => PropAccount | null;
  /** Ends an account that has no profit target (its report card is then shown). */
  endPropAccount: (accountId: string) => void;
  /** Removes an account with its sessions and trades (paid plans only: checked by the caller). */
  deletePropAccount: (accountId: string) => void;

  addSession: (input: NewSessionInput) => Session;
  updateSession: (id: string, patch: Partial<Session>) => void;
  deleteSession: (id: string) => void;
  setLayout: (id: string, layout: LayoutId, panes: ChartPane[]) => void;

  /** Market orders open at the current price; limit and stop orders wait for price. */
  placeOrder: (input: PlaceOrderInput) => Trade | null;
  cancelOrder: (id: string) => void;
  modifyTrade: (id: string, patch: Partial<Pick<Trade, 'sl' | 'tp' | 'entry'>>) => void;
  /** Close `lots` (all when omitted) of an open position at the replay price. */
  closePosition: (id: string, lots?: number) => Trade | null;
  saveJournal: (tradeId: string, entry: JournalEntry) => void;
  deleteJournal: (tradeId: string) => void;
  deleteTrade: (tradeId: string) => void;
  /** Move a session's replay cursor forward, filling orders and settling stops / targets on the way. */
  advance: (sessionId: string, nextCursor: number) => FillEvent[];
  /**
   * Move a session's replay cursor back to `target` (never before the session's start): see `planRewind`.
   * Returns what changed, or null when the cursor is already there.
   */
  rewind: (sessionId: string, target: number) => RewindPlan | null;

  addGoToPreset: (p: Omit<GoToPreset, 'id'>) => void;
  updateGoToPreset: (id: string, patch: Partial<GoToPreset>) => void;
  deleteGoToPreset: (id: string) => void;
  setNewsFilters: (patch: Partial<NewsFilters>) => void;

  addPracticeSeconds: (seconds: number) => void;

  clearAll: () => void;
  restoreDemo: () => void;
}

type AccountData = SeedData & { hasDemoData: boolean };

/** Starting data for an account: the sample data for the demo account (and guests), empty for new accounts. */
function freshData(account: Pick<AuthSession, 'name' | 'demo'> | null): AccountData {
  if (!account || account.demo) return { ...buildSeed(), hasDemoData: true };
  const today = localDayKey();
  return {
    user: { name: account.name, plan: { name: 'دوره‌ی آزمایشی', startedAt: today, endsAt: addDays(today, 7) } },
    strategies: [],
    checklists: [],
    sessions: [],
    trades: [],
    dailySeconds: {},
    replayedMs: 0,
    hasDemoData: false,
  };
}

const bootSession = getSession();

/** An account's own settings and lists beyond its sample data, as a new account has them. */
function accountDefaults() {
  return {
    goToPresets: [] as GoToPreset[],
    scripts: [] as PineScript[],
    propAccounts: [] as PropAccount[],
    newsFilters: DEFAULT_NEWS_FILTERS,
    chartTz: DEFAULT_CHART_TZ,
    chartStyle: {} as ChartStyleOverrides,
    favTools: [] as string[],
    tvFavorites: {} as Record<string, string>,
    tvSettings: {} as Record<string, string>,
    drawDefaults: {} as Record<string, DrawDefault>,
    indicatorDefaults: {} as Record<string, IndicatorDefault>,
    chartPrefs: {} as ChartPrefs,
  };
}

/** Follow an explicit theme set by an embedding host, then the system preference; dark otherwise. */
const initialTheme = (): Theme => {
  const attr = document.documentElement.getAttribute('data-theme');
  if (attr === 'light' || attr === 'dark') return attr;
  try {
    if (window.matchMedia?.('(prefers-color-scheme: light)').matches) return 'light';
  } catch {
    /* ignore */
  }
  return 'dark';
};

/** Trades saved before version 3 had no order type, lots or partial closes. */
function migrateTrade(t: any): Trade {
  if (t.orderType && t.partials) return t as Trade;
  const pv = pointValueUsd(t.symbol, t.openTime);
  const dist = Math.abs(t.entry - t.sl) || 1;
  const lots = t.risk / (dist * pv) || 0.01;
  const closed = t.status === 'closed';
  return {
    ...t,
    orderType: 'market',
    placedTime: t.openTime,
    lots: closed ? 0 : lots,
    initialLots: lots,
    pointValue: pv,
    riskPct: 1,
    partials: closed ? [{ time: t.closeTime ?? t.openTime, price: t.exit ?? t.entry, lots, pnl: t.pnl ?? 0 }] : [],
    journal: t.note ? { screenshots: [], checked: [], confidence: 50, rating: 0, notes: t.note, tags: [], updatedAt: t.closedAt ?? t.executedAt } : undefined,
  };
}

export const useStore = create<State>()(
  persist(
    (set, get) => ({
      ...freshData(bootSession),
      goToPresets: [],
      scripts: [],
      propAccounts: [],
      newsFilters: DEFAULT_NEWS_FILTERS,
      theme: initialTheme(),
      chartTz: DEFAULT_CHART_TZ,
      chartStyle: {},
      favTools: [],
      tvFavorites: {},
      tvSettings: {},
      drawDefaults: {},
      indicatorDefaults: {},
      chartPrefs: {},
      sidebarCollapsed: false,

      setTheme: (theme) => set({ theme }),
      setChartTz: (chartTz) => set({ chartTz }),
      setChartStyle: (chartStyle) => set({ chartStyle }),
      toggleFavTool: (tool) => set((s) => ({ favTools: s.favTools.includes(tool) ? s.favTools.filter((t) => t !== tool) : [...s.favTools, tool] })),
      setTvFavorite: (key, value) =>
        set((s) => {
          if ((s.tvFavorites[key] ?? null) === value) return {};
          const tvFavorites = { ...s.tvFavorites };
          if (value === null) delete tvFavorites[key];
          else tvFavorites[key] = value;
          return { tvFavorites };
        }),
      setTvSetting: (key, value) =>
        set((s) => {
          if ((s.tvSettings[key] ?? null) === value) return {};
          const tvSettings = { ...s.tvSettings };
          if (value === null) delete tvSettings[key];
          else tvSettings[key] = value;
          return { tvSettings };
        }),
      setDrawDefault: (type, props) =>
        set((s) => {
          if (props === null && !(type in s.drawDefaults)) return {};
          const drawDefaults = { ...s.drawDefaults };
          if (props === null) delete drawDefaults[type];
          else drawDefaults[type] = props;
          return { drawDefaults };
        }),
      setIndicatorDefault: (type, def) =>
        set((s) => {
          if (def === null && !(type in s.indicatorDefaults)) return {};
          const indicatorDefaults = { ...s.indicatorDefaults };
          if (def === null) delete indicatorDefaults[type];
          else indicatorDefaults[type] = def;
          return { indicatorDefaults };
        }),
      setChartPrefs: (patch) =>
        set((s) => {
          const keys = Object.keys(patch) as (keyof ChartPrefs)[];
          if (keys.every((k) => JSON.stringify(s.chartPrefs[k]) === JSON.stringify(patch[k]))) return {};
          return { chartPrefs: { ...s.chartPrefs, ...patch } };
        }),
      toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
      updateUser: (patch) => set((s) => ({ user: { ...s.user, ...patch } })),

      addStrategy: ({ name, description }) => {
        const strategy: Strategy = { id: uid('st'), name, description, createdAt: Date.now() };
        set((s) => ({ strategies: [strategy, ...s.strategies] }));
        return strategy;
      },
      updateStrategy: (id, patch) => set((s) => ({ strategies: s.strategies.map((x) => (x.id === id ? { ...x, ...patch } : x)) })),
      deleteStrategy: (id) =>
        set((s) => ({
          strategies: s.strategies.filter((x) => x.id !== id),
          sessions: s.sessions.map((x) => (x.strategyId === id ? { ...x, strategyId: undefined } : x)),
          trades: s.trades.map((t) => (t.strategyId === id ? { ...t, strategyId: undefined } : t)),
        })),

      addChecklist: ({ name, items }) => {
        const checklist: Checklist = { id: uid('cl'), name, items, createdAt: Date.now() };
        set((s) => ({ checklists: [checklist, ...s.checklists] }));
        return checklist;
      },
      updateChecklist: (id, patch) => set((s) => ({ checklists: s.checklists.map((x) => (x.id === id ? { ...x, ...patch } : x)) })),
      deleteChecklist: (id) =>
        set((s) => ({
          checklists: s.checklists.filter((x) => x.id !== id),
          sessions: s.sessions.map((x) => (x.checklistId === id ? { ...x, checklistId: undefined } : x)),
        })),

      createPropAccount: (input) => {
        const id = uid('prop');
        const number = propNumber();
        const cursor = keyToMs(input.startDate);
        const session = propSession(id, `${number} · فاز ۱`, input.size, input.symbols, cursor, input.endDate);
        const now = Date.now();
        const account: PropAccount = {
          id,
          number,
          size: input.size,
          program: input.program,
          programName: input.programName,
          rules: input.rules,
          phaseCount: input.phaseCount,
          symbols: input.symbols,
          phases: [newPhase(session.id, input.size, cursor)],
          status: 'active',
          createdAt: now,
          updatedAt: now,
        };
        set((s) => ({ sessions: [session, ...s.sessions], propAccounts: [account, ...s.propAccounts] }));
        return account;
      },
      startPropPhase: (accountId) => {
        const account = get().propAccounts.find((a) => a.id === accountId);
        const last = account && currentPhase(account);
        if (!account || !last || last.status !== 'passed' || account.phases.length >= account.phaseCount) return null;
        // from the next trading day after the pass
        const cursor = tradingDayStart(last.endedAt ?? last.startCursor) + DAY_MS;
        const endDate = get().sessions.find((x) => x.id === last.sessionId)?.endDate ?? msToKey(Date.now() - DAY_MS);
        const session = propSession(account.id, `${account.number} · فاز ۲`, account.size, account.symbols, cursor, endDate);
        const next: PropAccount = { ...account, phases: [...account.phases, newPhase(session.id, account.size, cursor)], status: 'active', updatedAt: Date.now() };
        set((s) => ({ sessions: [session, ...s.sessions], propAccounts: s.propAccounts.map((a) => (a.id === accountId ? next : a)) }));
        return next;
      },
      endPropAccount: (accountId) =>
        set((s) => ({
          propAccounts: s.propAccounts.map((a) => {
            if (a.id !== accountId || a.status !== 'active') return a;
            const i = a.phases.length - 1;
            const session = s.sessions.find((x) => x.id === a.phases[i].sessionId);
            return withPhase(a, i, { ...a.phases[i], status: 'ended', endedAt: session?.cursor ?? a.phases[i].startCursor });
          }),
        })),
      deletePropAccount: (accountId) =>
        set((s) => {
          const account = s.propAccounts.find((a) => a.id === accountId);
          if (!account) return {};
          const ids = new Set(account.phases.map((p) => p.sessionId));
          return {
            propAccounts: s.propAccounts.filter((a) => a.id !== accountId),
            sessions: s.sessions.filter((x) => !ids.has(x.id)),
            trades: s.trades.filter((t) => !ids.has(t.sessionId)),
          };
        }),

      addSession: (input) => {
        const session: Session = {
          id: uid('se'),
          ...input,
          notes: '',
          cursor: keyToMs(input.startDate),
          timeframe: '15m',
          activeSymbol: input.symbols[0],
          layout: '1',
          panes: [{ symbol: input.symbols[0], timeframe: '15m' }],
          createdAt: Date.now(),
        };
        set((s) => ({ sessions: [session, ...s.sessions] }));
        return session;
      },
      updateSession: (id, patch) => set((s) => ({ sessions: s.sessions.map((x) => (x.id === id ? { ...x, ...patch } : x)) })),
      deleteSession: (id) =>
        set((s) => {
          // a prop account's sessions go with the account (deletePropAccount)
          if (s.sessions.find((x) => x.id === id)?.propId) return {};
          return { sessions: s.sessions.filter((x) => x.id !== id), trades: s.trades.filter((t) => t.sessionId !== id) };
        }),
      setLayout: (id, layout, panes) =>
        set((s) => ({
          sessions: s.sessions.map((x) => (x.id === id ? { ...x, layout, panes, activeSymbol: panes[0]?.symbol ?? x.activeSymbol } : x)),
        })),

      placeOrder: (input) => {
        const state = get();
        const session = state.sessions.find((s) => s.id === input.sessionId);
        if (!session) return null;
        // a prop account takes orders while its phase runs, within its per-trade risk
        if (session.propId) {
          const prop = phaseOfSession(state.propAccounts, session.id);
          if (!prop || prop.phase.status !== 'active') return null;
          const tr = prop.account.rules.tradeRisk;
          if (tr.on && input.riskPct > tr.pct + 1e-9) return null;
        }
        // charts show the bid; buys fill on the ask (bid + the session's spread)
        const spread = sessionSpread(session, input.symbol);
        const commissionPerLot = sessionCommission(session, input.symbol);
        const market = priceAt(input.symbol, session.cursor) + (input.side === 'buy' ? spread : 0);
        const isMarket = input.orderType === 'market';
        const entry = roundToTick(input.symbol, isMarket ? market : input.entry);
        // a market order keeps the stop and target distances the trader drew
        const shift = isMarket ? entry - input.entry : 0;
        const sl = roundToTick(input.symbol, input.sl + shift);
        const tp = roundToTick(input.symbol, input.tp + shift);
        const balance = sessionBalanceOf(session, state.trades);
        const lots = lotsForRisk(input.symbol, (balance * input.riskPct) / 100, entry, sl, session.cursor);
        const pointValue = pointValueUsd(input.symbol, session.cursor);
        const trade: Trade = {
          id: uid('tr'),
          sessionId: session.id,
          strategyId: input.strategyId,
          symbol: input.symbol,
          side: input.side,
          orderType: input.orderType,
          status: isMarket ? 'open' : 'pending',
          entry,
          sl,
          tp,
          lots,
          initialLots: lots,
          pointValue,
          risk: Math.round(Math.abs(entry - sl) * pointValue * lots * 100) / 100,
          riskPct: input.riskPct,
          ...(spread > 0 ? { spread } : {}),
          ...(commissionPerLot > 0 ? { commissionPerLot } : {}),
          placedTime: session.cursor,
          openTime: session.cursor,
          partials: [],
          bestPrice: entry,
          maxR: 0,
          executedAt: Date.now(),
          journal: input.journal,
        };
        set((s) => afterAction(s, session.id, [...s.trades, trade]));
        return trade;
      },

      cancelOrder: (id) =>
        set((s) =>
          afterAction(
            s,
            s.trades.find((t) => t.id === id)?.sessionId,
            s.trades.map((t) => (t.id === id && t.status === 'pending' ? { ...t, status: 'cancelled', closedAt: Date.now() } : t)),
          ),
        ),

      modifyTrade: (id, patch) =>
        set((s) =>
          afterAction(
            s,
            s.trades.find((t) => t.id === id)?.sessionId,
            s.trades.map((t) => {
            if (t.id !== id || (t.status !== 'open' && t.status !== 'pending')) return t;
            const next = { ...t };
            if (patch.sl !== undefined) next.sl = roundToTick(t.symbol, propStop(s, t, patch.entry ?? t.entry, patch.sl));
            if (patch.tp !== undefined) next.tp = roundToTick(t.symbol, patch.tp);
            if (patch.entry !== undefined && t.status === 'pending') {
              next.entry = roundToTick(t.symbol, patch.entry);
              next.risk = Math.round(Math.abs(next.entry - next.sl) * t.pointValue * t.lots * 100) / 100;
            }
            if (t.status === 'pending' && patch.sl !== undefined) {
              next.risk = Math.round(Math.abs(next.entry - next.sl) * t.pointValue * t.lots * 100) / 100;
            }
            return next;
          }),
          ),
        ),

      closePosition: (id, lots) => {
        const state = get();
        const trade = state.trades.find((t) => t.id === id);
        if (!trade || trade.status !== 'open') return null;
        const session = state.sessions.find((s) => s.id === trade.sessionId);
        if (!session) return null;
        // a buy closes on the bid, a sell on the ask
        const price = exitPriceAt(trade, priceAt(trade.symbol, session.cursor));
        const next = closeLots(trade, lots ?? trade.lots, price, session.cursor, 'manual');
        set((s) => {
          const after = afterAction(s, session.id, s.trades.map((t) => (t.id === id ? next : t)));
          return { ...after, ...propSettled(s, session, after.trades!) };
        });
        return next;
      },

      saveJournal: (tradeId, entry) => set((s) => ({ trades: s.trades.map((t) => (t.id === tradeId ? { ...t, journal: { ...entry, updatedAt: Date.now() } } : t)) })),
      deleteJournal: (tradeId) => set((s) => ({ trades: s.trades.map((t) => (t.id === tradeId ? { ...t, journal: undefined } : t)) })),
      deleteTrade: (tradeId) =>
        set((s) =>
          afterAction(
            s,
            s.trades.find((t) => t.id === tradeId)?.sessionId,
            s.trades.filter((t) => t.id !== tradeId),
          ),
        ),

      advance: (sessionId, nextCursor) => {
        const state = get();
        const session = state.sessions.find((s) => s.id === sessionId);
        if (!session || nextCursor <= session.cursor) return [];
        const prop = session.propId ? phaseOfSession(state.propAccounts, sessionId) : null;
        // a prop phase that has ended does not move on
        if (session.propId && (!prop || prop.phase.status !== 'active')) return [];
        const from = session.cursor;
        let to = nextCursor;
        let events: FillEvent[] = [];
        const run = (until: number) => {
          events = [];
          return state.trades.map((t) => (t.sessionId === sessionId ? simulateTrade(t, from, until, events) : t));
        };
        let trades = run(to);
        let propAccounts = state.propAccounts;
        if (prop) {
          const step = checkPropStep(prop.account, prop.index, trades.filter((t) => t.sessionId === sessionId), from, to);
          let phase: PropPhase = step.phase;
          const breach = step.breach;
          if (breach) {
            // the account fails where the rule broke: the replay stops there, open positions close at that moment
            if (breach.at < to) {
              to = Math.max(from, breach.at);
              trades = run(to);
            }
            trades = trades.map((t) => {
              if (t.sessionId !== sessionId) return t;
              if (t.status === 'open') return closeLots(t, t.lots, breach.closePrices[t.id] ?? exitPriceAt(t, priceAt(t.symbol, to)), to, 'prop');
              if (t.status === 'pending') return { ...t, status: 'cancelled' as const, closedAt: Date.now() };
              return t;
            });
          } else if (phasePassed(prop.account, prop.index, trades.filter((t) => t.sessionId === sessionId))) {
            phase = { ...phase, status: 'passed', endedAt: to };
          }
          propAccounts = state.propAccounts.map((a) => (a.id === prop.account.id ? withPhase(a, prop.index, phase) : a));
        }

        set({
          trades,
          propAccounts,
          sessions: state.sessions.map((s) => (s.id === sessionId ? { ...s, cursor: to, lastOpenedAt: Date.now() } : s)),
          replayedMs: state.replayedMs + (to - from),
        });
        return events;
      },

      rewind: (sessionId, target) => {
        const state = get();
        const session = state.sessions.find((s) => s.id === sessionId);
        // a prop challenge never goes back; nor does an old session to where its old history is needed
        if (!session || rewindBlocked(session, state.trades, target)) return null;
        const plan = planRewind(session, state.trades, target);
        if (!plan) return null;
        const after = new Map(plan.trades.map((t) => [t.id, t]));
        set({
          // the other sessions' trades and the order of the list stay as they are
          trades: state.trades.flatMap((t) => (t.sessionId !== sessionId ? [t] : after.has(t.id) ? [after.get(t.id)!] : [])),
          sessions: state.sessions.map((s) => {
            if (s.id !== sessionId) return s;
            const next: Session = { ...s, cursor: plan.to, checkpoints: plan.checkpoints, lastOpenedAt: Date.now() };
            // rebuilt from the old history: its entries after the new cursor are undone
            if (plan.oldHistory) {
              next.rewindActions = plan.oldHistory.rewindActions;
              delete next.legacyBase;
            }
            return next;
          }),
        });
        return plan;
      },

      addGoToPreset: (p) => set((s) => ({ goToPresets: [...s.goToPresets, { ...p, id: uid('g') }] })),
      updateGoToPreset: (id, patch) =>
        set((s) => {
          const exists = s.goToPresets.some((g) => g.id === id);
          // built-in presets are stored only once they are edited
          return {
            goToPresets: exists ? s.goToPresets.map((g) => (g.id === id ? { ...g, ...patch } : g)) : [...s.goToPresets, { ...(patch as GoToPreset), id }],
          };
        }),
      deleteGoToPreset: (id) => set((s) => ({ goToPresets: s.goToPresets.filter((g) => g.id !== id) })),
      setNewsFilters: (patch) => set((s) => ({ newsFilters: { ...s.newsFilters, ...patch } })),

      addScript: (input) => {
        const now = Date.now();
        const script: PineScript = { id: uid('pine'), name: input.name, code: input.code, createdAt: now, updatedAt: now };
        set((s) => ({ scripts: [script, ...s.scripts] }));
        return script;
      },
      updateScript: (id, patch) => set((s) => ({ scripts: s.scripts.map((x) => (x.id === id ? { ...x, ...patch, updatedAt: patch.code !== undefined || patch.name !== undefined ? Date.now() : x.updatedAt } : x)) })),
      deleteScript: (id) => set((s) => ({ scripts: s.scripts.filter((x) => x.id !== id) })),

      addPracticeSeconds: (seconds) =>
        set((s) => {
          const day = localDayKey();
          return { dailySeconds: { ...s.dailySeconds, [day]: (s.dailySeconds[day] ?? 0) + seconds } };
        }),

      clearAll: () =>
        set((s) => ({
          strategies: [],
          checklists: [],
          sessions: [],
          trades: [],
          scripts: [],
          propAccounts: [],
          dailySeconds: {},
          replayedMs: 0,
          hasDemoData: false,
          user: { ...s.user },
        })),
      restoreDemo: () => set({ ...buildSeed(), hasDemoData: true }),
    }),
    {
      name: storeKey(bootSession?.userId),
      storage: createJSONStorage(() => local),
      version: STORE_VERSION,
      // an account's fields come only from its own saved data (never left over from another account):
      // what an older copy does not have gets its default, and so does the sync state
      merge: (persisted, current) => ({ ...current, ...accountDefaults(), ...(persisted as Partial<State>), sync: (persisted as Partial<State> | undefined)?.sync }),
      migrate: (persisted: any, version) => {
        if (!persisted) return persisted;
        if (version < 3) {
          // sample data is rebuilt in the new shape; the trader's own trades are converted
          if (persisted.hasDemoData) return { ...persisted, ...buildSeed(), hasDemoData: true };
          persisted.trades = (persisted.trades ?? []).map(migrateTrade);
          persisted.sessions = (persisted.sessions ?? []).map((s: Session) => ({
            ...s,
            notes: s.notes ?? '',
            layout: s.layout ?? '1',
            panes: s.panes ?? [{ symbol: s.activeSymbol, timeframe: s.timeframe }],
          }));
        }
        return persisted;
      },
    },
  ),
);

/**
 * The state after an order action in a session: the new trades and a checkpoint at the session's
 * cursor with its live trades (without journals, which a rewind keeps from the current trade). One
 * checkpoint per cursor: a later action at the same position replaces it.
 */
function afterAction(s: State, sessionId: string | undefined, trades: Trade[]): Partial<State> {
  if (!sessionId) return { trades };
  return {
    trades,
    sessions: s.sessions.map((x) => {
      if (x.id !== sessionId) return x;
      // a session from the earlier version keeps its trades as they were before this version's first action
      const legacyBase = legacyBaseFor(x, s.trades);
      const y = legacyBase ? { ...x, legacyBase } : x;
      return { ...y, checkpoints: withCheckpoint(y, trades) };
    }),
  };
}

/** A replay session for a prop phase: the account's symbols, starting at `cursor`, running to the data's end. */
function propSession(propId: string, name: string, balance: number, symbols: string[], cursor: number, endDate: string): Session {
  return {
    id: uid('se'),
    name,
    balance,
    symbols,
    startDate: msToKey(cursor),
    endDate,
    notes: '',
    cursor,
    timeframe: '15m',
    activeSymbol: symbols[0],
    layout: '1',
    panes: [{ symbol: symbols[0], timeframe: '15m' }],
    createdAt: Date.now(),
    propId,
  };
}

/** The account with one phase replaced (its status follows the phases). */
function withPhase(a: PropAccount, index: number, phase: PropPhase): PropAccount {
  const phases = a.phases.map((p, i) => (i === index ? phase : p));
  return { ...a, phases, status: accountStatus({ phases, phaseCount: a.phaseCount }), updatedAt: Date.now() };
}

/** After a position was closed by hand in a prop session: the phase passes once its target is reached. */
function propSettled(s: State, session: Session, trades: Trade[]): Partial<State> {
  if (!session.propId) return {};
  const prop = phaseOfSession(s.propAccounts, session.id);
  if (!prop || prop.phase.status !== 'active') return {};
  if (!phasePassed(prop.account, prop.index, trades.filter((t) => t.sessionId === session.id))) return {};
  return { propAccounts: s.propAccounts.map((a) => (a.id === prop.account.id ? withPhase(a, prop.index, { ...prop.phase, status: 'passed', endedAt: session.cursor }) : a)) };
}

/** A stop moved in a prop session: kept within the per-trade risk (farther stops stop at the limit). */
function propStop(s: State, t: Trade, entry: number, sl: number): number {
  const session = s.sessions.find((x) => x.id === t.sessionId);
  if (!session?.propId) return sl;
  const prop = phaseOfSession(s.propAccounts, session.id);
  if (!prop) return sl;
  const balance = balanceAt(prop.phase.initial, s.trades.filter((x) => x.sessionId === session.id));
  const max = maxStopDistance(prop.account, balance, t.pointValue, t.lots);
  if (Math.abs(entry - sl) <= max) return sl;
  toast(`حد ضرر تا سقف ریسک هر معامله (${prop.account.rules.tradeRisk.pct}٪) جابه‌جا شد`, 'info');
  return t.side === 'buy' ? entry - max : entry + max;
}

function sessionBalanceOf(session: Session, trades: Trade[]): number {
  return session.balance + trades.filter((t) => t.sessionId === session.id).reduce((sum, t) => sum + t.partials.reduce((a, p) => a + p.pnl, 0), 0);
}

/** Current price of a session's symbol (helper for components). */
export const marketPrice = (symbol: string, cursor: number) => priceAt(symbol, cursor);
export const symbolDigits = (symbol: string) => SYMBOL_MAP[symbol]?.digits ?? 2;
export const BAR = BAR_MS;

// ---------- toasts (not persisted) ----------
export interface Toast {
  id: number;
  text: string;
  tone: 'info' | 'success' | 'error';
}

interface ToastState {
  toasts: Toast[];
  push: (text: string, tone?: Toast['tone']) => void;
  dismiss: (id: number) => void;
}

let toastId = 0;
export const useToasts = create<ToastState>((set) => ({
  toasts: [],
  push: (text, tone = 'success') => {
    const id = ++toastId;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, text, tone }] }));
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), 3600);
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

export const toast = (text: string, tone?: Toast['tone']) => useToasts.getState().push(text, tone);

// ---------- UI state that is not saved ----------
interface UiState {
  /** Chart page fills the whole window (sidebar and header hidden). */
  chartExpanded: boolean;
  setChartExpanded: (v: boolean) => void;
}
export const useUi = create<UiState>((set) => ({
  chartExpanded: false,
  setChartExpanded: (chartExpanded) => set({ chartExpanded }),
}));

/**
 * Point the dashboard store at another account's saved data (or the guest store on logout).
 * Keeps the current theme for accounts that have no saved data yet.
 */
export function switchAccount(account: Pick<AuthSession, 'userId' | 'name' | 'demo'> | null) {
  const key = storeKey(account?.userId);
  const { theme, sidebarCollapsed } = useStore.getState();
  let raw = local.getItem(key);
  // Data saved before accounts existed belongs to the demo account.
  if (!raw && account?.demo) {
    const legacy = local.getItem(LEGACY_KEY);
    if (legacy) {
      local.setItem(key, legacy);
      local.removeItem(LEGACY_KEY);
      raw = legacy;
    }
  }
  // Nothing may be set between pointing the store at the account's key and loading it: every setState
  // saves the whole store under the current key, which would put the previous account's (or the
  // guest's) data in place of this one's. (It did: after signing out and in, the account's copy here was
  // replaced by the guest's sample data or by settings cleared on the way, and the sync then sent that
  // to the server.)
  // Fields an older saved copy does not have get their defaults (`merge`), never the previous account's.
  useStore.persist.setOptions({ name: key });
  if (raw) void useStore.persist.rehydrate();
  else useStore.setState({ ...freshData(account), ...accountDefaults(), theme, sidebarCollapsed, sync: undefined });
}
