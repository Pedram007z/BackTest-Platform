# BackTest Platform (بک‌تست‌لب)

A Persian (Farsi), right-to-left trading backtesting platform: landing page, phone sign-in, user dashboard, chart replay, analytics, journal and an admin panel, with an API server for Iranian SMS providers and payment gateways. Charts keep their original left-to-right layout.

**Stack:** React 18 · TypeScript · Vite · Tailwind CSS · Recharts · lightweight-charts / TradingView Advanced Charts · Zustand · Vazirmatn font
**API server** (`server/`): Node.js + TypeScript with no runtime dependencies: phone sign-in over Iranian SMS services, Iranian payment gateways, the ForexFactory calendar, real market data and the admin API.

## Run it

The app runs on its own in **demo mode** (everything simulated in the browser), or against the **API server**.

```bash
cd BackTest-Platform
npm install
npm run dev            # demo mode: http://localhost:5173
npm run build          # production build in dist/
npm run build:artifact # one self-contained HTML file in dist-artifact/
```

With the API server:

```bash
cd BackTest-Platform/server
npm install
echo ADMIN_PHONES=09121234567 > .env   # your number
npm run dev                            # API on http://localhost:8787

cd ..
VITE_API_URL=http://localhost:8787 npm run dev
```

Sign in with a number from `ADMIN_PHONES` to become admin. While real SMS sending is off (the default), the code is
printed in the server console and shown on the sign-in page in development. Admins can also sign in with a username
and password on the admin sign-in page, whose address is secret: `/k/<ADMIN_LOGIN_KEY>`; the site never links to it and the server answers "not found" without the key (`ADMIN_USERNAME` + `ADMIN_PASSWORD_HASH` from `node server/dist/server.mjs
hash-password`, or set in the admin panel's settings). Then open **پنل مدیریت** (`/admin`)
to add your SMS provider's key and your payment gateways' merchant ids.

## Pages

Plain addresses (`site.ir/dashboard`, no `#`); every link and page change loads the new page from the
server (a full page load). The web server must answer every address with `index.html` (see
`deploy/nginx-site.conf`); old `/#/…` links are moved to the plain address when the page opens. The
single-file preview build (`npm run build:artifact`) keeps routing in memory.

| Route | Page | What works |
|---|---|---|
| `/` | صفحه‌ی اصلی (Landing) | Hero with a self-playing candle replay and a sample trade, product facts, features, a dashboard preview, how it works, markets, pricing with a monthly/yearly switch, FAQ, the newest blog posts (with the API server), final call to action, footer. Every "start" button opens the dashboard (or sign-up) |
| `/blog` | بلاگ | Rendered by the API server (see Blog below), not by the app |
| `/dashboard` | داشبورد (Dashboard) | Name and today's Jalali date, practice streak, time invested, historical time replayed, time invested by day, trades taken with the buy/sell ratio bar, overall win rate, win rate by day, trades by symbol, recent sessions with pagination, new-session modal |
| `/sessions` | جلسات (Sessions) | Search, filter by status and strategy, sort, edit, delete |
| `/strategies` | استراتژی‌ها (Strategies) | "Create new strategy" box → name + description modal; each card shows total trades, win rate, average RR, net P&L and an equity chart |
| `/strategy-tester` | تست خودکار (Pine) | A Pine Script editor and Strategy Tester, as on TradingView (see **Pine Script and the strategy tester** below): write or paste a script, pick a symbol, timeframe and date range, run it on the platform's market data. Indicators show their plots on the chart; strategies also show an overview with the equity curve, a performance summary (all / long / short), the list of trades (CSV export), monthly returns and logs. Strategy results need the paid auto-test add-on |
| `/prop` | چالش پراپ (Prop challenge) | The prop challenge simulator (see **Prop challenge simulator** below): the user's practice prop accounts with their progress, the partner firm's offer, and how it works |
| `/prop/new` | خرید آزمایشی | A free "purchase": account size, program (one or two phases, the partner firm's rules, or custom), each rule on or off with its value, symbols, a random or chosen start day |
| `/prop/:id` | حساب پراپ | The account's phases, figures against each rule, balance curve with the target and the overall limit, trading days; the next phase; the printable report card once it is over |
| `/checklists` | چک‌لیست‌ها (Checklists) | Centered "create" button → modal with name, add/delete items, and a "required?" switch per item; edit, duplicate, delete |
| `/journal` | ژورنال (Journal) | Every trade, filterable by session, strategy, symbol and result, with notes per trade |
| `/analytics` | آنالیز (Analytics) | Net P&L, profit factor, expectancy, max drawdown, cumulative P&L, P&L by symbol, win rate by weekday, long vs short |
| `/settings` | تنظیمات حساب (Account) | Name, profile picture upload, subscription renewal, theme, clear data or restore the sample data |
| `/login` | ورود / ثبت‌نام | Phone number → SMS code (5 digits by default); new numbers also give their name. Candlestick chart on the left half |
| `/billing` | اشتراک و پرداخت | Plans, the auto-test add-on (with the plan, alone for a running paid plan, or none), discount codes (on the whole order), payment method (a bank gateway or card to card), payment history; the bank sends the user back here with the result. `?addon=1` (from the tester's lock) picks the add-on |
| `/billing/card` | پرداخت کارت به کارت | The card, its holder's name and the exact amount in rial (with this payment's own last three digits), a countdown, and «واریز کردم» (I have paid) |
| `/support` | پشتیبانی | Tickets with replies from the admins |
| `/k/<key>` | ورود به پنل مدیریت | The admin sign-in page (username and password) at a secret address: the key is `ADMIN_LOGIN_KEY` on the server (make-admin.sh sets it), checked by the server before the page shows. Any other key, `/admin` while signed out, and the old `/admin/login` lead to the home page |
| `/admin/*` | پنل مدیریت | Overview, users (search, change a user's mobile number, ban, plan changes, admin role, last IP), users' backtests (each user's sessions, analytics, equity curve, open positions, pending orders and closed trades with entry and exit prices and times; delete a session), sign-ins and sign-outs with IP address and device (sign a user out of one device or all), announcements (a popup with a picture or video on the website and/or the dashboard), blog (posts in Markdown with a toolbar and preview, cover picture, address, search-result title and description, tags, scheduled publishing, an SEO checklist), plans, transactions and refunds, discount codes (optionally for a customer's first purchase only), gateways (with connection test), card to card (cards, settings, confirming transfers), SMS (provider, test, bulk messages, log), tickets, economic calendar sync, symbols and market data sources, site settings, audit log |
| `/replay/:id` | Chart (Play button) | Candlestick replay with play/pause, step, speed and a skip-a-day button; step back and rewind to a candle picked on the chart (never before the session's start, see **Rewind**); 1s–1D timeframes; Buy/Sell opens a long or short position tool whose entry, stop (SL) and target (TP) lines are dragged on the chart (risk %, lots and R:R follow); SL/TP filled automatically as candles advance; a session checklist must have its required items ticked before an order goes through. Drawing tools on the chart's left side and indicators come from TradingView when its library is installed, otherwise from the built-in chart (below), which also runs the user's own Pine Script indicators |

### Session row
The Play button opens the chart. The chevron expands a summary: an equity curve, monthly performance for the last 3 months (USD) and daily performance for the last 6 days.

### New-session modal
Name, account balance, assets (multi-select with search), **spread and commission for each asset** (spread in the symbol's pips, commission in USD per 1.0 lot round turn; «یکسان برای همه» copies the first row to every asset), strategy (dropdown of your strategies, or create one inline), optional checklist, and start/end dates. With the API server, only days the server has chart data for (for every chosen asset) can be picked: the server lists each market's stretches of stored days (`GET /api/market/coverage`; weekends and holidays inside a stretch count, a day not downloaded ends it), days without data are struck through in the picker, the end date cannot cross a gap, and +1D / +1W / +1M stop at the last day before one. The date picker lets you pick the **year and month first**, then the day of that month, in either the Jalali (شمسی) or Gregorian (میلادی) calendar. The end date has +1D / +1W / +1M shortcuts.

### Sidebar
The menu items, then Account Settings, then the profile picture, current subscription, days remaining and a progress bar that empties as the subscription runs down. On desktop it collapses to icons; on phones it is a drawer.

## Data

- Sessions, trades, journals, strategies and checklists are stored per account in the browser's `localStorage`.
- The demo account loads **sample data** (sessions, strategies, checklists, about 230 trades and 8 days of practice time) so every page has content. Real accounts start empty. Settings → داده‌ها can clear it or restore it.
- **Demo mode** (no `VITE_API_URL`): accounts, payments and admin data are simulated in the browser (`src/services/localBackend.ts`); market prices are **synthetic and deterministic** (`src/lib/market.ts`), a seeded random walk per symbol expanded into 5-minute bars, and the replay shows a «داده‌ی نمونه» (sample data) badge; the economic calendar is a sample built from the real release schedules. Use it for previews only.
- **Server mode**: every price is real history from Dukascopy (forex, metals, energy, indices; bid prices) and Binance (crypto), or optionally QVeris (EODHD's paid 1-minute history for forex, metals and crypto; `server/src/market/qveris.ts`), downloaded once into the server's storage (`server/src/market/download.ts`, `store.ts`: 1-minute bars per month, optional 1-second bars per day) and read from there only; `src/services/marketFeed.ts` loads it around the replay cursor. The chart waits for the bars it needs before stepping, so orders always fill on real prices; a period not downloaded stays empty, it is never filled with generated prices. The calendar comes from ForexFactory.
- **Candles**: daily and 4-hour candles of forex, metals, energy and indices close at 17:00 New York, as at brokers and on TradingView (no Sunday candle; the Sunday evening session belongs to Monday); crypto uses UTC days.
- **Order fills**: pending orders fill when price trades through the entry (at the open when a candle gaps past it), and an order can stop out or take profit in the same candle it fills in. When the order of the moves inside a candle matters (an order fills, or a position's stop and target are both inside one candle), the engine replays that candle from its recorded 1-minute bars, and those from their 1-second bars, when they are loaded. Without finer data, a candle that fills an order is walked open → nearer extreme → other extreme → close (TradingView's assumption), and an open position whose stop and target are both inside one candle is assumed to stop out first. Code: `processBar` in `src/lib/trading.ts`, `subBars` in `src/lib/market.ts`; tests in `server/test/trading.test.ts`.
- **Spread and commission** (set per asset in the session): chart prices are bids. With a spread, both chart engines draw a blue **Bid** and a red **Ask** line; buys fill on the ask and close on the bid, sells the other way round, and stops and targets trigger on the side the position closes on. Commission (USD per lot, round turn) comes off each close, partial closes included, and off the floating P&L. Every order keeps the spread and commission it was placed with, so changing a session's costs never rewrites past trades.
- **Chart settings** («تنظیمات چارت» above the chart, for both chart engines): candle body, border and wick colours (up and down, each part on or off), a solid or gradient background, vertical and horizontal grid lines with their colour and opacity, the scales' text colour and size, and the crosshair colour, with a live preview. Ready-made looks (BacktestLab default, TradingView dark and light, classic, black and white, blue and orange, night-blue gradient) apply in one click; «پیش‌فرض» goes back to the theme's colours, and «انصراف» puts back the colours from before the window opened. Only the colours the user changed are stored (`chartStyle`), so the rest still follow the light or dark theme; they are saved with the account and synced to the user's other devices, and the server keeps only valid colours. Code: `src/chart/style.ts`, `src/components/replay/ChartSettings.tsx`.
- **Time zone**: the button under the chart (beside «پوزیشن‌ها») picks the chart's time zone from every IANA zone the browser knows, searchable by city, zone name or offset. The built-in chart's time axis and crosshair, the TradingView chart, the clock above the chart, «برو به», the calendar panel and the positions list all follow it; daily and longer candles keep their trading date. It is saved with the account and synced to the user's other devices. Code: `src/lib/timezone.ts`, `src/components/replay/TimezoneMenu.tsx`.
- Time invested counts 15-second ticks while the chart page is visible. Historical time replayed is the market time you have stepped through.
- **Built-in chart** (when the TradingView library is not installed, or chosen in the chart settings): TradingView's drawing tools on the left toolbar, in its groups: lines and channels (trend line, ray, info and extended lines, trend angle, horizontal and vertical lines, cross line, parallel, regression, flat and disjoint channels, four pitchforks), Gann and Fibonacci (retracement, trend-based extension, channel, time zone, speed-resistance fan and arcs, trend-based time, circles, spiral, wedge, pitchfan, Gann box, Gann square fixed and free, Gann fan), patterns (XABCD, Cypher, head and shoulders, ABCD, triangle, three drives, five Elliott waves, cyclic lines, time cycles, sine line), prediction and measurement (long and short position, forecast, bars pattern, ghost feed, projection, price, date and date-and-price range), shapes (brush, highlighter, arrows, rectangle, rotated rectangle, path, circle, ellipse, polyline, triangle, arc, curves) and text and notes. Double-clicking a drawing (or the gear on its floating bar) opens a TradingView-style settings window: **Style** (colours, width, line style, background, extend, labels and each tool's own options), a **level editor** for the Fibonacci, Gann, pitchfork and pitchfan tools (each level on/off, its value, colour and line style; add, remove and reset levels; Gann Box price and time levels separately), **Text**, **Coordinates** (each point's price and time, in the chart's time zone) and **Visibility** (per timeframe group), with a template menu that saves a tool's style as the default for new drawings. As on TradingView, a drawing is grabbed only by its lines and edges (a 12 px band along them): inside a box, a range, a zone of the position tool or a filled shape, the pointer stays the chart's (its crosshair with the price and time labels, and a press there scrolls the chart), and over an edge, a handle or while a drawing moves the crosshair and its labels follow the pointer too; texts, notes, icons, flags and bars patterns are grabbed anywhere on them. Drawings can be cloned (Alt-drag, Ctrl+C/Ctrl+V), layered, locked, hidden and listed; undo (Ctrl+Z) and redo (Ctrl+Y) cover settings changes too. The chart also has indicators (moving average, EMA, Bollinger Bands, Donchian channels, RSI, MACD, stochastic, ATR, trading sessions) with their own settings. Indicator values use only the candles already shown. Drawings (per symbol) and indicators are kept per session and chart pane in the browser. Code: `src/chart/lwDrawings.ts`, `src/chart/draw/` (each tool family's geometry), `lwIndicators.ts`, `indicators.ts`, `src/components/replay/ChartTools.tsx`, `DrawingSettings.tsx`.
- **Favorite drawing tools** (both chart engines), as on TradingView: in a drawing group's menu, the star beside a tool adds it to the favorites; the starred tools appear in one floating row over the chart, dragged by its handle, and a click there picks the tool. The star button in the left toolbar shows or hides the row. The starred tools and where the row sits belong to the account (synced to the user's other devices). On the TradingView chart this is the library's own star and favorites toolbar (`items_favoriting`, kept through the `settings_adapter`, see below); on the built-in chart a right click on a tool in the row removes it. Code: `src/components/replay/FavoritesBar.tsx`, `ChartTools.tsx`, `src/chart/tvEngine.ts`.
- **Chart and tool settings belong to the account**, kept on the server with the rest of its data, so they are the same after signing out and in and on every device (`src/services/chartPrefs.ts`, checked by the server like the other preferences):
  - TradingView chart: every setting the library stores through its `settings_adapter` (each drawing tool's last style, the chart settings' defaults, its dialogs) in `tvSettings`, its favorites in `tvFavorites`. Colours changed in the library's own chart settings dialog are read from the saved layout and copied into the chart colours (`chartStyle`, `src/chart/tvLook.ts`), so the colours applied when a chart opens are the ones the user picked there, on every pane and on the built-in chart too.
  - Built-in chart: as on TradingView, a drawing's style the user changes becomes its tool's style for the next drawings («قالب ← ذخیره به‌عنوان پیش‌فرض» does it at once, «بازگشت به تنظیمات اولیه» goes back to the factory style) (`drawDefaults`); indicators have the same «قالب» menu in their settings, built-in, sessions and Pine ones (`indicatorDefaults`, `src/chart/indicatorDefaults.ts`).
  - The replay chart's options (`chartPrefs`): magnet, stay in drawing mode, lock and hide all drawings, each toolbar group's last tool, where the favorites and replay bars sit, replay speed, risk per order, closed trades on the chart, the chart engine, and the strategy tester's last script and range.
  - Settings browsers kept for themselves before (drawing templates, risk, engine, the favorites bar, the tester's range) move to the first account that opens the chart there (`src/services/legacyPrefs.ts`).
  - Switching accounts (signing out and in) loads the account's own saved copy without writing anything first (`switchAccount` in `src/store/useStore.ts`): before, the previous copy was written over it, so cleared settings (starred tools, TradingView favorites, Pine scripts) or the guest's sample data replaced the account's and were synced to the server.
- **Sessions indicator** («سشن‌های معاملاتی (سقف و کف)» in the built-in chart's indicators, "Sessions (High / Low)" in TradingView's): four sessions (Sydney, Tokyo, London and New York at first, Sydney off), each with its own on/off switch, name, start and end time, time zone and colour; times are on the session's own clock, so London and New York follow their daylight saving, and an end at or before the start runs past midnight. For every day it draws a box from the session's first candle to its last, its top and bottom at the session's high and low, with the session's name. It uses only the candles the replay has shown: a session still running ends at the cursor with its high and low so far, and a session cut off at the start of the loaded history is not drawn. Shown on 1-hour and shorter timeframes. On TradingView the settings are the indicator's own dialog and the boxes are locked rectangles attached to it (hidden and removed with it, never saved with the drawings). Code: `src/chart/sessions.ts` (the calculation, tested in `server/test/sessions.test.ts`), `lwSessions.ts`, `tvSessions.ts`, `src/components/replay/SessionsSettings.tsx`.
- **Rewind** (the playback bar, both chart engines): the step-back button (or ←) removes the last candle, and the scissors pick a candle on the chart, as TradingView's «Select bar»: a dashed line marks the candle under the pointer and the later candles are dimmed (the chart still scrolls and zooms; Esc cancels). The replay goes back to the end of that candle and plays on from there, one candle at a time. Never before the session's start date. The session goes back to how it was at that moment: orders placed after it are removed (with their journals), and the others return to their state then: open or pending again, with the stop and target they had, partial and manual closes undone. When that changes anything, a dialog asks first. How: after every order action (place, change, close, cancel, delete) the session keeps a checkpoint with the cursor and its open, pending and still-followed trades; a rewind takes the last one at or before its target and replays the bars from there with the forward replay's rules. Trades from before this feature, or older than the 300 checkpoints a session keeps, stay as they are. Code: `src/lib/rewind.ts`, the store's `rewind`, `pickTime` in both engines.
- **«برو به» while maximized**: «بزرگ‌نمایی» hides the bar above the chart; «برو به» and the replay clock then sit in the bar under the chart, beside «خروج از بزرگ‌نمایی», and the list opens upward.
- **Navigation buttons** (both chart engines): zoom out, zoom in, scroll back, scroll forward and reset at the bottom of the chart, as on TradingView. They show while the pointer is over the chart (always on phones and tablets), and holding a button repeats it. Reset loads the candles again, returns to the starting view and fits the price scale: the fix when the chart is squashed, stretched or scrolled away. The buttons keep clear of the floating replay bar (TradingView's own buttons, which sat under it, are turned off). Code: `src/chart/navButtons.ts`.

## Pine Script and the strategy tester

The tester runs TradingView Pine Script (version 5 and 6, and most version 4 scripts) in the browser,
on the same market data as the replay. Code: `src/pine/` (the engine, no dependencies), `src/pages/StrategyTester.tsx`
and `src/components/tester/`; tests in `server/test/pine.test.ts`.

- **Language** (`lexer.ts`, `parser.ts`, `compile.ts`, `core.ts`): Pine's layout (4-space blocks, wrapped lines),
  declarations with `var` / `varip` and types, `:=` and `+=` …, tuples, `if` / `else if`, `switch`, `for … to … by`,
  `for … in`, `while`, `break` / `continue`, functions (one line or a block, default arguments), `method`, user types
  (`type`, `.new`, fields), history `x[n]` on variables and any expression. The code is compiled into closures that run
  once per bar; every call of a user function and of a `ta.*` function keeps its own history at its place in the code,
  as in Pine. Errors are in Persian with the line (and the bar, at run time); the editor checks the syntax while typing.
- **Library** (`lib/`): over 50 `ta.*` functions (moving averages, RSI, MACD, ATR, Bollinger and Keltner, stochastic,
  DMI/ADX, Supertrend, Parabolic SAR, pivots, crossovers, `barssince`, `valuewhen`, …; `ta.ema` starts from the first
  value and `ta.rma` from an SMA, as the Pine reference describes them), `math.*`, `str.*`, `color.*`, `array.*`,
  `map.*`, time functions and sessions (`time(tf, "0930-1600", tz)`, `timestamp`, `hour(time, tz)`), `input.*`
  (shown in the settings dialog), `plot` / `plotshape` / `plotchar` / `plotarrow` / `hline` / `bgcolor` / `barcolor`,
  `label.new`, `log.*`, and `request.security` on higher (or lower) timeframes and other symbols of the site, without
  look-ahead unless `barmerge.lookahead_on`. Version 4 names (`sma()`, `security()`, `study()`, `when =`) are accepted.
  `line.new`, `box.new` and `fill()` are drawn (see **Drawing** below). Not supported: `import`, other `request.*`,
  drawing `table` (it runs, nothing is shown). The data has no volume: `volume` and volume-based functions are na.
- **Broker emulator** (`broker.ts`, `report.ts`), as TradingView's Strategy Tester by default: the script runs at each
  bar's close; market orders fill at the next bar's open (with `process_orders_on_close`, at the close); inside a bar
  price goes open → nearer extreme → other extreme → close, or through the bar's 5-minute bars with the **bar
  magnifier**; stops and limits fill where the path reaches them (at the open on a gap), order prices are rounded to the
  tick, stops and market orders get the slippage. `strategy.entry` (reversal, pyramiding, OCA), `strategy.order`,
  `strategy.exit` (limit / stop / profit / loss in ticks / trailing stop, `qty_percent`, before or after the entry
  fills), `strategy.close`, `close_all`, `cancel`, the `strategy.*` variables and `closedtrades.*` / `opentrades.*`.
  Quantities are in units (1 forex lot = 100,000 units) and P&L is in USD (crosses converted at the quote currency's
  USD rate). The report: net profit, gross profit and loss, max drawdown and run-up (intrabar), buy & hold, Sharpe and
  Sortino (monthly), profit factor, win rate, average and largest trades, bars in trades, for all trades, longs and
  shorts.
- **Running**: the page loads the range's 5-minute bars (`ensureRange`, or the demo's sample prices), builds the
  chosen timeframe with the replay's candle rules (`bars.ts`), and runs the script in a Web Worker (`worker.ts`; on the
  page where a worker cannot start). Ranges are capped per timeframe (3 months on 5-minute charts up to 10 years on
  daily). The strategy tester's properties (capital, order size, commission, slippage, pyramiding, bar magnifier,
  orders on close) override `strategy(…)`.
- **On the replay chart** (the built-in chart): the Indicators dialog lists the user's scripts under «اندیکاتورهای من
  (Pine Script)», and «اندیکاتور جدید با کد» opens an editor to write or paste one, saved to the scripts and added to the
  chart. A Pine indicator (`IndicatorConfig.type: 'pine'`, the script's id and input values, kept with the chart's
  layout) runs over the candles the replay has shown (the last 5,000 at most) and again at every step, so it never sees
  later candles; `request.security` reads the chart symbol's other timeframes up to the replay position. Its plots
  (line, step, histogram, area, circles), horizontal lines, background colours and shapes are drawn in the candles' pane
  (`overlay = true`) or a pane of its own, with a legend row (values at the crosshair, hide, settings, remove); the
  settings window edits its inputs and its code, and an edited script redraws everywhere it is used. A strategy added
  this way shows only its plots. Code: `src/pine/chart.ts`, `src/chart/lwIndicators.ts`,
  `src/components/replay/PineIndicator.tsx`; tests in `server/test/pine-chart.test.ts`. The TradingView library chart
  keeps its own indicators.
- **Ready-made indicators** (`src/pine/library/`): 52 indicators written in Pine Script, listed by group in the chart's
  Indicators dialog after the basic ones, searchable in Persian or English, each with its inputs in the settings window
  (and «کپی کد در اسکریپت‌های من» to change one). Trend: MA ribbon, WMA, HMA, DEMA, TEMA, ALMA, KAMA, Ichimoku,
  Supertrend, Parabolic SAR, Keltner, linear regression channel, envelope, ADX/DMI, Aroon. Momentum: Stochastic RSI,
  CCI, Williams %R, momentum, ROC, Awesome Oscillator, TSI, Ultimate Oscillator, Fisher, TRIX, RSI and MACD divergences.
  Volatility: Squeeze Momentum, Bollinger %B and bandwidth, Chandelier Exit, ADR, ATR bands, historical volatility,
  standard deviation. Levels: pivot points (traditional, Fibonacci, Woodie, Camarilla; daily, weekly, monthly),
  previous day / week / month high and low, daily / weekly / New York midnight opens, ZigZag, fractals, automatic
  support / resistance, automatic Fibonacci, round numbers, period separators. Smart money / ICT: fair value gaps,
  order blocks, BOS / CHoCH, equal highs / lows, premium / discount, ICT killzones, opening range, candlestick patterns.
  Volume-based ones are left out (the data has no volume). Daily, weekly and monthly periods (`timeframe.change`,
  `time`) follow the market's trading day: 17:00 New York for forex, metals, energy and indices. Tests:
  `server/test/pine-library.test.ts` runs every one in the tester and on a replay chart.
- **Drawing**: `fill()` between plots or hlines, `line.new` and `box.new` (with their setters; as on TradingView only the
  newest `max_lines_count` / `max_boxes_count` / `max_labels_count` stay, 50 by default) are drawn by a series primitive
  (`src/chart/pineDraw.ts`) on the tester chart and the replay chart, under the candles for fills and boxes; plots moved
  forward (Ichimoku's cloud) reach into the chart's empty future bars; `linebr` plots break at na values.
- **Scripts** are the account's data (`scripts` in the store and in `services/workspace`), synced to the server and
  the user's other devices like strategies, with their input values and properties. Templates: `src/pine/samples.ts`.
- **The auto-test add-on**: writing scripts and running indicators is open to every account; a strategy's results
  (report, trades, equity, the fills on the chart) need the add-on. Each plan has its own add-on price
  (`Plan.autoTestToman`, set in the admin panel's plans; 0 = not offered; 290,000 / 790,000 / 2,490,000 toman by
  default for the monthly, 3-month and yearly plans, filled into older databases). Checkout takes `autoTest: true`
  (plan + add-on, one payment) or `addonOnly: true` (the add-on alone, for an account with a running paid plan); a
  discount code applies to the whole order. A paid order extends `AccountUser.autoTestEndsAt` by the plan's days (on top
  of a running add-on), card-to-card included; admins can set or clear it per user. Rules: `src/services/plan.ts`
  (`hasAutoTest`, `orderOf`); tests: `server/test/autotest.test.ts`. The check is in the app (the tester runs in the
  browser); admins and the hosted demo always have it.

## Prop challenge simulator

«چالش پراپ» in the menu: practice prop-firm accounts traded on the replay with a firm's rules. Code: `src/lib/prop.ts`
(rules and checking, shared with the server), `src/pages/Prop*.tsx`, `src/components/prop/`, the admin page
`src/pages/admin/Prop.tsx`, the server's `server/src/prop.ts`; tests in `server/test/prop.test.ts`.

- **Buying** is free and instant: an account (`PropAccount`, a synced collection of the user's data like sessions) and a
  replay session for its first phase (`Session.propId`). Prop sessions are not listed in «جلسات» and not counted for the
  free plan's one session. **The free plan has one prop account, ever**: the app offers no delete there, and the server
  keeps every prop account a user made (`propCreated` on their saved data) and refuses another (403 `plan_limit`), also
  after a deletion; an admin's deletion gives the place back. Paid plans have no limit and can delete accounts.
- **Rules**, each on or off: profit target per phase; daily loss (from 17:00 New York, closed and floating, counted from
  the larger of the day's starting balance and equity, or its balance); maximum overall loss (static from the starting
  balance, or trailing from the highest equity); floating risk (the open positions' combined floating loss); risk per
  trade (larger orders are refused, a stop dragged farther stops at the limit); minimum trading days; maximum days per
  phase. Programs: one phase (10% · 4% daily · 6% trailing), two phases (8% / 5% · 5% · 10% static), the partner's
  rules (set by the admin), or custom. Rules are fixed once the account is made.
- **Checking** (`checkPropStep`): every replay step goes through the bars in between (5-minute, 1-minute or 1-second, as
  the replay fills orders) at each open position's worst price in the bar, as prop firms check equity. The first rule
  broken fails the account at that bar: the replay stops there, open positions close at that price, pending orders are
  cancelled. A phase passes when the target is reached in closed profit with the minimum trading days and nothing open
  (also on a manual close); the next phase starts from the next trading day with a fresh balance. Without a target the
  trader ends the challenge. Rewinding is off in prop sessions (the store refuses it, the buttons are disabled).
- **On the chart**: a panel of each rule's use (amber and a warning at 80%), the order ticket refusing too much risk, and
  a window when the phase ends (failed with the rule and figures, the next phase, or the report card). The report card
  (`/prop/:id#report`) prints on its own.
- **The partner firm** (admin: «شبیه‌ساز پراپ ← پراپ همکار و لینک‌ها»): name, logo, address, offer text, discount code, the
  label shown beside it («همکار ما», «اسپانسر», «پیشنهاد ویژه»), who sees it, its own challenge rules, and where the offer
  shows: the prop page's banner, the window of a fully passed challenge, a dashboard card for a week after a phase
  passes, the report card, and (off by default) after a failure. Nothing shows until the admin turns it on with an https
  address.
- **Tracking**: in the app the offer's link goes straight to the partner with `utm_*` parameters and a click id
  (`btl_click`), and the click is recorded (`POST /api/prop/click`, keepalive); campaign links for outside the app
  (`/go/<slug>` on the API server) record the click and redirect. Where the offer was seen is counted once a day per user
  and place. The same user on the same link counts once per half hour; no IP address is stored (anonymous repeats are
  recognised for half an hour by a hash kept in memory). The partner's site can report a purchase with the click id and
  the secret key (`POST /api/go/conversion {click_id, amount, key}`).
- **Admin** («شبیه‌ساز پراپ»): accounts made, users, running, passed, clicks; the funnel (made → first trade → phase 1 →
  passed → clicked the offer) and why accounts failed; every account with search and status filter, its details and
  deletion; the partner and its links; click statistics (impressions, clicks, click-through rate, unique users,
  purchases, clicks per day, per link and place, by the users' prop standing, the latest clicks) and a CSV export. The
  server keeps an index of users' prop accounts (`DATA_DIR/prop/index.json`, refreshed when their data is saved) and the
  partner, links, clicks and impressions in `DATA_DIR/prop/tracking.json`. The hosted demo keeps them in the browser,
  with generated accounts and clicks for its sample users.

## API server (`server/`)

| Area | What it does |
|---|---|
| Sign-in | `POST /api/auth/otp`, `POST /api/auth/verify`. Codes are stored as HMACs, expire (120 s by default), allow 5 tries and one resend per minute; requests are rate limited per IP and per number. Sessions are random bearer tokens (30 days) stored hashed. |
| SMS (پیامک) | Kavenegar (verify lookup), SMS.ir (verify template), Melipayamak (shared service number, REST or console API), Ghasedak (OTP template), FarazSMS / IPPanel (pattern). With a template set the code goes through the provider's OTP service; otherwise as a normal message. In the template field, `id:VARIABLE` sets the template's variable name. Every message is logged. |
| Payments | Zarinpal (v4), Zibal, IDPay, NextPay and Pay.ir, each with its sandbox. Checkout registers the payment, the browser goes to the bank, the bank returns to `/api/payments/callback/<gateway>`, and the server verifies it server-to-server (and checks the amount) before extending the plan. Repeated and forged callbacks are ignored. Unfinished payments expire after two hours. |
| Free plan | On the free plan (and once a paid plan or the trial has ended) a user has **one backtest session**, and the journal, analytics and economic calendar are locked: the pages and the replay's buttons show a lock and ask to upgrade. The server enforces the two parts it holds: `/api/news` answers 403 `plan_locked`, and the workspace sync refuses a new session past the first (403 `plan_limit`); an account that already had more sessions keeps them. Admins and the hosted demo are never limited. The rules are in `src/services/plan.ts`. |
| Card to card | Admins add the cards that receive money (card number checked, bank found from its first six digits, holder name) and switch the method on. Each payment gets one of the active cards in turn and an amount in **rial** whose last three digits are a code no other open payment has (the price rounded up to whole thousands of rial, plus 1–999). The payer transfers that exact amount and presses «واریز کردم», optionally with the last 4 digits of their card and the bank's tracking number. The admin finds the deposit by its last three digits on the **کارت به کارت** page and confirms it (the plan starts) or rejects it (the payer sees the reason). Unreported payments close at the deadline (30 minutes by default) but keep their code for a day, so a late transfer can still be reported and confirmed. Code in `server/src/payments/card.ts` and `src/services/cards.ts`. |
| Calendar | ForexFactory calendar pages (with actual values) by week, cached; past weeks are fetched once, the current and next week refresh hourly; the weekly JSON feed covers the current week if the page is blocked. Optionally, past weeks from 2015 with actual values come from Financial Modeling Prep (`FMP_API_KEY`, paid; `server/src/news/fmp.ts`), started from the admin panel; a week ForexFactory's page gave is kept. Weeks with neither are filled from the official release schedule built into the server (`server/src/news/schedule.ts`, collected by `tools/calendar`): the times of US dollar, euro and pound events of high and medium impact since 2015, without values. Weeks outside it (before 2015) are filled from the sample calendar in the app. |
| Market data | `GET /api/market/days?symbol=EURUSD&from=2024-01-01&to=2024-01-30[&res=1m]` and `GET /api/market/seconds?...` read the stored history only. The downloader fills it from Dukascopy's data API (JSON) or its datafeed files (`.bi5`, decoded by a built-in LZMA decoder), and Binance's monthly archives (data.binance.vision) or klines: every hour by itself, from the admin panel (`/api/admin/market/*`), or with `node server.mjs download`. Requests to Dukascopy are paced (`DUKASCOPY_RATE`, 10 a second); refusals (429/503) are asked again with growing pauses, and a firewall challenge (202) pauses all Dukascopy requests for five minutes and halves the rate, so a download from 2015 completes without lost days. `GET /api/market/showcase` (public): stored prices for the landing and sign-in pages, with live prices in the sign-in ticker when the admin turns them on (`live.ts`: crypto from Binance, others through QVeris). `GET /api/admin/market/qveris`: QVeris key, credits spent today and the account's balance. `POST /api/admin/market/import` (`importer.ts`): loads ready-made month files from a GitHub branch (`market-data` by default), only the months the server lacks or has fewer days of; with `fix: true` every day the branch has replaces the server's copy (to take corrected data), keeping days only the server has. |
| Backtest copy | The app keeps each signed-in user's sessions, orders, positions and strategies on the server for the admin panel: on every page load it sends a fingerprint (`POST /api/me/backtests/check`) and uploads only when the server's copy is out of date (`PUT /api/me/backtests`, at most 8 MB), a few seconds after a change. Journals, notes and chart drawings are not sent. One file per user in `DATA_DIR/backtests/`. A session an admin deletes is removed from the user's browser the next time they open the site. Code: `server/src/backtests.ts`, `src/services/backtestSync.ts`. |
| Sign-ins | Every sign-in and sign-out (with the method, IP address and browser) is logged, newest 10 000 kept; each user's last IP is on their account. A device is a sign-in session; admins can end one or all. Code: `server/src/activity.ts`. |
| Announcements | `GET /api/announcements?placement=site\|app` (public; members-only messages need a sign-in), `POST /api/announcements/:id/view`, `GET /api/media/:id` (byte ranges, for video). Admins upload a picture (JPG, PNG, WebP, GIF, up to 10 MB) or video (MP4, WebM, MOV, up to 100 MB) to `POST /api/admin/media`; files are kept in `DATA_DIR/media/` and deleted a day after no message uses them. Each visitor sees a message once (remembered in the browser); «نمایش دوباره» shows it again. Code: `server/src/announcements.ts`, `src/components/AnnouncementPopup.tsx`. |
| Blog | Public pages rendered on the server, readable without JavaScript: `/blog` (12 posts a page), `/blog/<address>`, `/blog/tag/<tag>`, `/blog/rss.xml`, `/sitemap.xml` and `/robots.txt` (nginx sends these paths to the API server). Each post has its title and description, a canonical address from `APP_URL`, Open Graph and Twitter cards, schema.org `BlogPosting` and breadcrumbs, a table of contents, related posts and a sign-up box. Posts are written in Markdown (`src/lib/markdown.ts`: everything typed is escaped, only safe links). A post whose address changes answers at the old one with a permanent redirect; scheduled posts appear at their time; views are counted once per reader every 6 hours, robots not counted. `GET /api/blog/latest` feeds the home page's newest posts. Posts are kept in `DATA_DIR/blog.json`; pictures are uploaded like announcements' and kept while a post uses them. Code: `server/src/blog.ts`, `server/src/blogPages.ts`, `src/pages/admin/Blog.tsx`. |
| Admin | Everything under `/api/admin/*` that the admin panel uses, with input validation and an audit log. `PUT /api/admin/users/:id` with `phone` changes a user's sign-in number: it must be a valid Iranian mobile number no other account has; codes already sent to the old or new number stop working, the user's signed-in devices stay signed in, and the audit log records the old and new number («تغییر شماره موبایل»). |

Data lives in `server/data/` (`db.json` for accounts, payments and settings; `news.json`; `market/` for cached bars).
The database is one JSON file written atomically, which fits a single server process.

```bash
npm test          # sign-in, payments (simulator, each gateway's verify flow, card to card, the auto-test add-on), SMS providers, calendar and market parsers, market storage, admin API, backtest copies, sign-in log, announcements, blog, the Pine engine and broker
npm run typecheck
npm run build     # bundles to dist/server.mjs; run with `npm start`
```

### Deploying

See **[DEPLOY.md](DEPLOY.md)** for the step-by-step guide. In short: `npm run release -- https://your-domain`
builds the app and the self-contained `server.mjs` on your computer; on the server, nginx serves the app and
proxies `/api/` to the API server, which systemd keeps running. Ready-made files are in `deploy/`
(nginx site, systemd unit, and a relay for servers inside Iran that cannot reach Dukascopy, Binance or ForexFactory).

## Layout

```
server/
  src/          config, JSON database, router, auth, sms/, payments/, news/, market/ (with the LZMA decoder), routes/
  test/         node:test suites with mocked upstream services
src/
  services/     backend interface: localBackend (demo), httpBackend (API server), marketFeed (real bars, site config)
  lib/          calendar (Jalali/Gregorian), formatting (Persian digits), market data, stats, types
  store/        Zustand store with persistence, plus sample data
  hooks/        click-outside, popover reveal, chart colors
  components/
    layout/     header, sidebar, toasts
    ui/         modal, confirm dialog, select, multi-select, date picker, toggle, avatar
    charts/     Recharts wrappers (always LTR) and the candlestick replay chart
    sessions/   session list/row/summary and the session modal
  components/landing/  animated replay demo for the landing hero
  pages/        Landing, Dashboard, Sessions, Strategies, Checklists, Journal, Analytics, Settings, Replay
```
