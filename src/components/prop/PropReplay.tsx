import clsx from 'clsx';
import { ChevronDown, ChevronUp, CircleAlert, Trophy, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { faDigits, fmtUsd } from '../../lib/format';
import { useGo } from '../../lib/nav';
import { currentPhase, propLive, type PropAccount } from '../../lib/prop';
import type { Trade } from '../../lib/types';
import { usePlan } from '../../hooks/usePlan';
import { toast, useStore } from '../../store/useStore';
import { Link } from '../ui/AppLink';
import { Modal } from '../ui/Modal';
import { Meter } from '../ui/controls';
import { PartnerOffer } from './PartnerOffer';
import { breachText, pctFa } from './propUi';

/**
 * The prop challenge on the replay chart: a panel with each rule's use so far (warning at 80%), and
 * the window that opens when the phase ends (failed, passed, or the whole challenge passed).
 */

const WARN = 0.8;

export function PropHud({ account, index, trades, cursor }: { account: PropAccount; index: number; trades: Trade[]; cursor: number }) {
  const [open, setOpen] = useState(true);
  const live = propLive(account, index, trades, cursor);
  const r = account.rules;
  const rows = [
    r.target.on && { label: 'هدف سود', used: Math.max(0, live.profitPct), of: live.targetPct, gain: true },
    r.dailyLoss.on && { label: 'ضرر امروز', used: live.dayLossPct, of: r.dailyLoss.pct },
    r.maxLoss.on && { label: 'افت کل', used: live.drawdownPct, of: r.maxLoss.pct },
    r.floatingRisk.on && { label: 'ریسک شناور', used: live.floatingPct, of: r.floatingRisk.pct },
  ].filter(Boolean) as { label: string; used: number; of: number; gain?: boolean }[];
  const warn = rows.find((x) => !x.gain && x.of > 0 && x.used / x.of >= WARN);

  // a toast once when a limit passes 80%
  const warned = useRef(new Set<string>());
  useEffect(() => {
    for (const x of rows) {
      if (x.gain || x.of <= 0) continue;
      const near = x.used / x.of >= WARN;
      if (near && !warned.current.has(x.label)) {
        warned.current.add(x.label);
        toast(`${x.label} به ${pctFa((x.used / x.of) * 100, 0)} حد رسید (${pctFa(x.used, 1)} از ${pctFa(x.of, 1)})`, 'error');
      } else if (!near) warned.current.delete(x.label);
    }
  });

  return (
    <section
      aria-label="قوانین پراپ"
      data-chart-float
      className={clsx('absolute right-[76px] top-3 z-20 w-[250px] rounded-2xl border bg-surface/95 shadow-pop backdrop-blur', warn ? 'border-amber/60' : 'border-line')}
      dir="rtl"
    >
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5">
        <span className="flex items-center gap-1.5 text-[13px] font-bold">
          {warn ? <CircleAlert size={14} className="text-amber" /> : <Trophy size={14} className="text-accent-ink" />}
          قوانین پراپ{account.phaseCount === 2 ? ` · فاز ${faDigits(index + 1)}` : ''}
        </span>
        <span className="num flex items-center gap-1 text-[12px] text-muted">
          {fmtUsd(live.equity, 0)}
          {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </span>
      </button>
      {open && (
        <div className="flex flex-col gap-2.5 border-t border-line/60 px-3.5 pb-3 pt-2.5">
          {rows.map((x) => {
            const share = x.of > 0 ? x.used / x.of : 0;
            return (
              <div key={x.label} className="flex flex-col gap-1">
                <div className="flex justify-between text-[12px]">
                  <span className={clsx(!x.gain && share >= WARN ? 'font-bold text-amber' : 'text-muted')}>{x.label}</span>
                  <span className="num">
                    {pctFa(x.used, 1)} از {pctFa(x.of, 1)}
                  </span>
                </div>
                <Meter value={share} tone={x.gain ? 'gain' : share >= WARN ? 'amber' : 'accent'} />
              </div>
            );
          })}
          {r.minDays.on && (
            <p className="num text-[12px] text-muted">
              روزهای معاملاتی: {faDigits(live.days)} از {faDigits(r.minDays.days)}
            </p>
          )}
          <Link to={`/prop/${account.id}`} className="text-[12px] font-semibold text-accent-ink hover:underline">
            جزئیات حساب
          </Link>
        </div>
      )}
    </section>
  );
}

/** Opens when the phase ends while the chart is open. */
export function PropResult({ account, index, open, onClose }: { account: PropAccount; index: number; open: boolean; onClose: () => void }) {
  const go = useGo();
  const startPhase = useStore((s) => s.startPropPhase);
  const sessions = useStore((s) => s.sessions);
  const allTrades = useStore((s) => s.trades);
  const { canAddProp } = usePlan();
  const phase = account.phases[index];
  const trades = useMemo(() => allTrades.filter((t) => t.sessionId === phase.sessionId), [allTrades, phase.sessionId]);
  const session = sessions.find((s) => s.id === phase.sessionId);
  const live = session ? propLive(account, index, trades, session.cursor) : null;
  const last = index === account.phases.length - 1 && currentPhase(account) === phase;
  const next = phase.status === 'passed' && account.phases.length < account.phaseCount && last;
  const all = account.status === 'passed';

  const title = phase.status === 'failed' ? 'حساب رد شد' : all ? 'چالش را کامل پاس کردید' : next ? `فاز ${faDigits(index + 1)} پاس شد` : 'چالش تمام شد';
  return (
    <Modal open={open} onClose={onClose} title={title} size="md">
      <div className="flex flex-col gap-4">
        <span className={clsx('mx-auto grid h-14 w-14 place-items-center rounded-2xl', phase.status === 'failed' ? 'bg-loss/15 text-loss' : 'bg-gain/15 text-gain')}>
          {phase.status === 'failed' ? <X size={28} /> : <Trophy size={28} />}
        </span>
        {phase.status === 'failed' && phase.breach && (
          <p className="text-center text-sm leading-7">{breachText(phase.breach)} پوزیشن‌های باز در همان لحظه بسته شدند و در این حساب معامله‌ی دیگری ثبت نمی‌شود.</p>
        )}
        {next && <p className="text-center text-sm leading-7">به هدف رسیدید و همه‌ی قوانین رعایت شد. فاز بعد با موجودی تازه از روز بعدِ همین نقطه‌ی بازار شروع می‌شود.</p>}
        {all && <p className="text-center text-sm leading-7">همه‌ی فازها را با رعایت قوانین پاس کردید. کارنامه‌ی شما آماده است.</p>}
        {live && (
          <dl className="grid grid-cols-2 gap-3 rounded-xl bg-raised/50 p-4 text-[13px]">
            <div className="flex flex-col gap-0.5">
              <dt className="text-muted">موجودی نهایی</dt>
              <dd className="num font-bold">{fmtUsd(live.balance, 0)}</dd>
            </div>
            <div className="flex flex-col gap-0.5">
              <dt className="text-muted">سود / زیان</dt>
              <dd className={clsx('num font-bold', live.profitPct >= 0 ? 'text-gain' : 'text-loss')}>{pctFa(live.profitPct, 2)}</dd>
            </div>
            <div className="flex flex-col gap-0.5">
              <dt className="text-muted">بیشترین ضرر یک روز</dt>
              <dd className="num font-bold">{pctFa(phase.worstDayPct, 1)}</dd>
            </div>
            <div className="flex flex-col gap-0.5">
              <dt className="text-muted">روزهای معاملاتی</dt>
              <dd className="num font-bold">{faDigits(live.days)}</dd>
            </div>
          </dl>
        )}
        <div className="flex flex-wrap gap-2">
          {next ? (
            <button
              type="button"
              className="btn-primary min-h-[44px] flex-1"
              onClick={() => {
                const acc = startPhase(account.id);
                onClose();
                if (acc) go(`/replay/${currentPhase(acc).sessionId}`);
              }}
            >
              شروع فاز {faDigits(index + 2)}
            </button>
          ) : (
            <Link to={`/prop/${account.id}#report`} className="btn-primary min-h-[44px] flex-1" onClick={onClose}>
              کارنامه
            </Link>
          )}
          {phase.status === 'failed' &&
            (canAddProp ? (
              <Link to={`/prop/new?from=${account.id}`} className="btn-soft min-h-[44px]" onClick={onClose}>
                تلاش دوباره
              </Link>
            ) : (
              <Link to="/billing" className="btn-soft min-h-[44px]" onClick={onClose}>
                ارتقا برای حساب دیگر
              </Link>
            ))}
        </div>
        {all && <PartnerOffer placement="pass" variant="card" />}
        {phase.status === 'failed' && <PartnerOffer placement="fail" variant="card" />}
      </div>
    </Modal>
  );
}

/** A line over the chart once the phase is over (the chart stays open to look back at it). */
export function PropEndedBanner({ account, index, onOpen }: { account: PropAccount; index: number; onOpen: () => void }) {
  const phase = account.phases[index];
  return (
    <div
      role="status"
      className="absolute inset-x-0 top-12 z-10 mx-auto flex w-fit max-w-[92%] items-center gap-3 rounded-xl border border-line bg-raised px-4 py-2 text-xs font-semibold shadow-pop"
    >
      <span>{phase.status === 'failed' ? 'این حساب رد شده است؛ معامله‌ی تازه ثبت نمی‌شود.' : phase.status === 'passed' ? 'این فاز پاس شده است.' : 'این چالش تمام شده است.'}</span>
      <button type="button" className="btn-ghost py-1 text-xs" onClick={onOpen}>
        جزئیات
      </button>
    </div>
  );
}
