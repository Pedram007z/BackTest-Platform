import clsx from 'clsx';
import { Check, CircleAlert, Clock, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipProps } from 'recharts';
import { useChartTheme } from '../../hooks/useChartTheme';
import { DAY_MS, fmtDayLong, msToKey } from '../../lib/calendar';
import { faDigits, fmtCompact, fmtNum, fmtUsd, toLatinDigits } from '../../lib/format';
import { tradingDayStart } from '../../lib/market';
import { RULE_LABEL, STATUS_LABEL, targetOf, type PropAccount, type PropBreach, type PropRules, type PropStatus } from '../../lib/prop';
import type { Trade } from '../../lib/types';
import { Meter, Toggle } from '../ui/controls';

export const pctFa = (n: number, frac = 2) => `${fmtNum(n, frac)}٪`;
/** An account size, e.g. $50K, kept left to right inside Persian text. */
export const Size = ({ n }: { n: number }) => (
  <bdi dir="ltr" className="num">
    ${fmtNum(n / 1000)}K
  </bdi>
);
/** The trading day a market time belongs to, as a date (its session ends the next calendar day for a 17:00 start). */
export const tradingDayKey = (t: number) => msToKey(tradingDayStart(t) + DAY_MS / 2);

export function StatusBadge({ status, phase, phaseCount }: { status: PropStatus; phase?: number; phaseCount?: number }) {
  const tone =
    status === 'passed' ? 'bg-gain/15 text-gain' : status === 'failed' ? 'bg-loss/15 text-loss' : status === 'ended' ? 'bg-raised text-muted' : 'bg-accent/15 text-accent-ink';
  const Icon = status === 'passed' ? Check : status === 'failed' ? X : status === 'ended' ? Clock : null;
  return (
    <span className={clsx('inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-bold', tone)}>
      {Icon && <Icon size={13} strokeWidth={3} />}
      {status === 'active' && phase && phaseCount && phaseCount > 1 ? `فاز ${faDigits(phase)} · فعال` : STATUS_LABEL[status]}
    </span>
  );
}

export function breachText(b: PropBreach): string {
  if (b.rule === 'time') return `${RULE_LABEL.time}: ${faDigits(b.limit)} روز تمام شد و هدف سود نرسید.`;
  return `${RULE_LABEL[b.rule]} (${pctFa(b.limit)}) شکسته شد: به ${pctFa(b.value)} رسید.`;
}

// ---------- the rules editor ----------

function NumField({
  id,
  value,
  onChange,
  unit,
  disabled,
  label,
  step = 0.5,
}: {
  id: string;
  value: number;
  onChange: (n: number) => void;
  unit: string;
  disabled?: boolean;
  label: string;
  step?: number;
}) {
  return (
    <label className="flex items-center gap-1.5 text-[12px] text-muted" htmlFor={id}>
      <span className="sr-only">{label}</span>
      <input
        id={id}
        className="field num h-10 w-[72px] px-2 text-center text-sm"
        inputMode="decimal"
        disabled={disabled}
        value={faDigits(String(value))}
        onChange={(e) => {
          const n = Number(toLatinDigits(e.target.value).replace(/[^\d.]/g, ''));
          if (Number.isFinite(n)) onChange(n);
        }}
        onBlur={(e) => {
          const n = Number(toLatinDigits(e.target.value).replace(/[^\d.]/g, ''));
          if (Number.isFinite(n)) onChange(Math.round(n / step) * step || step);
        }}
      />
      {unit}
    </label>
  );
}

function RuleRow({
  on,
  onToggle,
  title,
  hint,
  children,
  locked,
}: {
  on: boolean;
  onToggle?: (v: boolean) => void;
  title: string;
  hint: string;
  children?: ReactNode;
  locked?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-line/60 py-3.5 first:border-t-0">
      {onToggle ? <Toggle checked={on} onChange={onToggle} label={title} /> : <span className="w-10" />}
      <div className={clsx('min-w-[200px] flex-1', !on && 'opacity-60')}>
        <p className="text-sm font-bold">{title}</p>
        <p className="mt-0.5 text-[12px] leading-6 text-muted">{hint}</p>
      </div>
      <div className={clsx('flex flex-wrap items-center gap-2', (!on || locked) && 'pointer-events-none opacity-50')}>{children}</div>
    </div>
  );
}

