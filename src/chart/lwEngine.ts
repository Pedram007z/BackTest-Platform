import { coarsePointer, holdPointer } from './touch';
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type LogicalRange,
  type MouseEventParams,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { PALETTES } from '../hooks/useChartTheme';
import { createNavButtons, lwNavActions } from './navButtons';
import { DAY_MS } from '../lib/calendar';
import { SYMBOL_MAP, TF_MS, candleTime, dayIndexOf, getCandles, isTradingDay, roundToTick, type Candle } from '../lib/market';
import { IMPACT_LABEL, newsTitleFa, type NewsEvent } from '../lib/news';
import { DEFAULT_CHART_TZ, fmtClock, tzName, wallTime } from '../lib/timezone';
import { commissionFor, dirOf, openPnl, orderTitleEn } from '../lib/trading';
import type { Trade } from '../lib/types';
import { ensureFine, ensureRange, fineKindOf } from '../services/marketFeed';
import { readLwLayout, writeLwLayout } from './drawings';
import { createDrawingLayer } from './lwDrawings';
import { createIndicatorLayer } from './lwIndicators';
import { useStore } from '../store/useStore';
import { defaultChartStyle, isLightColor, withOpacity } from './style';
import type { ChartEngine, DraftOrder, EngineCallbacks, EngineState, PickOptions } from './types';

/**
 * Replay chart on lightweight-charts with a DOM overlay for what the library does not draw:
 * the long/short position tool, draggable stop and target labels, and calendar flags. Drawing
 * tools (lwDrawings) and indicators (lwIndicators) are kept per session pane in this browser.
 */

/** Candles loaded when a chart opens; scrolling to the left edge loads more, back to `historyFrom`. */
const HISTORY = 500;
/** The most candles the chart keeps (a year of 1-minute candles fits; second charts stop earlier). */
const MAX_HISTORY = 400_000;
const FUTURE = 90;

type DragTarget =
  | { kind: 'draft'; field: 'entry' | 'sl' | 'tp' | 'all'; startY: number; start: { entry: number; sl: number; tp: number } }
  | { kind: 'line'; tradeId: string; field: 'entry' | 'sl' | 'tp' };

const IMPACT_COLOR: Record<string, string> = { high: '#f25466', medium: '#f5a524', low: '#e8d44d', holiday: '#9b9bb0' };

function el<K extends keyof HTMLElementTagNameMap>(tag: K, style: Partial<CSSStyleDeclaration> = {}, cls = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  Object.assign(e.style, style);
  if (cls) e.className = cls;
  return e;
}

const money = (n: number) => `${n < 0 ? '−' : ''}$${Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 })}`;

/** TradingView's Bid and Ask line colours. */
const BID_ASK = { bid: '#2962ff', ask: '#f23645' };

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** a finger: bigger grab areas (chart/touch) */
const TOUCH = coarsePointer();

