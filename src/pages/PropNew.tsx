import clsx from 'clsx';
import { Check, Lock, Sparkles } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { RulesEditor, Size, rulesList } from '../components/prop/propUi';
import { Link } from '../components/ui/AppLink';
import { DatePicker } from '../components/ui/DatePicker';
import { MultiSelect, Toggle } from '../components/ui/controls';
import { usePlan } from '../hooks/usePlan';
import { usePropPartner } from '../hooks/usePropPartner';
import { addDays, diffDays, fmtDayLong } from '../lib/calendar';
import { covered, intersectRanges, rangeOf, type DayRanges } from '../lib/coverage';
import { faDigits, fmtNum } from '../lib/format';
import { GROUP_LABELS, SYMBOLS, SYMBOL_MAP, dataEnd, dataStartOf } from '../lib/market';
import { useGo } from '../lib/nav';
import { PROP_PROGRAMS, PROP_SIZES, cleanPropRules, type PropProgram, type PropRules } from '../lib/prop';
import { FREE_PROP_MESSAGE } from '../services/plan';
import { useDataCoverage, useEnabledSymbols } from '../services/marketFeed';
import { toast, useStore } from '../store/useStore';

/**
 * Buying a prop challenge account, for free: its size, the program (one or two phases, the partner
 * firm's rules, or one's own), each rule on or off with its value, the symbols, and where in history
 * it starts (a random day by default, so the trader does not pick a stretch they know). The free plan
 * has one account, ever.
 */

/** Market days a phase should have ahead of it. */
const RUNWAY = 60;

const sizeLabel = (n: number) => `$${fmtNum(n / 1000)}K`;

/** A random day with `runway` days of data after it (the whole stretch when none is that long). */
function randomStart(avail: DayRanges | null, first: string, last: string, runway: number): string | null {
  const ranges: DayRanges = avail ?? [[first, last]];
  const long = ranges.filter(([a, b]) => diffDays(a, b) >= runway);
  const pool = long.length
    ? long.map(([a, b]) => [a, addDays(b, -runway)] as [string, string])
    : ranges.filter(([a, b]) => diffDays(a, b) >= 10).map(([a, b]) => [a, addDays(b, -10)] as [string, string]);
  const days = pool.reduce((s, [a, b]) => s + diffDays(a, b) + 1, 0);
  if (!days) return null;
  let pick = Math.floor(Math.random() * days);
  for (const [a, b] of pool) {
    const n = diffDays(a, b) + 1;
    if (pick < n) return addDays(a, pick);
    pick -= n;
  }
  return null;
}