export function RulesEditor({ rules, onChange, phaseCount, locked }: { rules: PropRules; onChange: (r: PropRules) => void; phaseCount: 1 | 2; locked?: boolean }) {
  const set = <K extends keyof PropRules>(k: K, patch: Partial<PropRules[K]>) => onChange({ ...rules, [k]: { ...rules[k], ...patch } });
  const toggle = <K extends keyof PropRules>(k: K) => (locked ? undefined : (v: boolean) => set(k, { on: v } as Partial<PropRules[K]>));
  return (
    <div>
      <RuleRow
        on={rules.target.on}
        onToggle={toggle('target')}
        title="هدف سود"
        hint="سود بسته‌شده‌ای که برای پاس شدن هر فاز لازم است. خاموش: چالش را خودتان تمام می‌کنید."
        locked={locked}
      >
        <span className="text-[12px] text-muted">{phaseCount === 2 ? 'فاز ۱' : ''}</span>
        <NumField id="r-t1" label="هدف فاز ۱" value={rules.target.phase1} onChange={(n) => set('target', { phase1: n })} unit="٪" />
        {phaseCount === 2 && (
          <>
            <span className="text-[12px] text-muted">فاز ۲</span>
            <NumField id="r-t2" label="هدف فاز ۲" value={rules.target.phase2} onChange={(n) => set('target', { phase2: n })} unit="٪" />
          </>
        )}
      </RuleRow>
      <RuleRow
        on={rules.dailyLoss.on}
        onToggle={toggle('dailyLoss')}
        title="حداکثر ضرر روزانه"
        hint="ضرر بسته و شناور از شروع روز معاملاتی (۱۷:۰۰ نیویورک)، درصدی از موجودی اولیه."
        locked={locked}
      >
        <select
          aria-label="مبنای ضرر روزانه"
          className="field h-10 w-auto py-0 text-[13px]"
          value={rules.dailyLoss.base}
          onChange={(e) => set('dailyLoss', { base: e.target.value === 'balance' ? 'balance' : 'dayStart' })}
        >
          <option value="dayStart">از بیشترِ موجودی و اکوییتی شروع روز</option>
          <option value="balance">از موجودی شروع روز</option>
        </select>
        <NumField id="r-dl" label="درصد ضرر روزانه" value={rules.dailyLoss.pct} onChange={(n) => set('dailyLoss', { pct: n })} unit="٪" />
      </RuleRow>
      <RuleRow on={rules.maxLoss.on} onToggle={toggle('maxLoss')} title="حداکثر افت کل" hint="اکوییتی هیچ‌وقت نباید از این حد پایین‌تر برود." locked={locked}>
        <div role="radiogroup" aria-label="نوع افت کل" className="flex overflow-hidden rounded-xl border border-line">
          {(['static', 'trailing'] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={rules.maxLoss.mode === m}
              onClick={() => set('maxLoss', { mode: m })}
              className={clsx('h-10 px-3 text-[12px] font-semibold', rules.maxLoss.mode === m ? 'bg-raised text-ink' : 'text-muted')}
            >
              {m === 'static' ? 'ثابت' : 'دنباله‌دار (از بالاترین اکوییتی)'}
            </button>
          ))}
        </div>
        <NumField id="r-ml" label="درصد افت کل" value={rules.maxLoss.pct} onChange={(n) => set('maxLoss', { pct: n })} unit="٪" />
      </RuleRow>
      <RuleRow
        on={rules.floatingRisk.on}
        onToggle={toggle('floatingRisk')}
        title="حد ریسک شناور"
        hint="مجموع ضرر شناور پوزیشن‌های باز در هیچ لحظه‌ای نباید از این حد بیشتر شود."
        locked={locked}
      >
        <NumField id="r-fr" label="درصد ریسک شناور" value={rules.floatingRisk.pct} onChange={(n) => set('floatingRisk', { pct: n })} unit="٪" />
      </RuleRow>
      <RuleRow
        on={rules.tradeRisk.on}
        onToggle={toggle('tradeRisk')}
        title="حداکثر ریسک هر معامله"
        hint="ریسک سفارش تا حد ضرر. سفارش بیشتر از این حد ثبت نمی‌شود و حد ضرر از آن دورتر نمی‌رود."
        locked={locked}
      >
        <NumField id="r-tr" label="درصد ریسک هر معامله" value={rules.tradeRisk.pct} onChange={(n) => set('tradeRisk', { pct: n })} unit="٪" step={0.1} />
      </RuleRow>
      <RuleRow on={rules.minDays.on} onToggle={toggle('minDays')} title="حداقل روزهای معاملاتی" hint="روزهایی از بازار که دست‌کم یک پوزیشن در آن باز شده." locked={locked}>
        <NumField id="r-mn" label="حداقل روز" value={rules.minDays.days} onChange={(n) => set('minDays', { days: n })} unit="روز" step={1} />
      </RuleRow>
      <RuleRow on={rules.maxDays.on} onToggle={toggle('maxDays')} title="حداکثر مدت هر فاز" hint="روزهای تقویمی بازار. پایان مدت بدون رسیدن به هدف یعنی رد شدن." locked={locked}>
        <NumField id="r-mx" label="حداکثر روز" value={rules.maxDays.days} onChange={(n) => set('maxDays', { days: n })} unit="روز" step={1} />
      </RuleRow>
    </div>
  );
}

