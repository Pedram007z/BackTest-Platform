import type { DayKey } from './calendar';
import type { Timeframe } from './market';

export interface UserProfile {
  name: string;
  phone?: string;
  avatar?: string; // data URL
  plan: {
    id?: string;
    name: string;
    startedAt: DayKey;
    endsAt: DayKey;
  };
  /** Last day of the automatic strategy testing add-on (none: not bought). */
  autoTestEndsAt?: DayKey;
}

export interface Strategy {
  id: string;
  name: string;
  description: string;
  createdAt: number;
}

/** A Pine Script the user wrote or copied (the strategy tester's editor). */
export interface PineScript {
  id: string;
  name: string;
  code: string;
  createdAt: number;
  updatedAt: number;
  /** values the user set in the script's settings, by input title */
  inputs?: Record<string, unknown>;
  /** the tester's properties set for this script (capital, order size, commission, …) */
  settings?: Record<string, unknown>;
  /** last tester choices */
  symbol?: string;
  timeframe?: string;
}

export interface ChecklistItem {
  id: string;
  text: string;
  required: boolean;
}

export interface Checklist {
  id: string;
  name: string;
  items: ChecklistItem[];
  createdAt: number;
}

/** One chart in the replay layout. */
export interface ChartPane {
  symbol: string;
  timeframe: Timeframe;
}

export type LayoutId = '1' | '2v' | '2h' | '3' | '4';

export interface Session {
  id: string;
  name: string;
  balance: number;
  symbols: string[];
  startDate: DayKey;
  endDate: DayKey;
  strategyId?: string;
  checklistId?: string;
  /** Free-form notes written on the session page. */
  notes?: string;
  /** Replay position in market time (UTC ms). */
  cursor: number;
  timeframe: Timeframe;
  activeSymbol: string;
  /** Multi-chart layout on the chart page. */
  layout?: LayoutId;
  panes?: ChartPane[];
  createdAt: number;
  lastOpenedAt?: number;
  /** Trading costs per symbol, set when the session is made (none: no spread, no commission). */
  costs?: Record<string, SymbolCosts>;
  /** Where a rewind can go back to: one per replay position where the trader placed, changed, closed or cancelled an order (see the store's `rewind`). */
  checkpoints?: ReplayCheckpoint[];
  /** A phase of a prop challenge account (lib/prop): its rules apply, rewinding is off. */
  propId?: string;
  /**
   * The order history that sessions saved by the site's earlier version carry instead of checkpoints:
   * `{ tradeId, time, before }` per change, `before` being the whole trade before it (null: the change
   * created it). A rewind with no checkpoint at or before its target rebuilds the trades from it
   * (lib/rewind); kept as it is saved, trimmed to the entries up to the cursor by such a rewind.
   */
  rewindActions?: unknown;
  /** In a session with that old history: its live trades just before this version's first order action there (lib/rewind `legacyBaseFor`). */
  legacyBase?: ReplayCheckpoint;
}

/**
 * The session's trades right after an order action, at a replay position: the open and pending
 * orders and the closed ones whose ideal-R follow-up still runs. The rest can't change any more.
 * A rewind takes the last one before its target and replays the bars from there.
 */
export interface ReplayCheckpoint {
  cursor: number;
  live: Trade[];
}

/** A symbol's trading costs in a session. */
export interface SymbolCosts {
  /** Ask − bid, in the symbol's pips (its `pip` size). */
  spreadPips: number;
  /** USD per 1.0 lot, round turn (charged as each part of a position closes). */
  commissionPerLot: number;
}

export type Side = 'buy' | 'sell';
export type OrderType = 'market' | 'limit' | 'stop';
export type TradeStatus = 'pending' | 'open' | 'closed' | 'cancelled';
/** 'prop': closed when a prop challenge rule was broken (lib/prop). */
export type CloseReason = 'tp' | 'sl' | 'manual' | 'session_end' | 'prop';

export interface PartialClose {
  /** Market time (UTC ms). */
  time: number;
  price: number;
  lots: number;
  /** USD after commission. */
  pnl: number;
  /** USD commission charged on these lots. */
  commission?: number;
}

/** What the trader saved in the journal window for a trade. */
export interface JournalEntry {
  /** JPEG data URLs of chart screenshots. */
  screenshots: string[];
  checklistId?: string;
  /** Checklist item ids that were ticked. */
  checked: string[];
  /** 0–100 */
  confidence: number;
  /** 0–5 stars */
  rating: number;
  notes: string;
  tags: string[];
  updatedAt: number;
}

export interface Trade {
  id: string;
  sessionId: string;
  strategyId?: string;
  symbol: string;
  side: Side;
  orderType: OrderType;
  status: TradeStatus;
  /** Requested price for pending orders, fill price once open. */
  entry: number;
  sl: number;
  tp: number;
  /** Position size still open (lots). */
  lots: number;
  /** Size when the position was opened (lots). */
  initialLots: number;
  /** USD gained or lost per 1.0 price move for one lot. */
  pointValue: number;
  /** Dollar amount risked on the full position (1R). */
  risk: number;
  riskPct: number;
  /**
   * Ask − bid in price units, fixed when the order was placed. Charts and bars are bid prices: buys fill
   * on the ask and sell positions close on it. None: no spread (trades from before spreads existed).
   */
  spread?: number;
  /** USD per 1.0 lot, round turn, fixed when the order was placed. */
  commissionPerLot?: number;
  /** USD commission charged so far. */
  commission?: number;
  /** Market time the order was placed. */
  placedTime: number;
  /** Market time the position opened (filled). */
  openTime: number;
  closeTime?: number;
  /** Average close price over every partial and the final close. */
  exit?: number;
  partials: PartialClose[];
  /** Realised R multiple and dollars over the whole position. */
  r?: number;
  pnl?: number;
  /** Best price reached while the position was open (high for buys, low for sells). */
  bestPrice?: number;
  /** Largest R the position reached while open. */
  maxR?: number;
  /** Largest R price reached from entry before the original stop would have been hit (5 trading days at most). */
  idealR?: number;
  /** The ideal-RR follow-up is finished. */
  idealDone?: boolean;
  closeReason?: CloseReason;
  /** Wall-clock time the trade was placed / closed. */
  executedAt: number;
  closedAt?: number;
  journal?: JournalEntry;
}

/** A saved "Go To" target on the chart page. */
export interface GoToPreset {
  id: string;
  name: string;
  /** "HH:MM" wall time in `tz`. */
  time: string;
  tz: string;
  favorite?: boolean;
  builtin?: boolean;
}

export type Impact = 'high' | 'medium' | 'low' | 'holiday';

export interface NewsFilters {
  currencies: string[];
  showPast: boolean;
  showFuture: boolean;
  impacts: Impact[];
}
