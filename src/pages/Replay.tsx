import clsx from 'clsx';
import {
  ArrowRight,
  BarChart3,
  CalendarDays,
  Camera,
  ChevronDown,
  ChevronUp,
  Cpu,
  LayoutGrid,
  LoaderCircle,
  Maximize2,
  Minimize2,
  Minus,
  NotebookPen,
  Palette,
  Plus,
  Send,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useGo } from '../lib/nav';
import { Link } from '../components/ui/AppLink';
import { loadTradingView } from '../chart/tvLoader';
import type { ChartEngine, DraftOrder, EngineCallbacks } from '../chart/types';
import { JournalModal, emptyJournal, type JournalContext } from '../components/journal/JournalModal';
import { ChartPane, type EngineKind } from '../components/replay/ChartPane';
import { CloseModal } from '../components/replay/CloseModal';
import { GoToMenu } from '../components/replay/GoToMenu';
import { NewsPanel } from '../components/replay/NewsPanel';
import { PlaybackBar, SPEEDS } from '../components/replay/PlaybackBar';
import { PropEndedBanner, PropHud, PropResult } from '../components/prop/PropReplay';
import { PositionsPanel } from '../components/replay/PositionsPanel';
import { ConfirmDialog, Modal } from '../components/ui/Modal';
import { Meter } from '../components/ui/controls';
import { Popover } from '../components/ui/Popover';
import { useNews } from '../hooks/useNews';
import { usePlan } from '../hooks/usePlan';
import { LockMark, UpgradeModal } from '../components/plan/Locked';
import type { PlanFeature } from '../services/plan';
import { DAY_MS, fmtDay, fmtDayLong, fmtMarketTime, keyToMs, msToKey } from '../lib/calendar';
import { faDigits, fmtNum, fmtUsd, toLatinDigits } from '../lib/format';
import { BAR_MS, HOUR_MS, MIN_MS, SYMBOL_MAP, atr, getDataVersion, onDataVersion, priceAt, roundToTick, stepBackCursor, stepCursor, type Timeframe } from '../lib/market';
import { currenciesFor, filterNews } from '../lib/news';
import { saveShot } from '../lib/shots';
import { layoutsFromServer, pullLayouts } from '../services/layoutSync';
import { sessionBalance, sessionEndMs, sessionFloating, sessionProgress, sessionRemainingDays } from '../lib/stats';
import { adoptBrowserChartPrefs } from '../services/legacyPrefs';
import { dayKeyIn, fmtClock, fmtOffset, tzName } from '../lib/timezone';
import { TimezoneMenu } from '../components/replay/TimezoneMenu';
import { ChartSettings } from '../components/replay/ChartSettings';
import { resolveChartStyle } from '../chart/style';
import { dirOf, fmtLots, lotsForRisk, orderTitle, previewOrder, sessionSpread, tickOf } from '../lib/trading';
import type { ChartPane as Pane, JournalEntry, LayoutId, Side, Trade } from '../lib/types';
import { ensureFine, ensureRange, fineReady, onMarketError, rangeReady, useReplayData } from '../services/marketFeed';
import { hasServer } from '../services/api';
import { toast, useStore, useUi } from '../store/useStore';
import { planRewind, rewindBlocked, type RewindPlan } from '../lib/rewind';

interface Draft {
  symbol: string;
  side: Side;
  entry: number;
  sl: number;
  tp: number;
}

const LAYOUTS: { id: LayoutId; label: string; count: number; grid: string; cells: string[] }[] = [
  { id: '1', label: 'یک چارت', count: 1, grid: 'grid-cols-1 grid-rows-1', cells: ['col-span-2 row-span-2'] },
  { id: '2v', label: 'دو چارت کنار هم', count: 2, grid: 'md:grid-cols-2 md:grid-rows-1', cells: ['row-span-2', 'row-span-2'] },
  { id: '2h', label: 'دو چارت زیر هم', count: 2, grid: 'grid-rows-2', cells: ['col-span-2', 'col-span-2'] },
  { id: '3', label: 'سه چارت', count: 3, grid: 'md:grid-cols-2 md:grid-rows-2', cells: ['md:row-span-2', '', ''] },
  { id: '4', label: 'چهار چارت', count: 4, grid: 'md:grid-cols-2 md:grid-rows-2', cells: ['', '', '', ''] },
];

function LayoutIcon({ id }: { id: LayoutId }) {
  const box = 'rounded-[2px] bg-current';
  return (
    <span
      className="grid h-4 w-5 gap-[2px] opacity-80"
      style={{ gridTemplateColumns: id === '2v' || id === '3' || id === '4' ? '1fr 1fr' : '1fr', gridTemplateRows: id === '2h' || id === '3' || id === '4' ? '1fr 1fr' : '1fr' }}
    >
      {id === '1' && <span className={box} />}
      {(id === '2v' || id === '2h') && (
        <>
          <span className={box} />
          <span className={box} />
        </>
      )}
      {id === '3' && (
        <>
          <span className={box} style={{ gridRow: 'span 2' }} />
          <span className={box} />
          <span className={box} />
        </>
      )}
      {id === '4' && [0, 1, 2, 3].map((i) => <span key={i} className={box} />)}
    </span>
  );
}

/** Price field that keeps what the user types while focused and follows the chart otherwise. */
function PriceInput({ id, label, value, digits, onChange, tone }: { id: string; label: string; value: number; digits: number; onChange: (v: number) => void; tone?: string }) {
  const [text, setText] = useState(value.toFixed(digits));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(value.toFixed(digits));
  }, [value, digits]);
  return (
    <label className="flex items-center gap-1.5 rounded-xl border border-line bg-raised/70 px-2 py-1 focus-within:border-accent/70" htmlFor={id}>
      <span className={clsx('text-[11px] font-bold', tone)}>{label}</span>
      <input
        id={id}
        className="num w-[84px] bg-transparent text-[13px] font-semibold outline-none"
        dir="ltr"
        inputMode="decimal"
        value={text}
        onFocus={() => (focused.current = true)}
        onBlur={() => {
          focused.current = false;
          setText(value.toFixed(digits));
        }}
        onChange={(e) => {
          const t = toLatinDigits(e.target.value).replace(/[^\d.]/g, '');
          setText(t);
          const n = Number(t);
          if (t && Number.isFinite(n) && n > 0) onChange(n);
        }}
      />
    </label>
  );
}

