import clsx from 'clsx';
import { ArrowLeft, Award, Printer, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { PartnerOffer } from '../components/prop/PartnerOffer';
import { Objective, PropEquityChart, Size, StatusBadge, breachText, dayRows, pctFa, phaseTarget, rulesList, tradingDayKey } from '../components/prop/propUi';
import { Link } from '../components/ui/AppLink';
import { ConfirmDialog } from '../components/ui/Modal';
import { usePlan } from '../hooks/usePlan';
import { fmtDayLong } from '../lib/calendar';
import { faDigits, fmtUsd } from '../lib/format';
import { useGo } from '../lib/nav';
import { balanceAt, currentPhase, propLive, tradingDays, type PropAccount, type PropPhase } from '../lib/prop';
import { summarize } from '../lib/stats';
import type { Trade } from '../lib/types';
import { toast, useStore } from '../store/useStore';

/**
 * One prop challenge account: its phases, the figures of the current one against each rule, its
 * balance over time and its trading days; the way on (back to the replay, the next phase, ending a
 * challenge without a target) and, once it is over, its report card (printable).
 */

function PhaseStats({ account, index, phase, trades }: { account: PropAccount; index: number; phase: PropPhase; trades: Trade[] }) {
  const sum = summarize(trades.filter((t) => t.status === 'closed'));
  const profit = balanceAt(phase.initial, trades) - phase.initial;
  const rows: [string, string][] = [
    ['سود / زیان', `${fmtUsd(profit, 0, true)} (${pctFa((profit / phase.initial) * 100, 1)})`],
    ['بیشترین ضرر یک روز', pctFa(phase.worstDayPct, 1)],
    ['بیشترین افت', pctFa(phase.worstDrawdownPct, 1)],
    ['بیشترین ضرر شناور', pctFa(phase.worstFloatingPct, 1)],
    ['روزهای معاملاتی', faDigits(tradingDays(trades))],
    ['معاملات', faDigits(sum.total)],
    ['نرخ برد', sum.total ? pctFa(sum.winRate, 0) : '—'],
  ];
  return (
    <div className="rounded-xl border border-line/70 p-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-sm font-bold">{account.phaseCount === 2 ? `فاز ${faDigits(index + 1)}` : 'چالش'}</span>
        <StatusBadge status={phase.status} />
      </div>
      <p className="mb-3 text-[12px] text-muted">
        از {fmtDayLong(tradingDayKey(phase.startCursor))}
        {phase.endedAt ? ` تا ${fmtDayLong(tradingDayKey(phase.endedAt))}` : ''}
      </p>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[13px]">
        {rows.map(([a, b]) => (
          <div key={a} className="flex justify-between gap-2">
            <dt className="text-muted">{a}</dt>
            <dd className="num font-semibold">{b}</dd>
          </div>
        ))}
      </dl>
      {phase.breach && <p className="mt-3 rounded-lg bg-loss/10 px-3 py-2 text-[12px] leading-6">{breachText(phase.breach)}</p>}
    </div>
  );
}

function ReportCard({ account, trades }: { account: PropAccount; trades: Trade[] }) {
  const user = useStore((s) => s.user);
  const passed = account.status === 'passed';
  const last = currentPhase(account);
  return (
    <section id="report" aria-labelledby="report-title" className="print-area card scroll-mt-6 p-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line/60 pb-4">
        <div className="flex items-center gap-3">
          <span
            className={clsx(
              'grid h-12 w-12 place-items-center rounded-2xl',
              passed ? 'bg-gain/15 text-gain' : account.status === 'failed' ? 'bg-loss/15 text-loss' : 'bg-raised text-muted',
            )}
          >
            <Award size={24} />
          </span>
          <div>
            <h2 id="report-title" className="text-lg font-extrabold">
              کارنامه‌ی چالش پراپ
            </h2>
            <p className="text-[13px] text-muted">
              {user.name} · <bdi dir="ltr">{account.number}</bdi> · <Size n={account.size} /> · {account.programName}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <StatusBadge status={account.status} />
          <button type="button" className="btn-ghost no-print min-h-[40px]" onClick={() => window.print()}>
            <Printer size={16} /> چاپ / PDF
          </button>
        </div>
      </div>
      <p className="mt-4 text-sm leading-7">
        {passed
          ? `این حساب ${account.phaseCount === 2 ? 'هر دو فاز' : 'چالش'} را با رعایت همه‌ی قوانین پاس کرد.`
          : account.status === 'failed'
            ? `این حساب در ${account.phaseCount === 2 ? `فاز ${faDigits(account.phases.length)}` : 'چالش'} رد شد. ${last.breach ? breachText(last.breach) : ''}`
            : 'این چالش بدون هدف سود بود و به دست معامله‌گر تمام شد.'}
      </p>
      <p className="mt-2 text-[12px] text-muted">قوانین: {rulesList(account).join(' · ')}</p>
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        {account.phases.map((p, i) => (
          <PhaseStats key={p.sessionId} account={account} index={i} phase={p} trades={trades.filter((t) => t.sessionId === p.sessionId)} />
        ))}
      </div>
      <p className="mt-4 text-[11px] text-muted">حساب آزمایشی روی داده‌ی تاریخی در بک‌تست‌لب؛ بدون پول واقعی.</p>
      <PartnerOffer placement={passed ? 'report' : 'fail'} className="no-print mt-5" />
    </section>
  );
}

export default function PropAccountPage() {
  const { id } = useParams();
  const go = useGo();
  const account = useStore((s) => s.propAccounts.find((a) => a.id === id));
  const sessions = useStore((s) => s.sessions);
  const allTrades = useStore((s) => s.trades);
  const startPhase = useStore((s) => s.startPropPhase);
  const endAccount = useStore((s) => s.endPropAccount);
  const deleteAccount = useStore((s) => s.deletePropAccount);
  const { free } = usePlan();
  const [ask, setAsk] = useState<'delete' | 'end' | null>(null);

  const ids = useMemo(() => new Set(account?.phases.map((p) => p.sessionId)), [account]);
  const trades = useMemo(() => allTrades.filter((t) => ids.has(t.sessionId)), [allTrades, ids]);

  useEffect(() => {
    if (location.hash === '#report') document.getElementById('report')?.scrollIntoView();
  }, []);

  if (!account)
    return (
      <div className="mx-auto max-w-[720px] px-4 py-16 text-center">
        <p className="text-muted">این حساب پیدا نشد.</p>
        <Link to="/prop" className="btn-soft mt-4">
          بازگشت به چالش پراپ
        </Link>
      </div>
    );

  const i = account.phases.length - 1;
  const phase = currentPhase(account);
  const session = sessions.find((s) => s.id === phase.sessionId);
  const mine = trades.filter((t) => t.sessionId === phase.sessionId);
  const live = session ? propLive(account, i, mine, session.cursor) : null;
  const r = account.rules;
  const nextPhase = phase.status === 'passed' && account.phases.length < account.phaseCount;
  const over = account.status !== 'active' && !nextPhase;
  const target = phaseTarget(account, i);

  return (
    <div className="mx-auto flex max-w-[1180px] flex-col gap-6 px-4 pb-16 pt-6 sm:px-6 lg:px-8">
      <header className="no-print flex flex-wrap items-end justify-between gap-4">
        <div>
          <nav className="text-[13px] text-muted" aria-label="مسیر">
            <Link to="/prop" className="hover:text-ink">
              چالش پراپ
            </Link>{' '}
            ‹ <span dir="ltr">{account.number}</span>
          </nav>
          <div className="mt-1 flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-bold">
              حساب <Size n={account.size} /> · {account.programName}
            </h1>
            <StatusBadge status={nextPhase ? 'active' : account.status} phase={account.phases.length + (nextPhase ? 1 : 0)} phaseCount={account.phaseCount} />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {!free && (
            <button type="button" className="btn-ghost min-h-[44px] text-loss" onClick={() => setAsk('delete')}>
              <Trash2 size={16} /> حذف حساب
            </button>
          )}
          {account.status === 'active' && !r.target.on && (
            <button type="button" className="btn-soft min-h-[44px]" onClick={() => setAsk('end')}>
              پایان چالش و کارنامه
            </button>
          )}
          {nextPhase ? (
            <button
              type="button"
              className="btn-primary min-h-[44px]"
              onClick={() => {
                const next = startPhase(account.id);
                if (next) go(`/replay/${currentPhase(next).sessionId}`);
              }}
            >
              شروع فاز {faDigits(account.phases.length + 1)}
            </button>
          ) : (
            account.status === 'active' && (
              <Link to={`/replay/${phase.sessionId}`} className="btn-primary min-h-[44px]">
                ادامه‌ی بک‌تست <ArrowLeft size={16} />
              </Link>
            )
          )}
        </div>
      </header>

      {account.phaseCount === 2 && (
        <ol aria-label="مراحل" className="no-print flex flex-wrap items-center gap-2 text-[13px]">
          {['فاز اول', 'فاز دوم', 'کارنامه'].map((label, n) => {
            const state = n < account.phases.length ? account.phases[n].status : n === 2 && account.status === 'passed' ? 'passed' : 'todo';
            const current = n === i && phase.status === 'active';
            return (
              <li
                key={label}
                className={clsx(
                  'rounded-xl border px-3.5 py-2',
                  current
                    ? 'border-accent bg-accent/15 font-bold'
                    : state === 'passed'
                      ? 'border-gain/40 text-gain'
                      : state === 'failed'
                        ? 'border-loss/40 text-loss'
                        : 'border-line text-muted',
                )}
              >
                {faDigits(n + 1)} · {label}
                {current ? ' (در حال انجام)' : state === 'passed' ? ' ✓' : state === 'failed' ? ' ✕' : ''}
              </li>
            );
          })}
        </ol>
      )}

      {live && !over && (
        <section aria-label="ارقام اصلی" className="no-print grid grid-cols-2 gap-3 md:grid-cols-4">
          {[
            { label: 'موجودی', value: fmtUsd(live.balance, 0) },
            { label: 'اکوییتی (با معاملات باز)', value: fmtUsd(live.equity, 0) },
            { label: 'سود بسته‌شده', value: fmtUsd(live.balance - phase.initial, 0, true), tone: live.balance >= phase.initial ? 'text-gain' : 'text-loss' },
            { label: 'روزهای معاملاتی', value: faDigits(live.days) },
          ].map((x) => (
            <div key={x.label} className="card flex flex-col gap-1 px-4 py-3.5">
              <span className="text-[12px] text-muted">{x.label}</span>
              <span className={clsx('num text-xl font-extrabold', x.tone)}>{x.value}</span>
            </div>
          ))}
        </section>
      )}

      {nextPhase && <PartnerOffer placement="dashboard" className="no-print" />}

      {!over && live && (
        <div className="no-print flex flex-wrap items-start gap-5">
          <section aria-labelledby="obj" className="card flex flex-col gap-4 p-5" style={{ flex: '1 1 360px' }}>
            <h2 id="obj" className="text-[15px] font-bold">
              اهداف و قوانین
            </h2>
            {r.target.on && target !== null && (
              <Objective
                title={`هدف سود ${pctFa(target, 1)}`}
                used={Math.max(0, live.profitPct)}
                of={target}
                tone="gain"
                done={phase.status === 'passed'}
                note={`${fmtUsd(live.balance - phase.initial, 0, true)} از ${fmtUsd((phase.initial * target) / 100, 0)}`}
              />
            )}
            {r.minDays.on && (
              <Objective
                title={`حداقل ${faDigits(r.minDays.days)} روز معاملاتی`}
                used={live.days}
                of={r.minDays.days}
                tone="gain"
                done={live.days >= r.minDays.days}
                note={`${faDigits(live.days)} روز`}
              />
            )}
            {r.dailyLoss.on && (
              <Objective
                title={`ضرر امروز (حد ${pctFa(r.dailyLoss.pct, 1)})`}
                used={live.dayLossPct}
                of={r.dailyLoss.pct}
                note={`${pctFa(live.dayLossPct, 1)} مصرف شده${live.dayFloor !== null ? ` · کف امروز ${fmtUsd(live.dayFloor, 0)}` : ''}`}
              />
            )}
            {r.maxLoss.on && (
              <Objective
                title={`افت کل (حد ${pctFa(r.maxLoss.pct, 1)} ${r.maxLoss.mode === 'trailing' ? 'دنباله‌دار' : 'ثابت'})`}
                used={live.drawdownPct}
                of={r.maxLoss.pct}
                note={live.maxFloor !== null ? `کف اکوییتی ${fmtUsd(live.maxFloor, 0)}` : undefined}
              />
            )}
            {r.floatingRisk.on && (
              <Objective
                title={`ریسک شناور (حد ${pctFa(r.floatingRisk.pct, 1)})`}
                used={live.floatingPct}
                of={r.floatingRisk.pct}
                note={`ضرر شناور فعلی ${pctFa(live.floatingPct, 1)}`}
              />
            )}
            <ul className="flex flex-col gap-1.5 border-t border-line/60 pt-3 text-[12px] text-muted">
              {r.tradeRisk.on && <li>ریسک هر معامله حداکثر {pctFa(r.tradeRisk.pct, 1)}؛ هنگام ثبت سفارش کنترل می‌شود.</li>}
              {r.maxDays.on && <li>حداکثر {faDigits(r.maxDays.days)} روز برای هر فاز.</li>}
              <li>برگشت به عقب در حساب پراپ بسته است.</li>
            </ul>
          </section>

          <section aria-labelledby="eq" className="card flex min-w-0 flex-col gap-3 p-5" style={{ flex: '999 1 520px' }}>
            <h2 id="eq" className="text-[15px] font-bold">
              منحنی موجودی
            </h2>
            <PropEquityChart
              initial={phase.initial}
              trades={mine}
              start={phase.startCursor}
              target={target !== null ? phase.initial * (1 + target / 100) : null}
              floor={live.maxFloor}
            />
            <h3 className="mt-2 text-sm font-bold">روزهای معاملاتی</h3>
            {dayRows(mine).length ? (
              <div className="overflow-x-auto rounded-xl border border-line/70">
                <table className="w-full min-w-[420px] text-[13px]">
                  <thead className="bg-raised/50 text-muted">
                    <tr>
                      <th scope="col" className="px-3 py-2 text-start font-semibold">
                        روز بازار
                      </th>
                      <th scope="col" className="px-3 py-2 text-start font-semibold">
                        معاملات باز شده
                      </th>
                      <th scope="col" className="px-3 py-2 text-start font-semibold">
                        سود / زیان بسته
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {dayRows(mine).map((d) => (
                      <tr key={d.day} className="border-t border-line/60">
                        <td className="px-3 py-2">{fmtDayLong(tradingDayKey(d.day), 'jalali', true)}</td>
                        <td className="num px-3 py-2">{faDigits(d.trades)}</td>
                        <td className={clsx('num px-3 py-2', d.pnl > 0 ? 'text-gain' : d.pnl < 0 ? 'text-loss' : '')}>{fmtUsd(d.pnl, 0, true)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-[13px] text-muted">هنوز معامله‌ای نشده است.</p>
            )}
          </section>
        </div>
      )}

      {over && <ReportCard account={account} trades={trades} />}

      {!over && account.phases.length > 1 && (
        <section aria-label="فازهای قبلی" className="no-print grid gap-3 md:grid-cols-2">
          {account.phases.slice(0, -1).map((p, n) => (
            <PhaseStats key={p.sessionId} account={account} index={n} phase={p} trades={trades.filter((t) => t.sessionId === p.sessionId)} />
          ))}
        </section>
      )}

      <ConfirmDialog
        open={ask === 'delete'}
        title="حذف حساب پراپ"
        message={`حساب ${account.number} با جلسه‌ها و معاملاتش حذف می‌شود و برنمی‌گردد.`}
        confirmLabel="حذف"
        onClose={() => setAsk(null)}
        onConfirm={() => {
          deleteAccount(account.id);
          toast('حساب پراپ حذف شد');
          go('/prop', { replace: true });
        }}
      />
      <ConfirmDialog
        open={ask === 'end'}
        title="پایان چالش"
        message={`چالش تمام می‌شود و کارنامه‌اش نمایش داده می‌شود؛ بعد از آن در این حساب معامله‌ای ثبت نمی‌شود.${mine.some((t) => t.status === 'open') ? ' پوزیشن‌های باز همان‌طور باز می‌مانند و در کارنامه حساب نمی‌شوند.' : ''}`}
        confirmLabel="پایان چالش"
        onClose={() => setAsk(null)}
        onConfirm={() => {
          endAccount(account.id);
          setAsk(null);
        }}
      />
    </div>
  );
}