export default function PropNew() {
  const go = useGo();
  const [params] = useSearchParams();
  const create = useStore((s) => s.createPropAccount);
  const retryOf = useStore((s) => s.propAccounts.find((a) => a.id === params.get('from')));
  const { canAddProp } = usePlan();
  const partner = usePropPartner();
  const enabledSymbols = useEnabledSymbols();

  const [size, setSize] = useState(retryOf?.size ?? 50_000);
  const [program, setProgram] = useState<PropProgram>(retryOf?.program ?? 'two');
  const [phaseCount, setPhaseCount] = useState<1 | 2>(retryOf?.phaseCount ?? 2);
  const [rules, setRules] = useState<PropRules>(() => cleanPropRules(retryOf?.rules ?? PROP_PROGRAMS.two.rules));
  const [symbols, setSymbols] = useState<string[]>(retryOf?.symbols ?? ['EURUSD']);
  const [random, setRandom] = useState(true);
  const [start, setStart] = useState('');
  const [touched, setTouched] = useState(false);

  const coverage = useDataCoverage(true);
  const avail = useMemo<DayRanges | null>(
    () => (coverage.ranges && symbols.length ? intersectRanges(symbols.map((sym) => coverage.ranges![sym] ?? [])) : null),
    [coverage.ranges, symbols],
  );
  // a few months of history before the start, for the chart
  const first = addDays(dataStartOf(...symbols), 30);
  const last = dataEnd();

  const programs: { id: PropProgram; name: string; hint: string }[] = [
    { id: 'one', name: PROP_PROGRAMS.one.name, hint: rulesList({ rules: PROP_PROGRAMS.one.rules, phaseCount: 1 }).slice(0, 3).join(' · ') },
    { id: 'two', name: PROP_PROGRAMS.two.name, hint: rulesList({ rules: PROP_PROGRAMS.two.rules, phaseCount: 2 }).slice(0, 3).join(' · ') },
    ...(partner ? [{ id: 'partner' as const, name: `قوانین ${partner.name}`, hint: 'دقیقاً قوانین چالش واقعی همکار ما' }] : []),
    { id: 'custom', name: 'سفارشی', hint: 'هر قانون را خودتان تنظیم کنید' },
  ];
  const pickProgram = (id: PropProgram) => {
    setProgram(id);
    if (id === 'one' || id === 'two') {
      setRules(cleanPropRules(PROP_PROGRAMS[id].rules));
      setPhaseCount(PROP_PROGRAMS[id].phases);
    } else if (id === 'partner' && partner) {
      setRules(cleanPropRules(partner.rules));
      setPhaseCount(partner.phaseCount);
    }
  };
  const programName = program === 'partner' && partner ? `قوانین ${partner.name}` : program === 'custom' ? 'سفارشی' : (PROP_PROGRAMS[program as 'one' | 'two']?.name ?? 'سفارشی');

  const symbolOptions = SYMBOLS.filter((s) => !enabledSymbols || enabledSymbols.has(s.id)).map((s) => ({ value: s.id, label: s.id, hint: s.name, group: GROUP_LABELS[s.group] }));

  const errors = useMemo(() => {
    const e: Record<string, string> = {};
    if (!symbols.length) e.symbols = 'حداقل یک نماد انتخاب کنید.';
    const missing = coverage.ranges ? symbols.filter((sym) => !coverage.ranges![sym]?.length) : [];
    if (missing.length) e.symbols = `داده‌ی چارت ${missing.map((sym) => SYMBOL_MAP[sym]?.ticker ?? sym).join('، ')} هنوز روی سرور نیست.`;
    else if (avail && symbols.length && !avail.length) e.symbols = 'این نمادها روز مشترکی با داده‌ی چارت ندارند.';
    if (!random) {
      if (!start) e.start = 'تاریخ شروع را انتخاب کنید.';
      else if (start < first) e.start = `تاریخ شروع از ${fmtDayLong(first)} به بعد باشد (تا چارت گذشته‌ی کافی داشته باشد).`;
      else if (avail && !covered(avail, start)) e.start = 'برای این روز داده‌ی چارت نداریم؛ روز دیگری انتخاب کنید.';
    }
    if (rules.target.on && phaseCount === 2 && !(rules.target.phase2 > 0)) e.rules = 'هدف سود فاز ۲ را وارد کنید.';
    return e;
  }, [symbols, coverage.ranges, avail, random, start, first, rules, phaseCount]);

  if (!canAddProp)
    return (
      <div className="mx-auto max-w-[720px] px-4 pb-16 pt-10 sm:px-6">
        <div className="card flex flex-col items-center px-6 py-12 text-center">
          <span className="mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-raised text-muted">
            <Lock size={26} />
          </span>
          <h1 className="text-xl font-bold">سقف حساب پراپ پلن رایگان</h1>
          <p className="mt-2 max-w-md text-sm leading-7 text-muted">{FREE_PROP_MESSAGE}</p>
          <div className="mt-6 flex gap-2">
            <Link to="/billing" className="btn-primary">
              <Sparkles size={16} /> ارتقای اشتراک
            </Link>
            <Link to="/prop" className="btn-ghost">
              بازگشت
            </Link>
          </div>
        </div>
      </div>
    );

  const submit = () => {
    setTouched(true);
    if (Object.keys(errors).length) return;
    const startDate = random ? randomStart(avail, first, last, RUNWAY) : start;
    if (!startDate) {
      toast('روزی با داده‌ی کافی برای این نمادها پیدا نشد؛ نماد دیگری انتخاب کنید.', 'error');
      return;
    }
    const endDate = avail ? (rangeOf(avail, startDate)?.[1] ?? last) : last;
    const account = create({ size, program, programName, rules: cleanPropRules(rules), phaseCount, symbols, startDate, endDate });
    toast(`حساب ${account.number} ساخته شد`, 'success');
    go(`/prop/${account.id}`);
  };

  const err = (k: string) => touched && errors[k] && <p className="mt-1.5 text-xs text-loss">{errors[k]}</p>;

  return (
    <div className="mx-auto flex max-w-[1180px] flex-col gap-6 px-4 pb-16 pt-6 sm:px-6 lg:px-8">
      <header>
        <nav className="text-[13px] text-muted" aria-label="مسیر">
          <Link to="/prop" className="hover:text-ink">
            چالش پراپ
          </Link>{' '}
          ‹ خرید آزمایشی
        </nav>
        <h1 className="mt-1 text-2xl font-bold">ساخت حساب پراپ آزمایشی</h1>
        <p className="mt-1 text-sm text-muted">مثل خرید از یک پراپ‌فرم، ولی بدون پرداخت. حساب بعد از تأیید فوراً ساخته می‌شود.</p>
      </header>

      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-col gap-5" style={{ flex: '999 1 560px' }}>
          <section aria-labelledby="size" className="card p-5">
            <h2 id="size" className="mb-3 text-[15px] font-bold">
              ۱. اندازه‌ی حساب
            </h2>
            <div role="radiogroup" aria-labelledby="size" className="grid grid-cols-3 gap-2 sm:grid-cols-6">
              {PROP_SIZES.map((n) => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={size === n}
                  onClick={() => setSize(n)}
                  dir="ltr"
                  className={clsx(
                    'num min-h-[52px] rounded-xl border text-[15px] font-bold transition',
                    size === n ? 'border-accent bg-accent/15' : 'border-line bg-bg hover:border-accent/50',
                  )}
                >
                  {sizeLabel(n)}
                </button>
              ))}
            </div>
          </section>

          <section aria-labelledby="program" className="card p-5">
            <h2 id="program" className="mb-3 text-[15px] font-bold">
              ۲. نوع چالش
            </h2>
            <div role="radiogroup" aria-labelledby="program" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {programs.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={program === p.id}
                  onClick={() => pickProgram(p.id)}
                  className={clsx(
                    'flex flex-col items-start gap-1 rounded-xl border p-3.5 text-start transition',
                    program === p.id ? 'border-accent bg-accent/15' : 'border-line bg-bg hover:border-accent/50',
                  )}
                >
                  <span className="text-sm font-bold">{p.name}</span>
                  <span className="text-[12px] leading-5 text-muted">{p.hint}</span>
                </button>
              ))}
            </div>
            {program === 'custom' && (
              <div className="mt-4 flex items-center gap-3">
                <span className="text-[13px] text-muted">تعداد فاز</span>
                <div role="radiogroup" aria-label="تعداد فاز" className="flex overflow-hidden rounded-xl border border-line">
                  {([1, 2] as const).map((n) => (
                    <button
                      key={n}
                      type="button"
                      role="radio"
                      aria-checked={phaseCount === n}
                      onClick={() => setPhaseCount(n)}
                      className={clsx('h-10 px-4 text-[13px] font-semibold', phaseCount === n ? 'bg-raised text-ink' : 'text-muted')}
                    >
                      {n === 1 ? 'یک‌مرحله‌ای' : 'دومرحله‌ای'}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          <section aria-labelledby="rules" className="card p-5">
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
              <h2 id="rules" className="text-[15px] font-bold">
                ۳. قوانین
              </h2>
              <span className="text-[12px] text-muted">هر قانون را روشن یا خاموش کنید؛ تغییر قوانینِ آماده، چالش را «سفارشی» می‌کند.</span>
            </div>
            <RulesEditor
              rules={rules}
              phaseCount={phaseCount}
              onChange={(r) => {
                setRules(r);
                if (program !== 'custom') setProgram('custom');
              }}
            />
            {err('rules')}
          </section>
        </div>

        <aside aria-label="خلاصه‌ی سفارش" className="flex w-full flex-col gap-4 lg:w-auto" style={{ flex: '1 1 320px', maxWidth: 440 }}>
          <section className="card flex flex-col gap-4 p-5">
            <h2 className="text-[15px] font-bold">خلاصه‌ی سفارش</h2>
            <dl className="flex flex-col gap-2 text-[13px]">
              <div className="flex justify-between gap-3">
                <dt className="text-muted">حساب</dt>
                <dd className="font-bold">
                  <Size n={size} /> · {programName}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted">فازها</dt>
                <dd>{phaseCount === 2 ? 'دو فاز' : 'یک فاز'}</dd>
              </div>
            </dl>
            <ul className="flex flex-col gap-1.5 text-[13px]">
              {rulesList({ rules, phaseCount }).map((x) => (
                <li key={x} className="flex items-center gap-2">
                  <Check size={14} className="shrink-0 text-gain" /> <span className="num">{x}</span>
                </li>
              ))}
            </ul>

            <div className="border-t border-line/60 pt-4">
              <label className="label" htmlFor="prop-symbols">
                نمادهای مجاز
              </label>
              <MultiSelect id="prop-symbols" values={symbols} options={symbolOptions} onChange={setSymbols} placeholder="نمادها را انتخاب کنید" />
              {err('symbols')}
            </div>
            <div className="flex items-center justify-between gap-3">
              <span>
                <span className="block text-[13px] font-bold">شروع از تاریخ تصادفی</span>
                <span className="block text-[12px] leading-5 text-muted">تا دوره‌ای را که می‌شناسید انتخاب نکنید (پیشنهادی)</span>
              </span>
              <Toggle checked={random} onChange={setRandom} label="شروع از تاریخ تصادفی" />
            </div>
            {!random && (
              <div>
                <label className="label" htmlFor="prop-start">
                  تاریخ شروع
                </label>
                <DatePicker
                  id="prop-start"
                  value={start}
                  onChange={setStart}
                  min={first}
                  max={addDays(last, -10)}
                  isDisabled={(k) => !!avail && !covered(avail, k)}
                  disabledReason="داده‌ی چارت ندارد"
                />
                {err('start')}
              </div>
            )}

            <div className="flex items-baseline justify-between border-t border-line/60 pt-4">
              <span className="text-[13px] text-muted">مبلغ</span>
              <span className="flex items-baseline gap-2">
                <span className="text-xl font-extrabold">رایگان</span>
                <span className="rounded-md border border-amber/50 px-1.5 text-[11px] font-bold text-amber">خرید آزمایشی</span>
              </span>
            </div>
            <button type="button" className="btn-primary min-h-[48px] text-[15px]" onClick={submit}>
              تأیید و ساخت حساب
            </button>
            <p className="text-[12px] leading-6 text-muted">
              این حساب فقط برای تمرین است. یک جلسه‌ی بک‌تست با موجودی <Size n={size} /> و همین قوانین ساخته می‌شود؛ برگشت به عقب در آن بسته است و قوانین بعد از ساخت عوض نمی‌شوند.
            </p>
            {coverage.loading && <p className="text-[12px] text-muted">در حال دریافت روزهایی که داده‌ی چارت دارند…</p>}
          </section>
          <p className="px-1 text-[12px] leading-6 text-muted">
            دوره‌ی هر فاز حداکثر تا {faDigits(RUNWAY)} روز بعد از شروع داده دارد؛ اگر نمادها داده‌ی کوتاه‌تری داشته باشند، چالش تا پایان داده‌ی موجود ادامه پیدا می‌کند.
          </p>
        </aside>
      </div>
    </div>
  );
}