export default function Replay() {
  const { id } = useParams();
  const go = useGo();
  const session = useStore((s) => s.sessions.find((x) => x.id === id));
  // a prop challenge's phase (lib/prop): its rules apply, it never goes back
  const propAccount = useStore((s) => (session?.propId ? s.propAccounts.find((a) => a.id === session.propId) : undefined));
  const propIndex = propAccount && session ? propAccount.phases.findIndex((p) => p.sessionId === session.id) : -1;
  const propPhase = propAccount && propIndex >= 0 ? propAccount.phases[propIndex] : null;
  const propOver = !!propPhase && propPhase.status !== 'active';
  const [propResult, setPropResult] = useState(false);
  const allTrades = useStore((s) => s.trades);
  const theme = useStore((s) => s.theme);
  const chartTz = useStore((s) => s.chartTz);
  const setChartTz = useStore((s) => s.setChartTz);
  const chartStyleChanges = useStore((s) => s.chartStyle);
  const chartStyle = useMemo(() => resolveChartStyle(theme, chartStyleChanges), [theme, chartStyleChanges]);
  const [chartSettingsOpen, setChartSettingsOpen] = useState(false);
  const checklists = useStore((s) => s.checklists);
  const newsFilters = useStore((s) => s.newsFilters);
  const setNewsFilters = useStore((s) => s.setNewsFilters);
  const setLayout = useStore((s) => s.setLayout);
  const updateSession = useStore((s) => s.updateSession);
  const addPracticeSeconds = useStore((s) => s.addPracticeSeconds);
  const expanded = useUi((s) => s.chartExpanded);
  const setExpanded = useUi((s) => s.setChartExpanded);

  // ---------- chart engine ----------
  const [tv, setTv] = useState<unknown>(null);
  // the replay chart's options belong to the account (kept on the server): engine, speed, risk, trade history
  const chartPrefs = useStore((s) => s.chartPrefs);
  const setChartPrefs = useStore((s) => s.setChartPrefs);
  useEffect(() => adoptBrowserChartPrefs(), []);
  const enginePref = chartPrefs.engine === 'lightweight' ? 'lightweight' : 'auto';
  useEffect(() => {
    let alive = true;
    void loadTradingView().then((lib) => {
      if (!alive) return;
      setTv(lib);
    });
    return () => {
      alive = false;
    };
  }, []);
  const engineKind: EngineKind = enginePref === 'auto' && tv ? 'tradingview' : 'lightweight';
  // drawings and indicators saved on the user's other devices are brought here before the charts open
  const [layoutsReady, setLayoutsReady] = useState(() => !layoutsFromServer());
  useEffect(() => {
    if (!id || !layoutsFromServer()) return;
    let alive = true;
    setLayoutsReady(false);
    void pullLayouts(id).finally(() => alive && setLayoutsReady(true));
    return () => {
      alive = false;
    };
  }, [id]);
  const engines = useRef(new Map<number, ChartEngine>());
  const register = useCallback((i: number, e: ChartEngine | null) => {
    if (e) engines.current.set(i, e);
    else engines.current.delete(i);
  }, []);
  const [dataVersion, setDataVersion] = useState(getDataVersion());
  useEffect(() => onDataVersion(() => setDataVersion(getDataVersion())), []);

  // ---------- layout ----------
  const layout = session?.layout ?? '1';
  const panes: Pane[] = useMemo(() => (session?.panes?.length ? session.panes : session ? [{ symbol: session.activeSymbol, timeframe: session.timeframe }] : []), [session]);
  const [activePane, setActivePane] = useState(0);
  const active = panes[Math.min(activePane, panes.length - 1)];
  const layoutDef = LAYOUTS.find((l) => l.id === layout) ?? LAYOUTS[0];

  // ---------- market data (real bars from the API server) ----------
  const market = useReplayData(panes, session?.symbols ?? [], session?.cursor ?? 0);
  useEffect(() => {
    let last = 0;
    return onMarketError((message) => {
      if (Date.now() - last < 30_000) return;
      last = Date.now();
      toast(message, 'error');
    });
  }, []);
  const waitingForData = useRef(false);

  const changeLayout = (next: LayoutId) => {
    if (!session) return;
    const def = LAYOUTS.find((l) => l.id === next)!;
    const extraTfs: Timeframe[] = ['1h', '4h', '15m', '1D', '5m'];
    const out = panes.slice(0, def.count);
    for (let i = out.length; i < def.count; i++) {
      const sym = session.symbols[i] ?? panes[0].symbol;
      const tf = session.symbols[i] ? panes[0].timeframe : (extraTfs.find((t) => !out.some((p) => p.symbol === sym && p.timeframe === t)) ?? '1h');
      out.push({ symbol: sym, timeframe: tf });
    }
    setLayout(session.id, next, out);
    setActivePane((a) => Math.min(a, def.count - 1));
  };
  const changePane = (i: number, pane: Pane) => {
    if (!session) return;
    const next = panes.map((p, j) => (j === i ? pane : p));
    setLayout(session.id, layout, next);
    if (i === 0) updateSession(session.id, { activeSymbol: pane.symbol, timeframe: pane.timeframe });
  };

  // ---------- replay ----------
  const [playing, setPlaying] = useState(false);
  const speedIndex = Math.min(SPEEDS.length - 1, Math.max(0, chartPrefs.speed ?? 2));
  const setSpeedIndex = (i: number) => setChartPrefs({ speed: i });
  const [stepTf, setStepTf] = useState<Timeframe>(() => panes[0]?.timeframe ?? '15m');
  const trades = useMemo(() => allTrades.filter((t) => t.sessionId === id), [allTrades, id]);

  const notify = useCallback((events: { kind: string; trade: Trade }[]) => {
    for (const { kind, trade: t } of events) {
      const name = SYMBOL_MAP[t.symbol]?.ticker ?? t.symbol;
      if (kind === 'filled') toast(`سفارش ${orderTitle(t.side, t.orderType)} ${name} فعال شد`, 'info');
      if (kind === 'tp') toast(`حد سود ${name} خورد: ${fmtUsd(t.pnl ?? 0, 2, true)}`, 'success');
      if (kind === 'sl') toast(`حد ضرر ${name} خورد: ${fmtUsd(t.pnl ?? 0, 2, true)}`, 'error');
    }
  }, []);

  const jumpTo = useCallback(
    (target: number, fineTried = false) => {
      const st = useStore.getState();
      const s = st.sessions.find((x) => x.id === id);
      if (!s) return;
      const end = sessionEndMs(s);
      const next = Math.min(end, target);
      if (next <= s.cursor) return;
      // orders fill on the bars in between, so they have to be loaded first; a step inside a 5-minute
      // bar also waits once for the 1-minute / 1-second data (without it the 5-minute bar is used)
      const fine = fineTried
        ? []
        : ([...(next % BAR_MS || s.cursor % BAR_MS ? ['m1'] : []), ...(next % MIN_MS || s.cursor % MIN_MS ? ['s1'] : [])] as ('m1' | 's1')[]).filter(
            (k) => !fineReady(k, s.symbols, s.cursor, next),
          );
      if (!rangeReady(s.symbols, s.cursor, next) || fine.length) {
        if (waitingForData.current) return;
        waitingForData.current = true;
        void Promise.all([
          ensureRange(s.symbols, s.cursor - DAY_MS, next + 3 * DAY_MS),
          ...fine.map((k) => ensureFine(k, s.symbols, s.cursor, next + (k === 'm1' ? DAY_MS : HOUR_MS))),
        ]).then(([ok]) => {
          waitingForData.current = false;
          if (ok) jumpTo(target, true);
          else {
            setPlaying(false);
            toast('داده‌ی بازار این بازه هنوز دریافت نشده؛ کمی بعد دوباره تلاش کنید', 'error');
          }
        });
        return;
      }
      notify(st.advance(s.id, next));
      if (next >= end) {
        setPlaying(false);
        toast('به پایان بازه‌ی این جلسه رسیدید', 'info');
      }
    },
    [id, notify],
  );

  /** «برو به»: a target from the menu (top bar, or under the maximized chart) */
  const goTo = (t: number, label: string) => {
    setPlaying(false);
    jumpTo(t);
    toast(`رفتید به: ${label}`, 'info');
  };

  const step = useCallback(() => {
    const s = useStore.getState().sessions.find((x) => x.id === id);
    if (!s) return;
    if (s.cursor >= sessionEndMs(s)) {
      setPlaying(false);
      return;
    }
    jumpTo(stepCursor(s.cursor, stepTf, s.symbols));
  }, [id, stepTf, jumpTo]);

  useEffect(() => {
    if (!playing) return;
    const t = setInterval(step, 1000 / SPEEDS[speedIndex]);
    return () => clearInterval(t);
  }, [playing, speedIndex, step]);

  // the prop phase ended here: the replay stops and says how it went
  const propStatus = propPhase?.status;
  const lastPropStatus = useRef(propStatus);
  useEffect(() => {
    if (propStatus && propStatus !== 'active') setPlaying(false);
    if (lastPropStatus.current === 'active' && propStatus && propStatus !== 'active') setPropResult(true);
    lastPropStatus.current = propStatus;
  }, [propStatus]);

  // ---------- rewind: back one candle, or to a candle picked on the chart (never before the session's start) ----------
  const [picking, setPicking] = useState(false);
  const [rewindAsk, setRewindAsk] = useState<RewindPlan | null>(null);
  const when = useCallback((t: number) => `${fmtDayLong(dayKeyIn(t, chartTz), 'jalali', true)}، ساعت ${fmtClock(t, chartTz)}`, [chartTz]);

  const doRewind = useCallback(
    (target: number) => {
      const plan = useStore.getState().rewind(id ?? '', target);
      if (!plan) return;
      const gone = plan.removed.length;
      toast(`برگشتید به ${when(plan.to)}${gone ? `؛ ${faDigits(gone)} سفارشِ بعد از آن حذف شد` : ''}`, 'info');
    },
    [id, when],
  );

  /** Rewind to `target`: asks first when orders would be removed or go back to an earlier state. */
  const requestRewind = useCallback(
    (target: number, loaded = false) => {
      setPlaying(false);
      setPicking(false);
      const st = useStore.getState();
      const s = st.sessions.find((x) => x.id === id);
      if (!s) return;
      const blocked = rewindBlocked(s, st.trades, target);
      if (blocked === 'prop') {
        toast('برگشت به عقب در حساب پراپ بسته است', 'info');
        return;
      }
      if (blocked === 'legacy') {
        toast('این جلسه با نسخه‌ی قبلی سایت ذخیره شده و حالت سفارش‌هایش در این نقطه هنوز بازسازی نمی‌شود؛ به پیش از ثبت آن سفارش‌ها می‌توانید برگردید', 'info');
        return;
      }
      if (s.cursor <= keyToMs(s.startDate)) {
        toast('در شروع بازه‌ی این جلسه هستید؛ عقب‌تر از آن نمی‌شود رفت', 'info');
        return;
      }
      const plan = planRewind(s, st.trades, target);
      if (!plan) return;
      // the bars from the checkpoint to the new cursor are replayed, so they have to be loaded first
      if (plan.from !== null && !loaded && !rangeReady(s.symbols, plan.from, plan.to)) {
        void ensureRange(s.symbols, plan.from - DAY_MS, plan.to + DAY_MS).then((ok) => {
          if (ok) requestRewind(target, true);
          else toast('داده‌ی بازار این بازه هنوز دریافت نشده؛ کمی بعد دوباره تلاش کنید', 'error');
        });
        return;
      }
      if (plan.removed.length || plan.changed.length) setRewindAsk(plan);
      else doRewind(target);
    },
    [id, doRewind],
  );

  const stepBack = useCallback(() => {
    const s = useStore.getState().sessions.find((x) => x.id === id);
    if (!s) return;
    const t = stepBackCursor(s.cursor, stepTf, s.symbols);
    if (t !== null) requestRewind(t);
  }, [id, stepTf, requestRewind]);

  // practice time while this page is visible
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') addPracticeSeconds(15);
    }, 15_000);
    return () => clearInterval(t);
  }, [addPracticeSeconds]);

  useEffect(() => {
    if (id) updateSession(id, { lastOpenedAt: Date.now() });
  }, [id, updateSession]);

  useEffect(() => () => setExpanded(false), [setExpanded]);

  // ---------- orders ----------
  const [draft, setDraft] = useState<Draft | null>(null);
  const [draftJournal, setDraftJournal] = useState<JournalEntry | null>(null);
  const riskPct = Math.min(10, Math.max(0.1, chartPrefs.risk ?? 1));
  const setRiskPct = (v: number) => setChartPrefs({ risk: Math.round(Math.min(10, Math.max(0.1, v)) * 10) / 10 });
  const [journalFor, setJournalFor] = useState<'draft' | string | null>(null);
  const [closeId, setCloseId] = useState<string | null>(null);
  const [shot, setShot] = useState<string | null>(null);
  const [newsOpen, setNewsOpen] = useState(false);
  const [positionsOpen, setPositionsOpen] = useState(false);
  const showHistory = chartPrefs.history !== false;
  const setShowHistory = (v: boolean) => setChartPrefs({ history: v });

  // the free plan: no journal, analytics or economic calendar (a click asks to upgrade)
  const { free } = usePlan();
  const [upgrade, setUpgrade] = useState<PlanFeature | null>(null);
  const openJournal = (id: 'draft' | string) => (free ? setUpgrade('journal') : setJournalFor(id));
  const news = useNews(session?.cursor ?? 0, !free);

  if (!session || !active) {
    return (
      <div className="px-6 py-20 text-center">
        <p className="mb-4 text-muted">این جلسه پیدا نشد.</p>
        <Link to="/sessions" className="btn-primary">
          بازگشت به جلسات
        </Link>
      </div>
    );
  }

  const cursor = session.cursor;
  const endMs = sessionEndMs(session);
  const ended = cursor >= endMs;
  const startMs = keyToMs(session.startDate);
  const balance = sessionBalance(session, trades);
  const realized = balance - session.balance;
  const floating = sessionFloating(session, trades);
  const activeSym = SYMBOL_MAP[active.symbol];

  // charts show the bid; a buy's market price is the ask (bid + the session's spread)
  const askOffset = (symbol: string, side: Side) => (side === 'buy' ? sessionSpread(session, symbol) : 0);
  const draftPrice = draft ? priceAt(draft.symbol, cursor) + askOffset(draft.symbol, draft.side) : 0;
  const preview = draft ? previewOrder(draft, draftPrice, balance, riskPct, cursor) : null;
  const draftForChart: (DraftOrder & { symbol: string }) | null =
    draft && preview ? { ...draft, type: preview.type, rr: preview.rr, riskUsd: preview.riskUsd, rewardUsd: preview.rewardUsd, lots: preview.lots } : null;

  const defaultStop = (symbol: string, tf: Timeframe) => Math.max(atr(symbol, tf, cursor) * 1.5, tickOf(symbol) * 10);
  const idleLots = lotsForRisk(
    active.symbol,
    (balance * riskPct) / 100,
    priceAt(active.symbol, cursor),
    priceAt(active.symbol, cursor) - defaultStop(active.symbol, active.timeframe),
    cursor,
  );

  const startDraft = (side: Side) => {
    if (ended) return;
    if (draft && draft.side !== side && draft.symbol === active.symbol) {
      // flip the drawn position to the other side, keeping the distances
      // a market order moves between the ask (buy) and the bid (sell)
      const entry = preview?.type === 'market' ? draft.entry + askOffset(draft.symbol, side) - askOffset(draft.symbol, draft.side) : draft.entry;
      setDraft({ ...draft, side, entry, sl: entry + (draft.entry - draft.sl), tp: entry - (draft.tp - draft.entry) });
      return;
    }
    const price = priceAt(active.symbol, cursor) + askOffset(active.symbol, side);
    const d = defaultStop(active.symbol, active.timeframe);
    const dir = dirOf(side);
    setDraft({
      symbol: active.symbol,
      side,
      entry: roundToTick(active.symbol, price),
      sl: roundToTick(active.symbol, price - dir * d),
      tp: roundToTick(active.symbol, price + dir * d * 2),
    });
    setDraftJournal(null);
  };

  const sessionChecklist = checklists.find((c) => c.id === (draftJournal?.checklistId ?? (draftJournal ? undefined : session.checklistId)));
  // required checklist items are ticked in the journal, which the free plan does not include
  const missingRequired = free ? [] : (sessionChecklist?.items.filter((i) => i.required && !(draftJournal?.checked ?? []).includes(i.id)) ?? []);

  const place = () => {
    if (!draft || !preview) return;
    if (preview.problem) {
      toast(preview.problem, 'error');
      return;
    }
    if (missingRequired.length) {
      toast(`${fmtNum(missingRequired.length)} آیتم الزامی چک‌لیست «${sessionChecklist!.name}» تیک نخورده. ژورنال را باز کنید.`, 'error');
      setJournalFor('draft');
      return;
    }
    if (propAccount && propOver) {
      toast('این فاز چالش پراپ تمام شده؛ معامله‌ی تازه ثبت نمی‌شود.', 'error');
      return;
    }
    if (propAccount?.rules.tradeRisk.on && riskPct > propAccount.rules.tradeRisk.pct + 1e-9) {
      toast(`ریسک این سفارش (${faDigits(riskPct)}٪) از حد ریسک هر معامله (${faDigits(propAccount.rules.tradeRisk.pct)}٪) بیشتر است؛ ثبت نمی‌شود.`, 'error');
      return;
    }
    const t = useStore.getState().placeOrder({
      sessionId: session.id,
      symbol: draft.symbol,
      side: draft.side,
      orderType: preview.type,
      entry: draft.entry,
      sl: draft.sl,
      tp: draft.tp,
      riskPct,
      strategyId: session.strategyId,
      journal: draftJournal ?? undefined,
    });
    if (t) {
      toast(`${orderTitle(t.side, t.orderType)} ${activeSym?.ticker ?? t.symbol} · ${fmtLots(t.lots, t.symbol)} لات ثبت شد`);
      setDraft(null);
      setDraftJournal(null);
    }
  };

  const callbacksFor = (i: number): EngineCallbacks => ({
    onDraftChange: (p) => setDraft((d) => (d ? { ...d, ...Object.fromEntries(Object.entries(p).map(([k, v]) => [k, roundToTick(d.symbol, v as number)])) } : d)),
    onLineMove: (tradeId, field, price) => {
      useStore.getState().modifyTrade(tradeId, { [field]: price });
      toast(field === 'sl' ? 'حد ضرر جابه‌جا شد' : field === 'tp' ? 'حد سود جابه‌جا شد' : 'قیمت سفارش تغییر کرد', 'info');
    },
    onLineClose: (tradeId) => {
      const t = useStore.getState().trades.find((x) => x.id === tradeId);
      if (!t) return;
      if (t.status === 'pending') {
        useStore.getState().cancelOrder(t.id);
        toast('سفارش لغو شد', 'info');
      } else setCloseId(t.id);
    },
    onSymbolChange: (symbol) => session.symbols.includes(symbol) && changePane(i, { ...panes[i], symbol }),
    onTimeframeChange: (timeframe) => changePane(i, { ...panes[i], timeframe }),
    onActivate: () => setActivePane(i),
  });

  const capture = async () => engines.current.get(activePane)?.screenshot() ?? null;

  const journalTrade = journalFor && journalFor !== 'draft' ? trades.find((t) => t.id === journalFor) : undefined;
  const journalCtx: JournalContext | null =
    journalFor === 'draft' && draft && preview
      ? {
          symbol: draft.symbol,
          side: draft.side,
          type: preview.type,
          entry: draft.entry,
          sl: draft.sl,
          tp: draft.tp,
          rr: preview.rr,
          lots: preview.lots,
          time: cursor,
          sessionName: session.name,
        }
      : journalTrade
        ? {
            symbol: journalTrade.symbol,
            side: journalTrade.side,
            type: journalTrade.orderType,
            entry: journalTrade.entry,
            sl: journalTrade.sl,
            tp: journalTrade.tp,
            rr: Math.abs(journalTrade.tp - journalTrade.entry) / Math.max(1e-12, Math.abs(journalTrade.entry - journalTrade.sl)),
            lots: journalTrade.initialLots,
            time: journalTrade.openTime,
            sessionName: session.name,
            pnl: journalTrade.status === 'closed' ? journalTrade.pnl : undefined,
            r: journalTrade.r,
          }
        : null;

  const autoCurrencies = currenciesFor(session.symbols.map((s) => SYMBOL_MAP[s]?.currencies ?? []));
  const effectiveFilters = { ...newsFilters, currencies: newsFilters.currencies.length ? newsFilters.currencies : autoCurrencies };
  const chartNews = filterNews(news.events, effectiveFilters, cursor);

  const onKey = (e: React.KeyboardEvent) => {
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.code === 'Space') {
      e.preventDefault();
      if (!ended) setPlaying((p) => !p);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      step();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      stepBack();
    } else if (e.key === 'Escape') {
      if (picking) setPicking(false);
      else if (draft) setDraft(null);
      else if (expanded) setExpanded(false);
    }
  };

  const remaining = sessionRemainingDays(session);

  return (
    <div
      tabIndex={-1}
      onKeyDown={onKey}
      className={clsx('flex flex-col bg-bg outline-none', expanded ? 'fixed inset-0 z-50 h-[100dvh]' : 'h-[calc(100dvh-3.5rem)]')}
      style={expanded ? { paddingTop: 'env(safe-area-inset-top, 0px)', paddingBottom: 'env(safe-area-inset-bottom, 0px)' } : undefined}
    >
      {/* toolbar */}
      {!expanded && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-2 border-b border-line/70 bg-side px-2 py-2 sm:px-3">
          <button type="button" className="icon-btn" onClick={() => go(session.propId ? `/prop/${session.propId}` : `/sessions?id=${session.id}`)} aria-label={session.propId ? 'بازگشت به حساب پراپ' : 'بازگشت به جلسه'} title="بازگشت">
            <ArrowRight size={18} />
          </button>
          <div className="min-w-0 max-w-[14rem]">
            <p className="truncate text-sm font-bold">{session.name}</p>
            <div className="flex items-center gap-2">
              {session.propId ? (
                <span className="text-[11px] text-faint">چالش پراپ{propAccount ? ` · ${propAccount.programName}` : ''}</span>
              ) : (
                <>
                  <Meter value={sessionProgress(session)} className="h-1 w-16" tone="accent" />
                  <span className="num text-[11px] text-faint">{fmtNum(remaining)} روز باقی‌مانده</span>
                </>
              )}
            </div>
          </div>
          {!hasServer && (
            <span
              className="rounded-lg bg-amber/15 px-2 py-1 text-[11px] font-semibold text-amber"
              title="این نسخه بدون سرور API اجرا می‌شود و قیمت‌ها نمونه‌ی ساختگی هستند. برای داده‌ی واقعی تاریخی، سایت را همراه سرور نصب کنید (DEPLOY.md)."
            >
              داده‌ی نمونه
            </span>
          )}
          {free ? (
            <>
              <button type="button" className="btn-ghost py-1.5" onClick={() => setUpgrade('journal')}>
                <NotebookPen size={15} /> ژورنال <LockMark />
              </button>
              <button type="button" className="btn-ghost hidden py-1.5 sm:inline-flex" onClick={() => setUpgrade('analytics')}>
                <BarChart3 size={15} /> آنالیز <LockMark />
              </button>
            </>
          ) : (
            <>
              <Link to={`/journal?session=${session.id}`} className="btn-ghost py-1.5">
                <NotebookPen size={15} /> ژورنال
              </Link>
              <Link to={`/analytics?session=${session.id}`} className="btn-ghost hidden py-1.5 sm:inline-flex">
                <BarChart3 size={15} /> آنالیز
              </Link>
            </>
          )}
          <button
            type="button"
            className="icon-btn"
            title="اسکرین‌شات چارت"
            aria-label="اسکرین‌شات چارت"
            onClick={async () => {
              const s = await capture();
              if (s) setShot(s);
              else toast('گرفتن اسکرین‌شات انجام نشد', 'error');
            }}
          >
            <Camera size={17} />
          </button>

          <div className="ms-auto flex flex-wrap items-center gap-1.5">
            <span
              className="num hidden rounded-xl bg-raised px-2.5 py-1.5 text-[12px] text-muted md:inline"
              title={`${new Date(cursor).toISOString().slice(0, 16).replace('T', ' ')} UTC · ${chartTz} (${fmtOffset(cursor, chartTz)})`}
            >
              {fmtDayLong(dayKeyIn(cursor, chartTz), 'jalali', true)} · <b className="text-ink">{fmtClock(cursor, chartTz)}</b> {tzName(chartTz)}
            </span>
            <GoToMenu cursor={cursor} endMs={endMs} symbols={session.symbols} disabled={ended} tz={chartTz} onJump={goTo} />
            <button
              type="button"
              onClick={() => (free ? setUpgrade('calendar') : setNewsOpen((v) => !v))}
              aria-pressed={newsOpen && !free}
              className={clsx('btn-soft py-1.5', newsOpen && !free && 'border-accent/60 text-accent-ink')}
            >
              <CalendarDays size={15} /> تقویم اقتصادی {free && <LockMark />}
            </button>
            <button
              type="button"
              onClick={() => setChartSettingsOpen(true)}
              className="btn-soft py-1.5"
              title="تنظیمات چارت: رنگ کندل‌ها، پس‌زمینه، شبکه و متن"
            >
              <Palette size={15} /> <span className="hidden sm:inline">تنظیمات چارت</span>
            </button>
            <Popover
              align="end"
              panelClass="w-56 p-1.5"
              button={({ open, toggle }) => (
                <button type="button" onClick={toggle} aria-expanded={open} className="btn-soft py-1.5" title="تعداد چارت‌ها">
                  <LayoutGrid size={15} /> <span className="hidden sm:inline">چیدمان</span>
                </button>
              )}
            >
              {(close) => (
                <div className="flex flex-col gap-0.5">
                  {LAYOUTS.map((l) => (
                    <button
                      key={l.id}
                      type="button"
                      onClick={() => {
                        changeLayout(l.id);
                        close();
                      }}
                      className={clsx('flex items-center gap-3 rounded-xl px-3 py-2 text-start text-[13px] hover:bg-raised', l.id === layout && 'bg-raised text-accent-ink')}
                    >
                      <LayoutIcon id={l.id} />
                      {l.label}
                    </button>
                  ))}
                  <div className="my-1 h-px bg-line" />
                  <button
                    type="button"
                    className="flex items-center gap-3 rounded-xl px-3 py-2 text-start text-[12px] text-muted hover:bg-raised"
                    onClick={() => {
                      setChartPrefs({ engine: enginePref === 'auto' ? 'lightweight' : 'auto' });
                      close();
                    }}
                  >
                    <Cpu size={15} />
                    {enginePref === 'auto' ? 'استفاده از موتور چارت داخلی' : tv ? 'استفاده از TradingView' : 'TradingView نصب نیست'}
                  </button>
                </div>
              )}
            </Popover>
            <button type="button" onClick={() => setExpanded(true)} className="btn-soft py-1.5" title="فقط چارت">
              <Maximize2 size={15} /> <span className="hidden sm:inline">بزرگ‌نمایی</span>
            </button>
          </div>
        </div>
      )}

      {/* charts + news */}
      <div className="flex min-h-0 flex-1">
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          <div
            className={clsx(
              'grid min-h-0 flex-1 grid-cols-1 gap-px bg-line/40',
              layoutDef.grid,
              layoutDef.count > 1 && 'auto-rows-[minmax(240px,1fr)] overflow-y-auto md:overflow-hidden',
            )}
          >
            {!layoutsReady && (
              <div className="flex items-center justify-center bg-bg text-muted" role="status">
                <LoaderCircle size={22} className="animate-spin" aria-label="در حال بارگذاری ترسیم‌های چارت" />
              </div>
            )}
            {layoutsReady && panes.slice(0, layoutDef.count).map((p, i) => (
              <div key={i} className={clsx('min-h-0', layoutDef.cells[i])}>
                <ChartPane
                  index={i}
                  pane={p}
                  engineKind={engineKind}
                  tv={tv}
                  cursor={cursor}
                  theme={theme}
                  sessionSymbols={session.symbols}
                  sessionId={session.id}
                  sessionStart={session.startDate}
                  showHistory={showHistory}
                  dataVersion={dataVersion}
                  draft={draftForChart}
                  trades={trades}
                  news={chartNews}
                  spread={sessionSpread(session, p.symbol)}
                  timezone={chartTz}
                  chartStyle={chartStyle}
                  active={i === activePane}
                  multi={layoutDef.count > 1}
                  callbacks={callbacksFor(i)}
                  onPaneChange={(np) => changePane(i, np)}
                  register={register}
                  pick={picking ? { min: startMs, max: cursor, onPick: (t) => requestRewind(t) } : null}
                />
              </div>
            ))}
          </div>
          {ended && (
            <div className="absolute inset-x-0 top-12 z-10 mx-auto w-fit rounded-xl border border-line bg-raised px-4 py-2 text-xs font-semibold shadow-pop">
              این جلسه به تاریخ پایان رسیده است.
            </div>
          )}
          {!ended && market.loading && (
            <div
              role="status"
              className="absolute inset-x-0 top-12 z-10 mx-auto flex w-fit items-center gap-2 rounded-xl border border-line bg-raised px-4 py-2 text-xs font-semibold shadow-pop"
            >
              <LoaderCircle size={14} className="animate-spin text-accent" />
              {market.ready ? 'در حال دریافت تاریخچه‌ی بازار…' : 'در حال دریافت داده‌ی بازار…'}
            </div>
          )}
          {propAccount && propPhase && !propOver && <PropHud account={propAccount} index={propIndex} trades={trades} cursor={cursor} />}
          {propAccount && propOver && <PropEndedBanner account={propAccount} index={propIndex} onOpen={() => setPropResult(true)} />}
          {picking && (
            <div
              role="status"
              className="absolute inset-x-0 top-12 z-20 mx-auto flex w-fit max-w-[92%] items-center gap-3 rounded-xl border border-accent/40 bg-raised px-4 py-2 text-xs font-semibold shadow-pop"
            >
              <span>روی کندلی کلیک کنید که بازپخش از بعد آن ادامه پیدا کند (تا شروع بازه‌ی جلسه).</span>
              <button type="button" className="btn-ghost py-1 text-xs" onClick={() => setPicking(false)}>
                انصراف (Esc)
              </button>
            </div>
          )}
          <PlaybackBar
            playing={playing}
            onTogglePlay={() => setPlaying((p) => !p)}
            onStep={step}
            onStepBack={stepBack}
            onPick={() => {
              setPlaying(false);
              setPicking((p) => !p);
            }}
            picking={picking}
            speedIndex={speedIndex}
            onSpeedIndex={setSpeedIndex}
            stepTf={stepTf}
            onStepTf={setStepTf}
            disabled={ended || propOver}
            atStart={cursor <= startMs}
            rewindLocked={propAccount ? 'برگشت به عقب در حساب پراپ بسته است' : undefined}
          />
          {propAccount && <PropResult account={propAccount} index={Math.max(0, propIndex)} open={propResult} onClose={() => setPropResult(false)} />}
        </div>
        {newsOpen && !free && (
          <div className="fixed inset-x-0 bottom-0 top-1/3 z-40 lg:static lg:z-auto">
            <NewsPanel
              tz={chartTz}
              events={news.events}
              source={news.source}
              loading={news.loading}
              cursor={cursor}
              filters={newsFilters}
              autoCurrencies={autoCurrencies}
              onFilters={setNewsFilters}
              onClose={() => setNewsOpen(false)}
            />
          </div>
        )}
      </div>

      {/* order ticket: appears after Buy / Sell */}
      {draft && preview && (
        <div className="anim-fade flex flex-wrap items-center gap-2 border-t border-line/70 bg-surface px-3 py-2">
          <span
            className={clsx('rounded-lg px-2 py-1 text-[12px] font-bold', draft.side === 'buy' ? 'bg-gain/15 text-gain' : 'bg-loss/15 text-loss')}
            title="نوع سفارش از جای قیمت ورود نسبت به قیمت فعلی تشخیص داده می‌شود"
          >
            {orderTitle(draft.side, preview.type)}
          </span>
          <PriceInput id="draft-entry" label="ورود" value={draft.entry} digits={SYMBOL_MAP[draft.symbol]?.digits ?? 2} onChange={(entry) => setDraft({ ...draft, entry })} />
          {preview.type !== 'market' && (
            <button
              type="button"
              className="chip hover:text-ink"
              onClick={() => setDraft({ ...draft, entry: roundToTick(draft.symbol, draftPrice) })}
              title="قیمت ورود = قیمت فعلی بازار"
            >
              قیمت بازار
            </button>
          )}
          <PriceInput id="draft-sl" label="SL" tone="text-loss" value={draft.sl} digits={SYMBOL_MAP[draft.symbol]?.digits ?? 2} onChange={(sl) => setDraft({ ...draft, sl })} />
          <PriceInput id="draft-tp" label="TP" tone="text-gain" value={draft.tp} digits={SYMBOL_MAP[draft.symbol]?.digits ?? 2} onChange={(tp) => setDraft({ ...draft, tp })} />
          <span className="num text-[12px] text-muted">
            R:R <b className="text-ink">{preview.rr.toFixed(2)}</b> · ریسک <b className="text-loss">{fmtUsd(preview.riskUsd)}</b> ·{' '}
            <b className="text-ink">{fmtLots(preview.lots, draft.symbol)}</b> لات
          </span>
          <button type="button" className="btn-soft py-1.5" onClick={() => openJournal('draft')}>
            <NotebookPen size={15} /> ذخیره ژورنال {free ? <LockMark /> : draftJournal && <span className="h-1.5 w-1.5 rounded-full bg-gain" />}
          </button>
          <button type="button" className="btn-primary py-1.5" onClick={place} disabled={!!preview.problem || !market.ready}>
            <Send size={15} className="-scale-x-100" /> ثبت معامله
          </button>
          <button type="button" className="icon-btn h-8 w-8" onClick={() => setDraft(null)} aria-label="لغو" title="لغو (Esc)">
            <X size={16} />
          </button>
          {(preview.problem || missingRequired.length > 0) && (
            <p className="w-full text-end text-[11px] text-amber">{preview.problem || `${fmtNum(missingRequired.length)} آیتم الزامی چک‌لیست هنوز تیک نخورده (در ژورنال).`}</p>
          )}
        </div>
      )}

      {/* order bar */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line/70 bg-side px-3 py-2">
        <dl className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px]">
          <div className="flex items-center gap-1.5">
            <dt className="text-muted">موجودی:</dt>
            <dd className="num font-bold">{fmtUsd(balance)}</dd>
          </div>
          <div className="flex items-center gap-1.5">
            <dt className="text-muted">سود/زیان محقق:</dt>
            <dd className={clsx('num font-bold', realized > 0 ? 'text-gain' : realized < 0 ? 'text-loss' : '')}>{fmtUsd(realized, 2, true)}</dd>
          </div>
          <div className="flex items-center gap-1.5">
            <dt className="text-muted">سود/زیان باز:</dt>
            <dd className={clsx('num font-bold', floating > 0 ? 'text-gain' : floating < 0 ? 'text-loss' : '')}>{fmtUsd(floating, 2, true)}</dd>
          </div>
          <button
            type="button"
            onClick={() => setPositionsOpen((v) => !v)}
            aria-expanded={positionsOpen}
            className={clsx('icon-btn h-8 w-auto gap-1 px-2 text-[12px]', positionsOpen && 'bg-raised text-ink')}
            title="پوزیشن‌های باز و بسته"
          >
            {positionsOpen ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
            <span className="num">پوزیشن‌ها ({fmtNum(trades.filter((t) => t.status === 'open' || t.status === 'pending').length)})</span>
          </button>
          <TimezoneMenu cursor={cursor} tz={chartTz} onChange={setChartTz} />
        </dl>

        <div className="ms-auto flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={clsx('btn-buy px-5 py-1.5', draft?.side === 'buy' && 'ring-2 ring-gain/40')}
            onClick={() => startDraft('buy')}
            disabled={ended || !market.ready}
          >
            خرید
          </button>
          <button
            type="button"
            className={clsx('btn-sell px-5 py-1.5', draft?.side === 'sell' && 'ring-2 ring-loss/40')}
            onClick={() => startDraft('sell')}
            disabled={ended || !market.ready}
          >
            فروش
          </button>
          <div className="flex items-center gap-1 rounded-xl border border-line bg-raised/70 px-1 py-0.5" title="درصد ریسک هر معامله از موجودی">
            <button type="button" className="icon-btn h-7 w-7" onClick={() => setRiskPct(riskPct - 0.25)} aria-label="کم کردن ریسک">
              <Minus size={14} />
            </button>
            <label htmlFor="risk-pct" className="text-[11px] text-muted">
              ریسک
            </label>
            <input
              id="risk-pct"
              className="num w-10 bg-transparent text-center text-[13px] font-bold outline-none"
              dir="ltr"
              inputMode="decimal"
              value={riskPct}
              onChange={(e) => {
                const n = Number(toLatinDigits(e.target.value).replace(/[^\d.]/g, ''));
                if (Number.isFinite(n) && n > 0) setRiskPct(n);
              }}
            />
            <span className="text-[12px] text-muted">٪</span>
            <button type="button" className="icon-btn h-7 w-7" onClick={() => setRiskPct(riskPct + 0.25)} aria-label="زیاد کردن ریسک">
              <Plus size={14} />
            </button>
          </div>
          {expanded && (
            <>
              {/* the top bar is hidden while the chart fills the screen: Go To moves here */}
              <span className="num hidden text-[12px] text-muted lg:inline" title={`${chartTz} (${fmtOffset(cursor, chartTz)})`}>
                {fmtDayLong(dayKeyIn(cursor, chartTz), 'jalali', true)} · <b className="text-ink">{fmtClock(cursor, chartTz)}</b>
              </span>
              <GoToMenu cursor={cursor} endMs={endMs} symbols={session.symbols} disabled={ended} tz={chartTz} onJump={goTo} side="top" />
              <button type="button" onClick={() => setExpanded(false)} className="btn-soft py-1.5" title="خروج از حالت بزرگ (Esc)">
                <Minimize2 size={15} /> خروج از بزرگ‌نمایی
              </button>
            </>
          )}
          {!draft && (
            <span className="num text-[12px] text-muted" title="حجم بر اساس ریسک و حد ضرر پیش‌فرض (۱٫۵ برابر ATR) محاسبه می‌شود">
              حجم ≈ <b className="text-ink">{fmtLots(idleLots, active.symbol)}</b> لات
            </span>
          )}
        </div>
      </div>

      {positionsOpen && (
        <div className="anim-up h-[min(42vh,320px)] shrink-0 border-t border-line/70 bg-side">
          <PositionsPanel
            tz={chartTz}
            trades={trades}
            cursor={cursor}
            showHistory={showHistory}
            onShowHistory={setShowHistory}
            onClose={(t) => setCloseId(t.id)}
            onCancel={(t) => {
              useStore.getState().cancelOrder(t.id);
              toast('سفارش لغو شد', 'info');
            }}
            onJournal={(t) => openJournal(t.id)}
          />
        </div>
      )}

      <CloseModal
        trade={trades.find((t) => t.id === closeId && t.status === 'open') ?? null}
        cursor={cursor}
        onClose={() => setCloseId(null)}
        onConfirm={(lots) => {
          const t = useStore.getState().closePosition(closeId!, lots);
          setCloseId(null);
          if (t)
            toast(t.status === 'closed' ? `پوزیشن بسته شد: ${fmtUsd(t.pnl ?? 0, 2, true)}` : `${faDigits(lots.toFixed(2))} لات بسته شد`, (t.pnl ?? 0) >= 0 ? 'success' : 'error');
        }}
      />

      <JournalModal
        open={!!journalCtx}
        ctx={journalCtx}
        onClose={() => setJournalFor(null)}
        initial={journalFor === 'draft' ? (draftJournal ?? undefined) : journalTrade?.journal}
        defaultChecklistId={session.checklistId}
        onCapture={capture}
        onSave={(entry) => {
          if (journalFor === 'draft') {
            setDraftJournal(entry);
            toast('ژورنال آماده شد؛ با ثبت معامله ذخیره می‌شود');
          } else if (journalTrade) {
            useStore.getState().saveJournal(journalTrade.id, entry);
            toast('ژورنال ذخیره شد');
          }
          setJournalFor(null);
        }}
        onDelete={
          journalTrade?.journal
            ? () => {
                useStore.getState().deleteJournal(journalTrade.id);
                setJournalFor(null);
                toast('ژورنال حذف شد', 'info');
              }
            : undefined
        }
      />

      <ConfirmDialog
        open={!!rewindAsk}
        title="برگشت در زمان"
        confirmLabel="برگرد"
        message={
          rewindAsk && (
            <>
              بازپخش به {when(rewindAsk.to)} برمی‌گردد.
              {rewindAsk.removed.length > 0 && <> {faDigits(rewindAsk.removed.length)} سفارشی که بعد از آن لحظه ثبت شده، با ژورنالش حذف می‌شود.</>}
              {rewindAsk.changed.length > 0 && <> {faDigits(rewindAsk.changed.length)} معامله به وضعیتِ همان لحظه برمی‌گردد (دوباره باز یا در انتظار، با حد ضرر و سود آن موقع).</>}
            </>
          )
        }
        onConfirm={() => rewindAsk && doRewind(rewindAsk.to)}
        onClose={() => setRewindAsk(null)}
      />

      <UpgradeModal open={!!upgrade} onClose={() => setUpgrade(null)} feature={upgrade ?? undefined} />
      <ChartSettings open={chartSettingsOpen} onClose={() => setChartSettingsOpen(false)} />
      {shot && (
        <Modal
          open
          onClose={() => setShot(null)}
          size="xl"
          title="اسکرین‌شات چارت"
          footer={
            <>
              <a href={shot} download={`${active.symbol}-${fmtDay(msToKey(cursor)).replace(/\//g, '-')}.jpg`} className="btn-soft">
                دانلود تصویر
              </a>
              {draft && !free && (
                <button
                  type="button"
                  className="btn-primary"
                  onClick={async () => {
                    const shotId = await saveShot(shot);
                    setDraftJournal((j) => ({ ...(j ?? emptyJournal(session.checklistId)), screenshots: [...(j?.screenshots ?? []), shotId] }));
                    setShot(null);
                    toast('به ژورنال این معامله اضافه شد');
                  }}
                >
                  افزودن به ژورنال معامله
                </button>
              )}
            </>
          }
        >
          <img src={shot} alt={`چارت ${active.symbol} در ${fmtMarketTime(cursor)}`} className="w-full rounded-xl" />
        </Modal>
      )}
    </div>
  );
}