// ---------- objectives ----------

export function Objective({
  title,
  used,
  of,
  note,
  tone,
  done,
}: {
  title: string;
  used: number;
  of: number;
  note?: string;
  tone?: 'gain' | 'accent' | 'amber' | 'loss';
  done?: boolean;
}) {
  const share = of > 0 ? used / of : 0;
  const t = tone ?? (share >= 0.8 ? 'amber' : 'accent');
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2 text-[13px]">
        <span className="font-bold">{title}</span>
        {done ? (
          <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-gain">
            <Check size={13} strokeWidth={3} /> انجام شد
          </span>
        ) : t === 'amber' ? (
          <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-amber">
            <CircleAlert size={13} /> نزدیک حد
          </span>
        ) : null}
      </div>
      <Meter value={share} tone={done ? 'gain' : t} className="h-2" />
      {note && <span className="num text-[12px] text-muted">{note}</span>}
    </div>
  );
}

// ---------- equity ----------

/** Balance after each close, with the target and the overall limit as lines. */
export function PropEquityChart({
  initial,
  trades,
  start,
  target,
  floor,
  height = 240,
}: {
  initial: number;
  trades: Trade[];
  start: number;
  target: number | null;
  floor: number | null;
  height?: number;
}) {
  const p = useChartTheme();
  const closes = trades.flatMap((t) => t.partials.map((x) => ({ time: x.time, pnl: x.pnl }))).sort((a, b) => a.time - b.time);
  let b = initial;
  const data = [{ time: start, balance: initial }, ...closes.map((c) => ({ time: c.time, balance: Math.round((b += c.pnl) * 100) / 100 }))];
  const values = [...data.map((d) => d.balance), ...(target ? [target] : []), ...(floor ? [floor] : [])];
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const pad = (hi - lo) * 0.08 || initial * 0.01;
  const Tip = ({ active, payload }: TooltipProps<number, string>) => {
    if (!active || !payload?.length) return null;
    const r = payload[0].payload as { time: number; balance: number };
    return (
      <div dir="rtl" className="rounded-xl border px-3 py-2 text-xs shadow-pop" style={{ background: p.tooltipBg, borderColor: p.tooltipBorder, color: p.text }}>
        <p className="mb-0.5 text-muted">{fmtDayLong(tradingDayKey(r.time))}</p>
        <p className="num font-bold">{fmtUsd(r.balance)}</p>
      </div>
    );
  };
  return (
    <div className="chart-ltr" style={{ height }} role="img" aria-label={`موجودی از ${fmtUsd(initial)} به ${fmtUsd(data[data.length - 1].balance)}`}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 16, right: 12, left: -4, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke={p.grid} strokeDasharray="4 4" />
          <XAxis dataKey="time" type="number" domain={['dataMin', 'dataMax']} hide />
          <YAxis domain={[lo - pad, hi + pad]} tickFormatter={fmtCompact} tick={{ fill: p.axis, fontSize: 11 }} tickLine={false} axisLine={false} width={58} />
          <Tooltip cursor={{ stroke: p.axis, strokeDasharray: '3 3' }} content={<Tip />} />
          {target !== null && (
            <ReferenceLine y={target} stroke={p.gain} strokeDasharray="6 5" label={{ value: 'هدف سود', fill: p.text, fontSize: 11, position: 'insideTopLeft' }} />
          )}
          {floor !== null && (
            <ReferenceLine y={floor} stroke={p.loss} strokeDasharray="6 5" label={{ value: 'حد افت کل', fill: p.text, fontSize: 11, position: 'insideBottomLeft' }} />
          )}
          <ReferenceLine y={initial} stroke={p.grid} />
          <Line
            type="stepAfter"
            dataKey="balance"
            stroke={p.accent}
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 5, stroke: p.surface, strokeWidth: 2 }}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

