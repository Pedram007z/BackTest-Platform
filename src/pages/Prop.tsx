import { ArrowLeft, Lock, Plus, Trophy } from 'lucide-react';
import { useMemo } from 'react';
import { PartnerOffer } from '../components/prop/PartnerOffer';
import { Size, StatusBadge, breachText, pctFa } from '../components/prop/propUi';
import { Link } from '../components/ui/AppLink';
import { Meter } from '../components/ui/controls';
import { usePlan } from '../hooks/usePlan';
import { useGo } from '../lib/nav';
import { faDigits, fmtNum, fmtUsd } from '../lib/format';
import { currentPhase, propLive, type PropAccount } from '../lib/prop';
import type { Session, Trade } from '../lib/types';
import { FREE_PROP_MESSAGE } from '../services/plan';
import { useStore } from '../store/useStore';

/**
 * «چالش پراپ»: the user's prop challenge accounts (lib/prop), the way to make one, and the partner
 * firm's offer. Each account's phases are replay sessions of their own, kept out of «جلسات».
 */

const STEPS = [
  { title: 'خرید آزمایشی', text: 'اندازه‌ی حساب و نوع چالش را انتخاب کنید؛ پرداختی در کار نیست.' },
  { title: 'تعیین قوانین', text: 'افت روزانه، افت کل، ریسک شناور و هدف سود را روشن یا خاموش و تنظیم کنید.' },
  { title: 'بک‌تست روی ریپلی', text: 'قوانین با هر کندل سنجیده می‌شوند و نزدیک شدن به حدها هشدار می‌دهد.' },
  { title: 'پاس یا رد', text: 'با رسیدن به هدف به فاز بعد می‌روید؛ با شکستن یک قانون حساب رد می‌شود.' },
];

function AccountCard({ account, sessions, trades }: { account: PropAccount; sessions: Session[]; trades: Trade[] }) {
  const startPhase = useStore((s) => s.startPropPhase);
  const go = useGo();
  const i = account.phases.length - 1;
  const phase = currentPhase(account);
  const session = sessions.find((s) => s.id === phase.sessionId);
  const mine = useMemo(() => trades.filter((t) => t.sessionId === phase.sessionId), [trades, phase.sessionId]);
  const live = session ? propLive(account, i, mine, session.cursor) : null;
  const nextPhase = phase.status === 'passed' && account.phases.length < account.phaseCount;
  const r = account.rules;
  return (
    <article className="card flex flex-col gap-4 p-5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-[16px] font-extrabold">
            حساب <Size n={account.size} />
          </h3>
          <p className="num text-[12px] text-muted">
            {account.programName} · <span dir="ltr">{account.number}</span>
          </p>
        </div>
        <StatusBadge status={nextPhase ? 'active' : account.status} phase={account.phases.length + (nextPhase ? 1 : 0)} phaseCount={account.phaseCount} />
      </div>

      {live && account.status === 'active' && !nextPhase && (
        <>
          <div className="flex items-baseline justify-between">
            <span className="text-[12px] text-muted">موجودی</span>
            <span className="num text-xl font-extrabold">{fmtUsd(live.balance, 0)}</span>
          </div>
          <div className="flex flex-col gap-2.5 text-[12px]">
            {r.target.on && (
              <div className="flex flex-col gap-1">
                <div className="flex justify-between">
                  <span className="text-muted">هدف سود</span>
                  <span className="num">
                    {pctFa(Math.max(0, live.profitPct), 1)} از {pctFa(live.targetPct, 1)}
                  </span>
                </div>
                <Meter value={live.targetPct ? live.profitPct / live.targetPct : 0} tone="gain" />
              </div>
            )}
            {r.dailyLoss.on && (
              <div className="flex flex-col gap-1">
                <div className="flex justify-between">
                  <span className="text-muted">ضرر امروز</span>
                  <span className="num">
                    {pctFa(live.dayLossPct, 1)} از {pctFa(r.dailyLoss.pct, 1)}
                  </span>
                </div>
                <Meter value={live.dayLossPct / r.dailyLoss.pct} tone={live.dayLossPct / r.dailyLoss.pct >= 0.8 ? 'amber' : 'accent'} />
              </div>
            )}
            {r.maxLoss.on && (
              <div className="flex flex-col gap-1">
                <div className="flex justify-between">
                  <span className="text-muted">افت کل</span>
                  <span className="num">
                    {pctFa(live.drawdownPct, 1)} از {pctFa(r.maxLoss.pct, 1)}
                  </span>
                </div>
                <Meter value={live.drawdownPct / r.maxLoss.pct} tone={live.drawdownPct / r.maxLoss.pct >= 0.8 ? 'amber' : 'accent'} />
              </div>
            )}
          </div>
        </>
      )}

      {nextPhase && (
        <p className="rounded-xl bg-gain/10 px-3 py-2.5 text-[13px] leading-6">
          فاز {faDigits(account.phases.length)} پاس شد. فاز {faDigits(account.phases.length + 1)} از روز بعدِ همان نقطه‌ی بازار شروع می‌شود.
        </p>
      )}
      {account.status === 'failed' && phase.breach && <p className="rounded-xl border border-loss/40 bg-loss/10 px-3 py-2.5 text-[13px] leading-6">{breachText(phase.breach)}</p>}
      {account.status === 'passed' && live && (
        <div className="flex items-baseline justify-between">
          <span className="text-[12px] text-muted">سود فاز آخر</span>
          <span className="num text-xl font-extrabold text-gain">{pctFa(live.profitPct, 1)}</span>
        </div>
      )}

      <div className="mt-auto flex gap-2">
        {nextPhase ? (
          <button
            type="button"
            className="btn-primary min-h-[44px] flex-1"
            onClick={() => {
              const next = startPhase(account.id);
              if (next) go(`/replay/${currentPhase(next).sessionId}`);
            }}
          >
            شروع فاز {faDigits(account.phases.length + 1)}
          </button>
        ) : account.status === 'active' ? (
          <Link to={`/replay/${phase.sessionId}`} className="btn-primary min-h-[44px] flex-1">
            ادامه‌ی بک‌تست
          </Link>
        ) : (
          <Link to={`/prop/${account.id}#report`} className="btn-soft min-h-[44px] flex-1">
            کارنامه
          </Link>
        )}
        <Link to={`/prop/${account.id}`} className="btn-ghost min-h-[44px]">
          جزئیات
        </Link>
      </div>
    </article>
  );
}