export function createLwEngine(container: HTMLElement, initial: EngineState, cb: EngineCallbacks): ChartEngine {
  let state = initial;
  let pal = PALETTES[state.theme];

  container.style.position = 'relative';
  // z-index 0 keeps the library's layered canvases under the drawings and the overlay
  const chartEl = el('div', { position: 'absolute', inset: '0', zIndex: '0' });
  // touch-action: a finger on the position tool or an order line drags it (the page does not scroll or zoom)
  const overlay = el('div', { position: 'absolute', inset: '0', pointerEvents: 'none', overflow: 'hidden', direction: 'ltr', fontFamily: 'var(--font-ui)', touchAction: 'none', userSelect: 'none' });
  const legend = el('div', { position: 'absolute', left: '10px', top: '8px', fontSize: '12px', pointerEvents: 'none', direction: 'ltr', whiteSpace: 'nowrap', zIndex: '3' });
  const ohlc = el('div');
  legend.append(ohlc);
  container.append(chartEl, overlay, legend);
  const activate = () => cb.onActivate?.();
  container.addEventListener('pointerdown', activate);

  const chart: IChartApi = createChart(chartEl, {
    autoSize: true,
    layout: { background: { type: ColorType.Solid, color: 'transparent' }, fontFamily: 'Vazirmatn Variable, Vazirmatn, Tahoma, sans-serif', fontSize: 11, attributionLogo: false },
    crosshair: { mode: CrosshairMode.Normal },
    timeScale: { timeVisible: true, secondsVisible: false, rightOffset: 0, shiftVisibleRangeOnNewBar: false, fixLeftEdge: true },
    rightPriceScale: { scaleMargins: { top: 0.12, bottom: 0.12 } },
    localization: { locale: 'en-US' },
  });
  const series: ISeriesApi<'Candlestick'> = chart.addSeries(CandlestickSeries, { borderVisible: false });
  // invisible series holding empty future times, so upcoming news and the position tool have room on the right
  const spacer: ISeriesApi<'Line'> = chart.addSeries(LineSeries, { lineVisible: false, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false });
  const markers: ISeriesMarkersPluginApi<Time> = createSeriesMarkers(series, []);

  let candles: Candle[] = [];
  /** candles to show: grows as the user scrolls back */
  let wanted = HISTORY;
  /** older history is being loaded; or there is none to load (both reset with the symbol or timeframe) */
  let extending = false;
  let exhausted = false;
  /** empty bar times after the last candle (room for drawings, news and the position tool) */
  let future: number[] = [];
  let loadedKey = '';
  /** Cursor of the last load: a daily candle can carry a later date than the cursor (Sunday evening is Monday). */
  let loadedCursor = 0;
  let priceLines: IPriceLine[] = [];
  /** entry / stop / target labels of the position tool on the price axis */
  let draftLines: IPriceLine[] = [];
  let drag: DragTarget | null = null;
  let dragPrices: { entry: number; sl: number; tp: number } | null = null;
  let lineDrag: { tradeId: string; field: 'entry' | 'sl' | 'tp'; price: number } | null = null;
  let hoverCard: HTMLDivElement | null = null;
  let destroyed = false;

  const digits = () => SYMBOL_MAP[state.symbol]?.digits ?? 2;
  const fmt = (p: number) => p.toFixed(digits());
  const tfSec = () => TF_MS[state.timeframe] / 1000;

  // ---------- time axis and crosshair in the chart's time zone ----------
  const chartTz = () => state.timezone ?? DEFAULT_CHART_TZ;
  /** wall time of a bar: in the chart's zone for intraday bars; daily and longer bars keep their trading date */
  function axisTime(time: Time) {
    const sec = typeof time === 'number' ? time : 0;
    const daily = tfSec() >= 86_400;
    return { ...wallTime(sec * 1000, daily ? 'UTC' : chartTz()), s: Math.floor(sec) % 60, daily };
  }
  const two = (n: number) => String(n).padStart(2, '0');
  function applyTimeFormat() {
    chart.applyOptions({
      localization: {
        locale: 'en-US',
        timeFormatter: (time: Time) => {
          const w = axisTime(time);
          const date = `${WEEKDAYS[new Date(Date.UTC(w.y, w.m - 1, w.d)).getUTCDay()]} ${w.d} ${MONTHS[w.m - 1]} '${two(w.y % 100)}`;
          return w.daily ? date : `${date}   ${two(w.hh)}:${two(w.mm)}${tfSec() < 60 ? `:${two(w.s)}` : ''}`;
        },
      },
      timeScale: {
        // tick types: 0 year, 1 month, 2 day of month, 3 time, 4 time with seconds
        tickMarkFormatter: (time: Time, type: number) => {
          const w = axisTime(time);
          if (type === 0) return String(w.y);
          if (type === 1) return MONTHS[w.m - 1];
          if (type === 2) return String(w.d);
          return `${two(w.hh)}:${two(w.mm)}${type === 4 ? `:${two(w.s)}` : ''}`;
        },
      },
    });
  }

  // ---------- drawings and indicators (saved per session pane) ----------
  const layout = readLwLayout(state.layoutKey);
  const colors = () => ({ text: pal.text, surface: pal.surface, grid: pal.grid, gain: pal.gain, loss: pal.loss });
  const drawings = createDrawingLayer(
    {
      container,
      before: overlay,
      chart,
      series,
      times: () => (future.length ? candles.map((c) => c.time).concat(future) : candles.map((c) => c.time)),
      candles: () => candles,
      stepSec: () => tfSec(),
      digits: () => digits(),
      pip: () => SYMBOL_MAP[state.symbol]?.pip ?? 1,
      roundPrice: (p) => roundToTick(state.symbol, p),
      colors,
      paneHeight: () => plotBox().h,
      plotWidth: () => chart.timeScale().width(),
      onChange: (all) => {
        layout.drawings = all;
        writeLwLayout(state.layoutKey, layout);
      },
      // the crosshair the layer sets over a drawing fires no crosshair event: the legend follows it here
      onCrosshair: (time) => {
        const c = time === null ? undefined : candles[firstIndexAtOrAfter(time)];
        setLegend(c && c.time === time ? c : candles[candles.length - 1]);
      },
    },
    state.symbol,
    layout.drawings,
  );
  const indicators = createIndicatorLayer(
    {
      chart,
      series,
      container,
      barSec: () => tfSec(),
      plotBox: () => plotBox(),
      legend,
      digits: () => digits(),
      colors,
      onChange: (list) => {
        layout.indicators = list;
        writeLwLayout(state.layoutKey, layout);
      },
      onSettings: (id) => cb.onIndicatorSettings?.(id),
      // the user's Pine scripts (the strategy tester's), run on the candles the replay has shown
      pine: {
        script: (id) => {
          const s = useStore.getState().scripts.find((x) => x.id === id);
          return s ? { name: s.name, code: s.code } : null;
        },
        context: () => ({ symbol: state.symbol, tf: state.timeframe, cursor: state.cursor }),
      },
      futureTimes: () => future,
    },
    layout.indicators,
  );
  // a script edited (here, in the tester or on another device): its indicators run again
  const unsubscribeScripts = useStore.subscribe((s, p) => {
    if (s.scripts !== p.scripts) indicators.refreshPine();
  });
  const nav = createNavButtons({
    container,
    paneBox: () => plotBox(),
    colors: () => ({ surface: pal.surface, text: pal.text, border: pal.grid }),
    actions: lwNavActions(
      chart,
      () => candles.length,
      () => future.length,
      () => resetView(),
    ),
  });

  // ---------- theme ----------
  /** the user's chart colours (theme defaults for what they did not change) */
  const look = () => state.style ?? defaultChartStyle(state.theme);
  function applyTheme() {
    pal = PALETTES[state.theme];
    const st = look();
    const grid = withOpacity(st.gridColor, st.gridOpacity);
    const none = 'rgba(0,0,0,0)';
    chart.applyOptions({
      layout: {
        textColor: st.textColor,
        fontSize: st.fontSize,
        background: st.bgType === 'gradient' ? { type: ColorType.VerticalGradient, topColor: st.bg, bottomColor: st.bg2 } : { type: ColorType.Solid, color: st.bg },
      },
      grid: { vertLines: { visible: st.vertGrid, color: grid }, horzLines: { visible: st.horzGrid, color: grid } },
      rightPriceScale: { borderColor: pal.grid },
      timeScale: { borderColor: pal.grid },
      crosshair: {
        vertLine: { color: st.crosshairColor, labelBackgroundColor: pal.accent },
        horzLine: { color: st.crosshairColor, labelBackgroundColor: pal.accent },
      },
    });
    series.applyOptions({
      upColor: st.body ? st.upColor : none,
      downColor: st.body ? st.downColor : none,
      borderVisible: st.borders,
      borderUpColor: st.borderUpColor,
      borderDownColor: st.borderDownColor,
      wickVisible: st.wick,
      wickUpColor: st.wickUpColor,
      wickDownColor: st.wickDownColor,
    });
    // the legend sits on the chart's background: the theme's text, unless the background is the other way round
    const lightBg = isLightColor(st.bg);
    legend.style.color = lightBg === (state.theme === 'light') ? pal.text : lightBg ? '#131722' : '#e8e6f0';
    nav.applyTheme();
  }

  // ---------- data ----------
  function futureTimes(lastSec: number): { time: UTCTimestamp }[] {
    const sym = SYMBOL_MAP[state.symbol];
    const step = tfSec();
    const out: { time: UTCTimestamp }[] = [];
    let t = lastSec;
    for (let guard = 0; out.length < FUTURE && guard < FUTURE * 4; guard++) {
      t += step;
      if (sym && !sym.weekends && !isTradingDay(sym, dayIndexOf(t * 1000))) continue;
      out.push({ time: t as UTCTimestamp });
    }
    return out;
  }

  function setFuture(lastSec: number) {
    const f = futureTimes(lastSec);
    future = f.map((x) => x.time);
    spacer.setData(f);
  }

  function loadData(force = false) {
    const key = `${state.symbol}:${state.timeframe}:${state.dataVersion}`;
    const lastSec = candles[candles.length - 1]?.time ?? 0;
    const behind = state.cursor < loadedCursor;
    const farJump = state.cursor / 1000 - lastSec > tfSec() * 300;
    const ts = chart.timeScale();
    loadedCursor = state.cursor;

    if (force || key !== loadedKey || behind || farJump || candles.length === 0) {
      const sameSeries = key.split(':').slice(0, 2).join(':') === loadedKey.split(':').slice(0, 2).join(':');
      if (!sameSeries) {
        wanted = HISTORY;
        exhausted = false;
      }
      const view = ts.getVisibleLogicalRange();
      const oldFirst = candles[0]?.time;
      candles = getCandles(state.symbol, state.timeframe, state.cursor, wanted);
      series.applyOptions({ priceFormat: { type: 'price', precision: digits(), minMove: 1 / 10 ** digits() } });
      chart.applyOptions({ timeScale: { secondsVisible: tfSec() < 60 } });
      series.setData(candles.map((c) => ({ ...c, time: c.time as UTCTimestamp })));
      setFuture(candles[candles.length - 1]?.time ?? state.cursor / 1000);
      indicators.setBars(candles);
      if (!sameSeries || !loadedKey || farJump || behind) defaultView();
      else if (view && oldFirst !== undefined) {
        // older candles came in front: keep the same candles in view
        const shift = firstIndexAtOrAfter(oldFirst);
        if (shift > 0) ts.setVisibleLogicalRange({ from: view.from + shift, to: view.to + shift } as LogicalRange);
      }
      loadedKey = key;
      return;
    }

    // incremental: append / update the forming candles, keep the view following the last bar
    const range = ts.getVisibleLogicalRange();
    const prevLast = candles.length - 1;
    const following = range ? range.to >= prevLast - 1 : true;
    const recent = getCandles(state.symbol, state.timeframe, state.cursor, 60);
    for (const c of recent) {
      const last = candles[candles.length - 1];
      if (last && c.time < last.time) continue;
      if (last && c.time === last.time) candles[candles.length - 1] = c;
      else candles.push(c);
      series.update({ ...c, time: c.time as UTCTimestamp });
    }
    const added = candles.length - 1 - prevLast;
    if (added > 0) setFuture(candles[candles.length - 1].time);
    indicators.setBars(candles);
    if (range && added > 0 && following) ts.setVisibleLogicalRange({ from: range.from + added, to: range.to + added } as LogicalRange);
  }

  /** index of the first candle at or after `sec` */
  function firstIndexAtOrAfter(sec: number) {
    let lo = 0;
    let hi = candles.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (candles[mid].time < sec) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  /**
   * Scrolled to the left edge: load the history before the first candle (twice as many candles each
   * time) until the chart reaches `historyFrom`, a year before the session start.
   */
  function extendHistory() {
    if (extending || exhausted || destroyed || !candles.length || wanted >= MAX_HISTORY) return;
    const firstMs = candles[0].time * 1000;
    if (firstMs <= state.historyFrom) return;
    const series0 = `${state.symbol}:${state.timeframe}`;
    const next = Math.min(MAX_HISTORY, wanted * 2);
    const tfMs = TF_MS[state.timeframe];
    // weekends and holidays: ask for half as much time again
    const fromMs = Math.max(state.historyFrom, firstMs - (next - candles.length) * tfMs * 1.5 - DAY_MS);
    const kind = fineKindOf(state.timeframe);
    extending = true;
    void Promise.all([ensureRange([state.symbol], fromMs - DAY_MS, firstMs), kind ? ensureFine(kind, [state.symbol], fromMs, firstMs) : true]).finally(() => {
      extending = false;
      if (destroyed || `${state.symbol}:${state.timeframe}` !== series0) return;
      wanted = next;
      loadData(true);
      // nothing older came: no more history (before the symbol's data, or not downloaded)
      if (candles[0] && candles[0].time * 1000 >= firstMs) exhausted = true;
      drawTrades();
      render();
    });
  }
  chart.timeScale().subscribeVisibleLogicalRangeChange((r) => {
    if (r && r.from < 30) extendHistory();
  });

  /** the starting view: the last 120 candles with room on the right */
  function defaultView() {
    const n = candles.length;
    chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - 120), to: n + 28 });
  }

  /** the navigation bar's reset: candles loaded again, the starting view, every price scale fitted */
  function resetView() {
    if (destroyed) return;
    loadedKey = '';
    loadData();
    setLegend(candles[candles.length - 1]);
    chart.panes().forEach((_, i) => {
      try {
        chart.priceScale('right', i).applyOptions({ autoScale: true });
      } catch {
        /* a pane without a right scale */
      }
    });
    drawTrades();
    render();
  }

  // ---------- legend ----------
  function setLegend(c: Candle | undefined) {
    const sym = SYMBOL_MAP[state.symbol];
    if (!c || !sym) {
      ohlc.textContent = '';
      return;
    }
    const up = c.close >= c.open;
    const col = up ? look().upColor : look().downColor;
    const chg = ((c.close - c.open) / c.open) * 100;
    ohlc.innerHTML =
      `<b style="font-weight:700">${sym.ticker}</b> <span style="opacity:.6">· ${state.timeframe} · BacktestLab</span>&nbsp;&nbsp;` +
      ['O', 'H', 'L', 'C'].map((k, i) => `<span style="opacity:.6">${k}</span><span style="color:${col}">${fmt([c.open, c.high, c.low, c.close][i])}</span>`).join(' ') +
      ` <span style="color:${col}">${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%</span>`;
  }
  chart.subscribeCrosshairMove((p) => {
    const d = p.time !== undefined ? (p.seriesData.get(series) as Candle | undefined) : undefined;
    setLegend(d && 'open' in d ? d : candles[candles.length - 1]);
    indicators.crosshair(p.time !== undefined ? p : null);
  });

  // ---------- trade lines (library price lines) + history markers ----------
  function drawTrades() {
    for (const l of priceLines) series.removePriceLine(l);
    priceLines = [];
    for (const t of state.trades) {
      if (t.status !== 'open' && t.status !== 'pending') continue;
      const pending = t.status === 'pending';
      const entry = lineDrag?.tradeId === t.id && lineDrag.field === 'entry' ? lineDrag.price : t.entry;
      const sl = lineDrag?.tradeId === t.id && lineDrag.field === 'sl' ? lineDrag.price : t.sl;
      const tp = lineDrag?.tradeId === t.id && lineDrag.field === 'tp' ? lineDrag.price : t.tp;
      priceLines.push(
        series.createPriceLine({
          price: entry,
          color: pending ? pal.accent : pal.line,
          lineWidth: 1,
          lineStyle: pending ? LineStyle.Dashed : LineStyle.Solid,
          axisLabelVisible: true,
          title: '',
        }),
        series.createPriceLine({ price: sl, color: pal.loss, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: '' }),
      );
      if (tp > 0) priceLines.push(series.createPriceLine({ price: tp, color: pal.gain, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: '' }));
    }
    // with a spread: Bid (the candles' price) and Ask lines, like TradingView's
    const spread = state.spread ?? 0;
    const last = candles[candles.length - 1]?.close;
    series.applyOptions({ priceLineVisible: !(spread > 0), lastValueVisible: !(spread > 0) });
    if (spread > 0 && last !== undefined) {
      const line = (price: number, color: string, title: string) =>
        series.createPriceLine({ price, color, lineWidth: 1, lineStyle: LineStyle.Solid, axisLabelVisible: true, axisLabelColor: color, axisLabelTextColor: '#fff', title });
      priceLines.push(line(roundToTick(state.symbol, last + spread), BID_ASK.ask, 'Ask'), line(last, BID_ASK.bid, 'Bid'));
    }
    const list: SeriesMarker<Time>[] = [];
    const sym = SYMBOL_MAP[state.symbol];
    const barOf = (t: number) => (sym ? candleTime(sym, state.timeframe, t) : Math.floor(t / TF_MS[state.timeframe]) * TF_MS[state.timeframe]) / 1000;
    const first = candles[0]?.time ?? 0;
    for (const t of state.trades) {
      if (t.status === 'pending' || t.status === 'cancelled') continue;
      if (t.status === 'closed' && !state.showHistory) continue;
      const openSec = barOf(t.openTime);
      if (openSec >= first && t.openTime <= state.cursor)
        list.push({
          time: openSec as UTCTimestamp,
          position: t.side === 'buy' ? 'belowBar' : 'aboveBar',
          shape: t.side === 'buy' ? 'arrowUp' : 'arrowDown',
          color: t.side === 'buy' ? pal.gain : pal.loss,
          size: 1,
        });
      if (t.status === 'closed' && t.closeTime) {
        const closeSec = barOf(t.closeTime - 1);
        if (closeSec >= first)
          list.push({
            time: closeSec as UTCTimestamp,
            position: t.side === 'buy' ? 'aboveBar' : 'belowBar',
            shape: 'circle',
            color: (t.pnl ?? 0) >= 0 ? pal.gain : pal.loss,
            size: 0.6,
            text: `${(t.r ?? 0) >= 0 ? '+' : ''}${(t.r ?? 0).toFixed(1)}R`,
          });
      }
    }
    list.sort((a, b) => (a.time as number) - (b.time as number));
    markers.setMarkers(list);
  }

  // ---------- overlay ----------
  /** the candles' pane (indicator panes sit below it) */
  function plotBox() {
    const ts = chart.timeScale();
    return { w: ts.width(), h: chart.panes()[0]?.getHeight() ?? container.clientHeight - ts.height() };
  }

  const y = (price: number) => series.priceToCoordinate(price);

  function lastBarX(): number | null {
    const last = candles[candles.length - 1];
    if (!last) return null;
    return chart.timeScale().timeToCoordinate(last.time as UTCTimestamp);
  }

  function priceAtY(py: number): number | null {
    const p = series.coordinateToPrice(py);
    return p === null ? null : roundToTick(state.symbol, p as number);
  }

  function startDrag(e: PointerEvent, target: DragTarget) {
    e.preventDefault();
    e.stopPropagation();
    drag = target;
    if (target.kind === 'draft') dragPrices = { ...target.start };
    // a finger: the handle it pressed is redrawn at every move, so its moves are sent to the container
    const release = holdPointer(container, e);
    const move = (ev: PointerEvent) => onDrag(ev);
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      release();
      finishDrag();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  function onDrag(e: PointerEvent) {
    if (!drag) return;
    const rect = container.getBoundingClientRect();
    const py = e.clientY - rect.top;
    const price = priceAtY(py);
    if (price === null) return;
    if (drag.kind === 'draft') {
      const s = drag.start;
      if (drag.field === 'all') {
        const startPrice = priceAtY(drag.startY);
        if (startPrice === null) return;
        const d = price - startPrice;
        dragPrices = { entry: roundToTick(state.symbol, s.entry + d), sl: roundToTick(state.symbol, s.sl + d), tp: roundToTick(state.symbol, s.tp + d) };
      } else {
        const cur = dragPrices ?? s;
        const dir = dirOf(state.draft?.side ?? 'buy');
        const tick = 10 ** -digits();
        let p = price;
        // the stop stays on the losing side of the entry and the target on the winning side
        if (drag.field === 'sl' && dir * (cur.entry - p) <= 0) p = cur.entry - dir * tick;
        if (drag.field === 'tp' && dir * (p - cur.entry) <= 0) p = cur.entry + dir * tick;
        if (drag.field === 'entry') {
          if (dir * (p - cur.sl) <= 0) p = cur.sl + dir * tick;
          if (dir * (cur.tp - p) <= 0) p = cur.tp - dir * tick;
        }
        dragPrices = { ...cur, [drag.field]: roundToTick(state.symbol, p) };
      }
      cb.onDraftChange(dragPrices);
    } else {
      lineDrag = { tradeId: drag.tradeId, field: drag.field, price };
      drawTrades();
    }
    render();
  }

  function finishDrag() {
    if (drag?.kind === 'line' && lineDrag) cb.onLineMove(lineDrag.tradeId, lineDrag.field, lineDrag.price);
    if (drag?.kind === 'draft' && dragPrices) cb.onDraftChange(dragPrices);
    drag = null;
    dragPrices = null;
    lineDrag = null;
    drawTrades();
    render();
  }

  function draftGeometry(d: DraftOrder) {
    const prices = dragPrices ?? { entry: d.entry, sl: d.sl, tp: d.tp };
    const { w } = plotBox();
    const lx = lastBarX();
    const x0 = Math.max(0, Math.min(w - 160, (lx ?? w * 0.7) + 6));
    const width = Math.max(150, Math.min(300, w - x0 - 8));
    return { prices, x0, width, ye: y(prices.entry), ys: y(prices.sl), yt: y(prices.tp) };
  }

  function chip(text: string, bg: string, fg = '#fff') {
    const c = el('div', {
      position: 'absolute',
      padding: '1px 6px',
      borderRadius: '4px',
      background: bg,
      color: fg,
      fontSize: '11px',
      fontWeight: '600',
      whiteSpace: 'nowrap',
      lineHeight: '18px',
      fontVariantNumeric: 'tabular-nums',
    });
    c.textContent = text;
    return c;
  }

  function handleBar(top: number, left: number, width: number, color: string, onDown: (e: PointerEvent) => void, title: string, field: string) {
    // a finger gets a taller strip to grab (the line itself stays 2 px)
    const half = TOUCH ? 16 : 7;
    const dot = TOUCH ? 16 : 12;
    const h = el('div', { position: 'absolute', left: `${left}px`, top: `${top - half}px`, width: `${width}px`, height: `${half * 2}px`, cursor: 'ns-resize', pointerEvents: 'auto' });
    h.title = title;
    h.dataset.draftHandle = field;
    const line = el('div', { position: 'absolute', left: '0', right: '0', top: `${half - 1}px`, height: '2px', background: color });
    h.append(line);
    for (const side of ['left', 'right'] as const) {
      h.append(
        el('div', {
          position: 'absolute',
          [side]: `-${dot / 2}px`,
          top: `${half - dot / 2}px`,
          width: `${dot}px`,
          height: `${dot}px`,
          borderRadius: '50%',
          background: '#fff',
          border: `2px solid ${color}`,
          boxSizing: 'border-box',
          boxShadow: '0 1px 3px rgba(0,0,0,.35)',
        }),
      );
    }
    h.addEventListener('pointerdown', onDown);
    return h;
  }

  function renderDraft(frag: DocumentFragment) {
    const d = state.draft;
    if (!d) return;
    const g = draftGeometry(d);
    if (g.ye === null || g.ys === null || g.yt === null) return;
    const { x0, width, ye, ys, yt, prices } = g;
    const sym = SYMBOL_MAP[state.symbol];
    const pip = sym?.pip ?? 1;
    const profit = el('div', {
      position: 'absolute',
      left: `${x0}px`,
      width: `${width}px`,
      top: `${Math.min(ye, yt)}px`,
      height: `${Math.abs(yt - ye)}px`,
      background: 'rgba(38,194,129,0.18)',
      pointerEvents: 'auto',
      cursor: 'move',
    });
    const loss = el('div', {
      position: 'absolute',
      left: `${x0}px`,
      width: `${width}px`,
      top: `${Math.min(ye, ys)}px`,
      height: `${Math.abs(ys - ye)}px`,
      background: 'rgba(242,84,102,0.18)',
      pointerEvents: 'auto',
      cursor: 'move',
    });
    const start = { entry: d.entry, sl: d.sl, tp: d.tp };
    for (const box of [profit, loss])
      box.addEventListener('pointerdown', (e) => startDrag(e, { kind: 'draft', field: 'all', startY: e.clientY - container.getBoundingClientRect().top, start }));
    frag.append(profit, loss);

    const dir = dirOf(d.side);
    const tpDist = (prices.tp - prices.entry) * dir;
    const slDist = (prices.entry - prices.sl) * dir;
    const tpLabel = chip(`Target: ${(tpDist / pip).toFixed(1)} pips (${((tpDist / prices.entry) * 100).toFixed(2)}%)  ${money(d.rewardUsd)}`, pal.gain);
    tpLabel.style.left = `${x0 + width / 2}px`;
    tpLabel.style.transform = 'translateX(-50%)';
    tpLabel.style.top = `${(dir > 0 ? Math.min(yt, ye) : Math.max(yt, ye)) + (dir > 0 ? -22 : 4)}px`;
    const slLabel = chip(`Stop: ${(slDist / pip).toFixed(1)} pips (${((slDist / prices.entry) * 100).toFixed(2)}%)  ${money(-d.riskUsd)}`, pal.loss);
    slLabel.style.left = `${x0 + width / 2}px`;
    slLabel.style.transform = 'translateX(-50%)';
    slLabel.style.top = `${(dir > 0 ? Math.max(ys, ye) : Math.min(ys, ye)) + (dir > 0 ? 4 : -22)}px`;
    const mid = chip(`${orderTitleEn(d.side, d.type)} · ${d.lots} lots · R:R ${d.rr.toFixed(2)}`, pal.surface, pal.text);
    mid.style.border = `1px solid ${pal.grid}`;
    mid.style.left = `${x0 + width / 2}px`;
    mid.style.transform = 'translate(-50%, -50%)';
    mid.style.top = `${ye}px`;
    mid.style.pointerEvents = 'none';
    frag.append(
      handleBar(yt, x0, width, pal.gain, (e) => startDrag(e, { kind: 'draft', field: 'tp', startY: 0, start }), 'حد سود (TP): برای جابه‌جایی بکشید', 'tp'),
      handleBar(ys, x0, width, pal.loss, (e) => startDrag(e, { kind: 'draft', field: 'sl', startY: 0, start }), 'حد ضرر (SL): برای جابه‌جایی بکشید', 'sl'),
      handleBar(ye, x0, width, pal.line, (e) => startDrag(e, { kind: 'draft', field: 'entry', startY: 0, start }), 'قیمت ورود: برای سفارش لیمیت یا استاپ بکشید', 'entry'),
      tpLabel,
      slLabel,
      mid,
    );
  }

  function renderTradeChips(frag: DocumentFragment) {
    const price = candles[candles.length - 1]?.close ?? 0;
    for (const t of state.trades) {
      if (t.status !== 'open' && t.status !== 'pending') continue;
      const cur = (field: 'entry' | 'sl' | 'tp') => (lineDrag?.tradeId === t.id && lineDrag.field === field ? lineDrag.price : t[field]);
      const right = 8;
      const ye = y(cur('entry'));
      if (ye !== null) {
        const pnl = openPnl(t, price);
        const box = el('div', {
          position: 'absolute',
          top: `${ye - (TOUCH ? 15 : 10)}px`,
          minHeight: TOUCH ? '30px' : '',
          display: 'flex',
          alignItems: 'stretch',
          pointerEvents: 'auto',
          borderRadius: '4px',
          overflow: 'hidden',
          border: `1px solid ${t.status === 'pending' ? pal.accent : pal.line}`,
          fontSize: '11px',
          fontWeight: '600',
          background: pal.surface,
          color: pal.text,
          fontVariantNumeric: 'tabular-nums',
        });
        box.style.right = `${chart.priceScale('right').width() + right}px`;
        const sideTag = el('span', { padding: '1px 6px', background: t.side === 'buy' ? pal.gain : pal.loss, color: '#fff' });
        sideTag.textContent = t.status === 'pending' ? orderTitleEn(t.side, t.orderType).toUpperCase() : t.side.toUpperCase();
        const qty = el('span', { padding: '1px 6px', borderInlineEnd: `1px solid ${pal.grid}` });
        qty.textContent = `${t.lots}`;
        box.append(sideTag, qty);
        if (t.status === 'open') {
          const pl = el('span', { padding: '1px 6px', color: pnl >= 0 ? pal.gain : pal.loss });
          pl.textContent = money(pnl);
          box.append(pl);
        } else {
          box.style.cursor = 'ns-resize';
          box.title = 'برای جابه‌جایی قیمت ورود بکشید';
          box.addEventListener('pointerdown', (e) => {
            if ((e.target as HTMLElement).dataset.close) return;
            startDrag(e, { kind: 'line', tradeId: t.id, field: 'entry' });
          });
        }
        const x = el('button', {
          padding: '0 6px',
          background: 'transparent',
          color: pal.text,
          border: 'none',
          borderInlineStart: `1px solid ${pal.grid}`,
          cursor: 'pointer',
          font: 'inherit',
        });
        x.textContent = '✕';
        x.dataset.close = '1';
        x.title = t.status === 'open' ? 'بستن کامل یا بخشی از پوزیشن' : 'لغو سفارش';
        x.setAttribute('aria-label', x.title);
        x.addEventListener('pointerdown', (e) => e.stopPropagation());
        x.addEventListener('click', (e) => {
          e.stopPropagation();
          cb.onLineClose(t.id);
        });
        box.append(x);
        frag.append(box);
      }
      for (const field of ['sl', 'tp'] as const) {
        const p = cur(field);
        if (field === 'tp' && !(p > 0)) continue;
        const py = y(p);
        if (py === null) continue;
        const usd = (p - t.entry) * dirOf(t.side) * t.pointValue * t.lots - commissionFor(t, t.lots);
        const c = chip(`${field.toUpperCase()}  ${money(usd)}`, field === 'sl' ? pal.loss : pal.gain);
        c.style.right = `${chart.priceScale('right').width() + 8}px`;
        c.style.top = `${py - (TOUCH ? 15 : 10)}px`;
        if (TOUCH) c.style.padding = '6px 9px';
        c.style.pointerEvents = 'auto';
        c.style.cursor = 'ns-resize';
        c.title = field === 'sl' ? 'برای جابه‌جایی حد ضرر بکشید' : 'برای جابه‌جایی حد سود بکشید';
        c.addEventListener('pointerdown', (e) => startDrag(e, { kind: 'line', tradeId: t.id, field }));
        frag.append(c);
      }
    }
  }

  function showNewsCard(anchor: HTMLElement, events: NewsEvent[]) {
    hideNewsCard();
    const card = el('div', {
      position: 'absolute',
      zIndex: '10',
      minWidth: '220px',
      maxWidth: '300px',
      padding: '8px 10px',
      borderRadius: '10px',
      background: pal.tooltipBg,
      border: `1px solid ${pal.tooltipBorder}`,
      color: pal.text,
      fontSize: '12px',
      direction: 'rtl',
      boxShadow: '0 12px 30px -10px rgba(0,0,0,.5)',
    });
    for (const ev of events) {
      const row = el('div', { padding: '3px 0' });
      const past = ev.time <= state.cursor;
      row.innerHTML =
        `<div style="display:flex;gap:6px;align-items:center"><span style="width:8px;height:8px;border-radius:2px;background:${IMPACT_COLOR[ev.impact]}"></span>` +
        `<b>${ev.currency}</b><span style="opacity:.7">${fmtClock(ev.time, chartTz())} ${tzName(chartTz())} · ${IMPACT_LABEL[ev.impact]}</span></div>` +
        `<div>${newsTitleFa(ev.title)}</div>` +
        (ev.forecast || ev.previous || ev.actual
          ? `<div style="opacity:.75;direction:ltr;text-align:right">A: ${past ? (ev.actual ?? '—') : '—'} · F: ${ev.forecast ?? '—'} · P: ${ev.previous ?? '—'}</div>`
          : '');
      card.append(row);
    }
    const r = anchor.getBoundingClientRect();
    const cr = container.getBoundingClientRect();
    const or = overlay.getBoundingClientRect();
    card.style.left = `${Math.max(4, Math.min(cr.width - 304, r.left - cr.left - 110))}px`;
    card.style.bottom = `${or.bottom - r.top + 6}px`;
    overlay.append(card);
    hoverCard = card;
  }
  function hideNewsCard() {
    hoverCard?.remove();
    hoverCard = null;
  }

  function renderNews(frag: DocumentFragment) {
    if (!state.news.length) return;
    const ts = chart.timeScale();
    const { h, w } = plotBox();
    const sym = SYMBOL_MAP[state.symbol];
    const step = TF_MS[state.timeframe];
    const groups = new Map<number, NewsEvent[]>();
    for (const ev of state.news) {
      const b = sym ? candleTime(sym, state.timeframe, ev.time) : Math.floor(ev.time / step) * step;
      if (!groups.has(b)) groups.set(b, []);
      groups.get(b)!.push(ev);
    }
    const order = ['high', 'medium', 'low', 'holiday'];
    for (const [bucket, events] of groups) {
      const x = ts.timeToCoordinate((bucket / 1000) as UTCTimestamp);
      if (x === null || x < 0 || x > w) continue;
      const top = events.sort((a, b) => order.indexOf(a.impact) - order.indexOf(b.impact))[0];
      const future = events.every((e) => e.time > state.cursor);
      if (future) {
        frag.append(el('div', { position: 'absolute', left: `${x}px`, top: '0', height: `${h}px`, borderLeft: `1px dashed ${IMPACT_COLOR[top.impact]}`, opacity: '0.7' }));
      }
      const flag = el('div', {
        position: 'absolute',
        left: `${x - 9}px`,
        top: `${h - 22}px`,
        width: '18px',
        height: '18px',
        borderRadius: '50%',
        background: IMPACT_COLOR[top.impact],
        color: '#111',
        fontSize: '8px',
        fontWeight: '800',
        display: 'grid',
        placeItems: 'center',
        pointerEvents: 'auto',
        cursor: 'pointer',
        boxShadow: `0 0 0 2px ${pal.bg}`,
        opacity: future ? '0.85' : '1',
      });
      flag.textContent = top.currency.slice(0, 2);
      flag.setAttribute('role', 'button');
      flag.setAttribute('aria-label', `${top.currency} ${newsTitleFa(top.title)}`);
      flag.addEventListener('pointerenter', () => showNewsCard(flag, events));
      flag.addEventListener('pointerleave', hideNewsCard);
      flag.addEventListener('click', () => cb.onNewsClick?.(top));
      frag.append(flag);
    }
  }

  let lastSig = '';
  function signature() {
    const ts = chart.timeScale();
    const r = ts.getVisibleLogicalRange();
    const ps = series.priceToCoordinate(candles[candles.length - 1]?.close ?? 0);
    return `${r?.from.toFixed(3)}|${r?.to.toFixed(3)}|${ps}|${container.clientWidth}x${container.clientHeight}|${ts.width()}|${plotBox().h}|${chart.panes().length}`;
  }

  /** the position tool's prices on the price axis */
  function syncDraftLines() {
    for (const l of draftLines) series.removePriceLine(l);
    draftLines = [];
    const d = state.draft;
    if (!d) return;
    const p = dragPrices ?? { entry: d.entry, sl: d.sl, tp: d.tp };
    const line = (price: number, color: string, title: string) =>
      series.createPriceLine({ price, color, lineVisible: false, axisLabelVisible: true, axisLabelColor: color, axisLabelTextColor: '#fff', title, lineWidth: 1 });
    draftLines.push(line(p.tp, pal.gain, 'TP'), line(p.sl, pal.loss, 'SL'), line(p.entry, pal.accent, ''));
  }

  /** a new position tool gets room right of the last candle */
  function makeRoom() {
    const ts = chart.timeScale();
    const lx = lastBarX();
    const { w } = plotBox();
    const range = ts.getVisibleLogicalRange();
    const spacing = ts.options().barSpacing;
    const need = Math.min(320, w * 0.4);
    if (lx === null || !range || lx < w - need) return;
    const shift = Math.ceil((lx - (w - need)) / spacing);
    ts.setVisibleLogicalRange({ from: range.from + shift, to: range.to + shift } as LogicalRange);
  }

  function render() {
    if (destroyed) return;
    syncDraftLines();
    // the overlay covers the candles' pane only (indicator panes sit below it)
    overlay.style.bottom = 'auto';
    overlay.style.height = `${plotBox().h}px`;
    const keepCard = hoverCard;
    overlay.replaceChildren();
    const frag = document.createDocumentFragment();
    renderNews(frag);
    renderTradeChips(frag);
    renderDraft(frag);
    overlay.append(frag);
    if (keepCard) overlay.append(keepCard);
    drawings.render();
    indicators.place();
    nav.place();
    lastSig = signature();
  }

  // re-place the overlay whenever the view moves (scroll, zoom, price-scale drag, resize)
  let raf = 0;
  const loop = () => {
    if (destroyed) return;
    if (!drag && signature() !== lastSig) render();
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);

  // ---------- screenshot ----------
  async function screenshot(): Promise<string | null> {
    try {
      const shot = chart.takeScreenshot();
      const scale = Math.min(1, 1280 / shot.width);
      const out = document.createElement('canvas');
      out.width = Math.round(shot.width * scale);
      out.height = Math.round(shot.height * scale);
      const ctx = out.getContext('2d')!;
      ctx.fillStyle = look().bg;
      ctx.fillRect(0, 0, out.width, out.height);
      ctx.drawImage(shot, 0, 0, out.width, out.height);
      // the canvas has the candles; add the drawings, the position tool and trade lines from the overlays
      const dpr = shot.width / Math.max(1, container.clientWidth);
      ctx.scale(scale * dpr, scale * dpr);
      const art = await drawings.image();
      if (art) ctx.drawImage(art, 0, 0);
      const d = state.draft;
      if (d) {
        const g = draftGeometry(d);
        if (g.ye !== null && g.ys !== null && g.yt !== null) {
          ctx.fillStyle = 'rgba(38,194,129,0.22)';
          ctx.fillRect(g.x0, Math.min(g.ye, g.yt), g.width, Math.abs(g.yt - g.ye));
          ctx.fillStyle = 'rgba(242,84,102,0.22)';
          ctx.fillRect(g.x0, Math.min(g.ye, g.ys), g.width, Math.abs(g.ys - g.ye));
          for (const [yy, c] of [
            [g.ye, pal.line],
            [g.ys, pal.loss],
            [g.yt, pal.gain],
          ] as const) {
            ctx.fillStyle = c;
            ctx.fillRect(g.x0, yy - 1, g.width, 2);
          }
          ctx.font = '600 11px sans-serif';
          ctx.fillStyle = pal.text;
          ctx.fillText(`${orderTitleEn(d.side, d.type)}  R:R ${d.rr.toFixed(2)}`, g.x0 + 6, g.ye - 6);
        }
      }
      for (const t of state.trades) {
        if (t.status !== 'open' && t.status !== 'pending') continue;
        ctx.font = '600 11px sans-serif';
        for (const [p, c, label] of [
          [t.entry, pal.line, t.side.toUpperCase()],
          [t.sl, pal.loss, 'SL'],
          [t.tp, pal.gain, 'TP'],
        ] as const) {
          const yy = y(p);
          if (yy === null) continue;
          ctx.fillStyle = c;
          ctx.fillText(label, plotBox().w - 40, yy - 4);
        }
      }
      return out.toDataURL('image/jpeg', 0.85);
    } catch {
      return null;
    }
  }

  // ---------- lifecycle ----------
  function update(next: EngineState) {
    const prev = state;
    state = next;
    if (prev.symbol !== next.symbol) drawings.setSymbol(next.symbol);
    const draftOpened = !!next.draft && (!prev.draft || prev.symbol !== next.symbol);
    if (prev.theme !== next.theme || prev.style !== next.style || !loadedKey) applyTheme();
    if (prev.timezone !== next.timezone || prev.timeframe !== next.timeframe || !loadedKey) applyTimeFormat();
    if (!loadedKey || prev.symbol !== next.symbol || prev.timeframe !== next.timeframe || prev.cursor !== next.cursor || prev.dataVersion !== next.dataVersion) {
      loadData();
      setLegend(candles[candles.length - 1]);
    }
    if (!drag) drawTrades();
    if (draftOpened) makeRoom();
    render();
  }

  // ---------- rewind: pick a candle ----------
  /**
   * Like TradingView's «Select bar»: a line on the candle under the pointer and the candles after it
   * dimmed; a click picks it. The chart still scrolls and zooms while picking. Red where the candle
   * can't be picked (before the session's start, or the last one on the chart).
   */
  function pickTime(opts: PickOptions) {
    const line = el('div', { position: 'absolute', top: '0', width: '0', borderLeft: '2px dashed #2962ff', display: 'none', zIndex: '4' });
    const shade = el('div', { position: 'absolute', top: '0', right: '0', background: 'rgba(110,110,130,0.2)', display: 'none', zIndex: '4' });
    overlay.append(shade, line);
    const prevCursor = chartEl.style.cursor;
    let hover: { open: number; ok: boolean } | null = null;
    const candleAt = (time: Time | undefined) => {
      if (typeof time !== 'number') return null;
      const i = firstIndexAtOrAfter(time);
      return candles[i]?.time === time ? candles[i] : null;
    };
    const allowed = (open: number) => open + TF_MS[state.timeframe] > opts.min && open + TF_MS[state.timeframe] < opts.max;
    const move = (p: MouseEventParams<Time>) => {
      const c = candleAt(p.time);
      const x = c ? chart.timeScale().timeToCoordinate(c.time as UTCTimestamp) : null;
      if (!c || x === null || !p.point) {
        hover = null;
        line.style.display = shade.style.display = 'none';
        chartEl.style.cursor = prevCursor;
        return;
      }
      const ok = allowed(c.time * 1000);
      hover = { open: c.time * 1000, ok };
      const { w, h } = plotBox();
      const half = (chart.timeScale().options().barSpacing ?? 6) / 2;
      Object.assign(line.style, { display: 'block', left: `${x - 1}px`, height: `${h}px`, borderLeftColor: ok ? '#2962ff' : '#f23645' });
      Object.assign(shade.style, { display: ok ? 'block' : 'none', left: `${x + half}px`, width: `${Math.max(0, w - x - half)}px`, height: `${h}px` });
      chartEl.style.cursor = ok ? 'pointer' : 'not-allowed';
    };
    const click = () => {
      if (hover?.ok) opts.onPick(hover.open);
    };
    chart.subscribeCrosshairMove(move);
    chart.subscribeClick(click);
    return () => {
      chart.unsubscribeCrosshairMove(move);
      chart.unsubscribeClick(click);
      line.remove();
      shade.remove();
      chartEl.style.cursor = prevCursor;
    };
  }

  applyTheme();
  update(initial);

  return {
    kind: 'lightweight',
    update,
    screenshot,
    pickTime,
    drawings,
    indicators,
    destroy() {
      destroyed = true;
      cancelAnimationFrame(raf);
      container.removeEventListener('pointerdown', activate);
      nav.destroy();
      drawings.destroy();
      unsubscribeScripts();
      indicators.destroy();
      chart.remove();
      container.replaceChildren();
    },
  };
}

/** Trades on the pane's symbol that should appear on the chart. */
export const tradesForChart = (trades: Trade[], symbol: string) => trades.filter((t) => t.symbol === symbol && t.status !== 'cancelled');