// ---------- per day ----------

export function dayRows(trades: Trade[]) {
  const days = new Map<number, { trades: number; pnl: number }>();
  for (const t of trades) {
    if (t.status === 'open' || t.status === 'closed') {
      const d = tradingDayStart(t.openTime);
      const row = days.get(d) ?? { trades: 0, pnl: 0 };
      row.trades++;
      days.set(d, row);
    }
    for (const x of t.partials) {
      const d = tradingDayStart(x.time);
      const row = days.get(d) ?? { trades: 0, pnl: 0 };
      row.pnl += x.pnl;
      days.set(d, row);
    }
  }
  return [...days.entries()].sort((a, b) => a[0] - b[0]).map(([day, r]) => ({ day, ...r, pnl: Math.round(r.pnl * 100) / 100 }));
}

/** Every rule of the account in a line each, for the summary and the report card. */
export function rulesList(a: Pick<PropAccount, 'rules' | 'phaseCount'>): string[] {
  const r = a.rules;
  const out: string[] = [];
  if (r.target.on) out.push(a.phaseCount === 2 ? `هدف سود ${pctFa(r.target.phase1, 1)} و ${pctFa(r.target.phase2, 1)}` : `هدف سود ${pctFa(r.target.phase1, 1)}`);
  if (r.dailyLoss.on) out.push(`ضرر روزانه ${pctFa(r.dailyLoss.pct, 1)}`);
  if (r.maxLoss.on) out.push(`افت کل ${pctFa(r.maxLoss.pct, 1)} ${r.maxLoss.mode === 'trailing' ? 'دنباله‌دار' : 'ثابت'}`);
  if (r.floatingRisk.on) out.push(`ریسک شناور ${pctFa(r.floatingRisk.pct, 1)}`);
  if (r.tradeRisk.on) out.push(`ریسک هر معامله ${pctFa(r.tradeRisk.pct, 1)}`);
  if (r.minDays.on) out.push(`حداقل ${faDigits(r.minDays.days)} روز معاملاتی`);
  if (r.maxDays.on) out.push(`حداکثر ${faDigits(r.maxDays.days)} روز برای هر فاز`);
  return out;
}

export const phaseTarget = (a: PropAccount, i: number) => (a.rules.target.on ? targetOf(a, i) : null);