export default function Prop() {
  const accounts = useStore((s) => s.propAccounts);
  const sessions = useStore((s) => s.sessions);
  const trades = useStore((s) => s.trades);
  const { canAddProp } = usePlan();
  const done = accounts.filter((a) => a.status === 'passed' || a.status === 'failed');
  const passed = accounts.filter((a) => a.status === 'passed').length;
  const failed = accounts.filter((a) => a.status === 'failed').length;

  return (
    <div className="mx-auto flex max-w-[1180px] flex-col gap-7 px-4 pb-16 pt-6 sm:px-6 lg:px-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl">
          <h1 className="text-2xl font-bold">چالش پراپ</h1>
          <p className="mt-1.5 text-sm leading-7 text-muted">
            یک حساب پراپ آزمایشی بگیرید، قوانین افت سرمایه و ریسک را خودتان تعیین کنید و با همان قوانین روی داده‌ی تاریخی بک‌تست بگیرید؛ بدون پرداخت واقعی.
          </p>
        </div>
        {canAddProp ? (
          <Link to="/prop/new" className="btn-primary min-h-[44px] rounded-xl px-5">
            <Plus size={17} /> خرید چالش آزمایشی
          </Link>
        ) : (
          <div className="flex max-w-sm flex-col items-start gap-2 sm:items-end">
            <span className="inline-flex items-center gap-1.5 text-[13px] text-muted">
              <Lock size={14} /> {FREE_PROP_MESSAGE}
            </span>
            <Link to="/billing" className="btn-soft">
              ارتقای اشتراک <ArrowLeft size={15} />
            </Link>
          </div>
        )}
      </header>

      {accounts.length > 0 && (
        <section aria-label="خلاصه" className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {[
            { label: 'حساب‌های فعال', value: fmtNum(accounts.filter((a) => a.status === 'active').length), tone: '' },
            { label: 'پاس‌شده', value: fmtNum(passed), tone: 'text-gain' },
            { label: 'ردشده', value: fmtNum(failed), tone: 'text-loss' },
            { label: 'نرخ موفقیت شما', value: done.length ? pctFa((passed / done.length) * 100, 0) : '—', tone: '' },
          ].map((x) => (
            <div key={x.label} className="card flex flex-col gap-1 px-4 py-3.5">
              <span className="text-[12px] text-muted">{x.label}</span>
              <span className={`num text-2xl font-extrabold ${x.tone}`}>{x.value}</span>
            </div>
          ))}
        </section>
      )}

      <section aria-labelledby="mine" className="flex flex-col gap-3">
        <h2 id="mine" className="text-lg font-bold">
          حساب‌های من
        </h2>
        {accounts.length ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {accounts.map((a) => (
              <AccountCard key={a.id} account={a} sessions={sessions} trades={trades} />
            ))}
          </div>
        ) : (
          <div className="card flex flex-col items-center px-6 py-12 text-center">
            <span className="mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-raised text-accent-ink">
              <Trophy size={26} />
            </span>
            <h3 className="text-base font-bold">هنوز حساب پراپی ندارید</h3>
            <p className="mt-1.5 max-w-md text-sm leading-7 text-muted">
              مثل خرید از یک پراپ‌فرم، ولی آزمایشی: اندازه‌ی حساب و قوانین را انتخاب کنید و چالش را روی ریپلی بگذرانید.
            </p>
            {canAddProp && (
              <Link to="/prop/new" className="btn-primary mt-5">
                <Plus size={16} /> خرید چالش آزمایشی
              </Link>
            )}
          </div>
        )}
      </section>

      <PartnerOffer placement="banner" />

      <section aria-labelledby="how" className="flex flex-col gap-3">
        <h2 id="how" className="text-lg font-bold">
          چطور کار می‌کند
        </h2>
        <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((s, i) => (
            <li key={s.title} className="card flex flex-col gap-1.5 p-4">
              <span className="num text-xl font-extrabold text-accent-ink">{faDigits(i + 1)}</span>
              <span className="text-sm font-bold">{s.title}</span>
              <span className="text-[12px] leading-6 text-muted">{s.text}</span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
