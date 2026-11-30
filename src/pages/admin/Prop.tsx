import clsx from 'clsx';
import { Copy, Download, KeyRound, Link2, Plus, Search, Trash2, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipProps } from 'recharts';
import { Badge, Loading, PageHeader, Pager, Stat, act, dateTime, useLoad } from '../../components/admin/kit';
import { PropEquityChart, RulesEditor, breachText, rulesList } from '../../components/prop/propUi';
import { ConfirmDialog, Modal } from '../../components/ui/Modal';
import { Select, Toggle } from '../../components/ui/controls';
import { useChartTheme } from '../../hooks/useChartTheme';
import { fmtPhone } from '../../lib/auth';
import { faDigits, fmtNum, fmtPct } from '../../lib/format';
import { RULE_LABEL, STATUS_LABEL, type PropStatus } from '../../lib/prop';
import { backend } from '../../services';
import { API_URL, mediaSrc } from '../../services/api';
import type { PropAccountDetail, PropOverviewReply } from '../../services/backend';
import {
  AUDIENCE_LABEL,
  PARTNER_LABEL,
  PLACEMENTS,
  PLACEMENT_LABEL,
  SEGMENT_LABEL,
  type PartnerAudience,
  type PartnerLabel,
  type PropAccountRow,
  type PropClickStats,
  type PropLink,
  type PropPartner,
  type PropPartnerAdmin,
} from '../../services/propTracking';
import { toast } from '../../store/useStore';

/**
 * «شبیه‌ساز پراپ» in the admin panel: the prop challenge accounts users made (with the funnel and why
 * accounts fail), the partner firm offered to users with its tracking links, and the clicks on it.
 */

type Tab = 'accounts' | 'partner' | 'clicks';
const TABS: { id: Tab; label: string }[] = [
  { id: 'accounts', label: 'نمای کلی و حساب‌ها' },
  { id: 'partner', label: 'پراپ همکار و لینک‌ها' },
  { id: 'clicks', label: 'آمار کلیک' },
];
const RANGES = [
  { value: '7', label: '۷ روز اخیر' },
  { value: '30', label: '۳۰ روز اخیر' },
  { value: '90', label: '۹۰ روز اخیر' },
  { value: '0', label: 'از ابتدا' },
];
const statusTone = (s: PropStatus) => (s === 'passed' ? 'gain' : s === 'failed' ? 'loss' : s === 'active' ? 'accent' : 'muted');
const k = (n: number) => `$${fmtNum(n / 1000)}K`;
const pct = (n: number) => `${fmtNum(n, 1)}٪`;

function Bars({ rows, tone }: { rows: { label: string; count: number; note?: string }[]; tone: 'accent' | 'loss' }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <ul className="flex flex-col gap-2.5 text-[13px]">
      {rows.map((r) => (
        <li key={r.label} className="grid grid-cols-[120px_1fr_auto] items-center gap-3">
          <span>{r.label}</span>
          <span className="h-3.5 rounded bg-raised">
            <span className={clsx('block h-3.5 rounded', tone === 'loss' ? 'bg-loss' : 'bg-accent')} style={{ width: `${(r.count / max) * 100}%`, minWidth: r.count ? 4 : 0 }} />
          </span>
          <span className="num min-w-[72px] text-end">
            {fmtNum(r.count)}
            {r.note ? ` · ${r.note}` : ''}
          </span>
        </li>
      ))}
    </ul>
  );
}

// ---------- accounts ----------

function AccountDetail({ userId, accountId, onClose, onDeleted }: { userId: string; accountId: string; onClose: () => void; onDeleted: () => void }) {
  const { data } = useLoad<PropAccountDetail>(() => backend.admin.propAccount(userId, accountId), [userId, accountId]);
  const [ask, setAsk] = useState(false);
  const a = data?.account;
  const last = a?.phases[a.phases.length - 1];
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={data ? `حساب ${data.row.number} · ${data.row.userName ?? ''}` : 'حساب پراپ'}
      footer={
        <>
          <button type="button" className="btn-ghost me-auto text-loss" onClick={() => setAsk(true)} disabled={!data}>
            <Trash2 size={15} /> حذف حساب
          </button>
          <button type="button" className="btn-soft" onClick={onClose}>
            بستن
          </button>
        </>
      }
    >
      {!data || !a || !last ? (
        <Loading />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2 text-[13px]">
            <Badge tone={statusTone(data.row.status)}>{STATUS_LABEL[data.row.status]}</Badge>
            <span className="num">
              {k(a.size)} · {a.programName} · فاز {faDigits(a.phases.length)} از {faDigits(a.phaseCount)}
            </span>
            {data.row.phone && <span className="num text-muted">{fmtPhone(data.row.phone)}</span>}
          </div>
          <p className="text-[12px] text-muted">قوانین: {rulesList(a).join(' · ')}</p>
          {last.breach && <p className="rounded-xl bg-loss/10 px-3 py-2 text-[13px]">{breachText(last.breach)}</p>}
          {data.trades.length > 0 && (
            <PropEquityChart
              initial={last.initial}
              trades={data.trades.filter((t) => t.sessionId === last.sessionId)}
              start={last.startCursor}
              target={null}
              floor={null}
              height={200}
            />
          )}
          <dl className="grid grid-cols-2 gap-3 text-[13px] sm:grid-cols-4">
            {[
              ['سود فاز فعلی', pct(data.row.profitPct)],
              ['بیشترین ضرر یک روز', pct(last.worstDayPct)],
              ['بیشترین افت', pct(last.worstDrawdownPct)],
              ['معاملات', fmtNum(data.trades.filter((t) => t.status === 'closed').length)],
            ].map(([x, y]) => (
              <div key={x} className="rounded-xl bg-raised/50 px-3 py-2">
                <dt className="text-[12px] text-muted">{x}</dt>
                <dd className="num font-bold">{y}</dd>
              </div>
            ))}
          </dl>
          <p className="text-[12px] text-muted">
            ساخته‌شده {dateTime(a.createdAt)} · آخرین تغییر {dateTime(a.updatedAt)}
          </p>
        </div>
      )}
      <ConfirmDialog
        open={ask}
        title="حذف حساب پراپ کاربر"
        message="حساب با جلسه‌ها و معاملاتش از داده‌های کاربر (در همه‌ی دستگاه‌هایش) حذف می‌شود. اگر پلن کاربر رایگان باشد، می‌تواند دوباره یک حساب بسازد."
        confirmLabel="حذف"
        onClose={() => setAsk(false)}
        onConfirm={async () => {
          if (await act(backend.admin.deletePropAccount(userId, accountId), 'حساب حذف شد')) onDeleted();
        }}
      />
    </Modal>
  );
}

function AccountsTab({ days }: { days: number }) {
  const [status, setStatus] = useState('all');
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<PropAccountRow | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setTerm(q), 300);
    return () => clearTimeout(t);
  }, [q]);
  const { data, loading, reload } = useLoad<PropOverviewReply>(() => backend.admin.propOverview({ days, status, q: term, page }), [days, status, term, page]);
  if (!data) return <Loading />;
  const made = data.funnel[0]?.count || 1;
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="حساب‌های ساخته‌شده" value={fmtNum(data.accounts)} />
        <Stat label="کاربران دارای حساب" value={fmtNum(data.users)} />
        <Stat label="در حال انجام" value={fmtNum(data.active)} />
        <Stat label="پاس کامل" value={`${fmtNum(data.passed)} (${fmtPct(data.accounts ? (data.passed / data.accounts) * 100 : 0, 0)})`} tone="gain" />
        <Stat label="کلیک روی پراپ همکار" value={fmtNum(data.clicks)} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card p-5" aria-labelledby="funnel">
          <h2 id="funnel" className="mb-3 text-[15px] font-bold">
            قیف حساب‌ها
          </h2>
          <Bars rows={data.funnel.map((f) => ({ label: f.label, count: f.count, note: f.id === 'made' ? undefined : fmtPct((f.count / made) * 100, 0) }))} tone="accent" />
          <p className="mt-3 text-[12px] text-muted">درصدها نسبت به حساب‌های ساخته‌شده؛ «کلیک پیشنهاد»: کاربرانی که بعد از پاس کامل روی لینک پراپ همکار زدند.</p>
        </section>
        <section className="card p-5" aria-labelledby="reasons">
          <h2 id="reasons" className="mb-3 text-[15px] font-bold">
            دلیل رد شدن حساب‌ها
          </h2>
          {data.reasons.length ? (
            <Bars rows={data.reasons.map((r) => ({ label: r.label, count: r.count, note: fmtPct((r.count / Math.max(1, data.failedCount)) * 100, 0) }))} tone="loss" />
          ) : (
            <p className="text-sm text-muted">در این بازه حسابی رد نشده است.</p>
          )}
          <p className="mt-3 text-[12px] text-muted">از {fmtNum(data.failedCount)} حساب ردشده در این بازه.</p>
        </section>
      </div>

      <section className="card p-5" aria-labelledby="accounts">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 id="accounts" className="text-[15px] font-bold">
            حساب‌ها
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative">
              <span className="sr-only">جست‌وجو</span>
              <Search size={15} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-faint" />
              <input className="field h-10 w-60 pr-9 text-[13px]" placeholder="نام، شماره یا شماره‌ی حساب" value={q} onChange={(e) => (setQ(e.target.value), setPage(1))} />
            </label>
            <div role="radiogroup" aria-label="وضعیت" className="flex gap-1">
              {['all', 'active', 'passed', 'failed', 'ended'].map((s) => (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={status === s}
                  onClick={() => (setStatus(s), setPage(1))}
                  className={clsx('h-10 rounded-xl px-3 text-[12px] font-semibold', status === s ? 'bg-raised text-ink' : 'text-muted hover:text-ink')}
                >
                  {s === 'all' ? 'همه' : STATUS_LABEL[s as PropStatus]}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="overflow-x-auto rounded-xl border border-line/70">
          <table className="w-full min-w-[860px] text-[13px]">
            <thead className="bg-raised/50 text-muted">
              <tr>
                {['کاربر', 'حساب', 'قوانین', 'وضعیت', 'سود / زیان', 'ساخته شده', ''].map((h, i) => (
                  <th key={i} scope="col" className="px-3 py-2.5 text-start font-semibold">
                    {h || <span className="sr-only">عملیات</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className={clsx(loading && 'opacity-60')}>
              {data.rows.items.map((r) => (
                <tr key={`${r.userId}:${r.accountId}`} className="border-t border-line/60">
                  <td className="px-3 py-2.5">
                    <span className="block font-semibold">{r.userName ?? '—'}</span>
                    {r.phone && <span className="num text-[11px] text-muted">{fmtPhone(r.phone)}</span>}
                  </td>
                  <td className="num px-3 py-2.5">
                    <span dir="ltr">{r.number}</span> · {k(r.size)}
                  </td>
                  <td className="px-3 py-2.5 text-muted">
                    {r.programName}
                    <span className="block text-[11px]">{r.rules}</span>
                  </td>
                  <td className="px-3 py-2.5">
                    <Badge tone={statusTone(r.status)}>
                      {r.status === 'active' && r.phaseCount > 1 ? `فاز ${faDigits(r.phase)}` : STATUS_LABEL[r.status]}
                      {r.breach ? ` · ${RULE_LABEL[r.breach]}` : ''}
                    </Badge>
                  </td>
                  <td className={clsx('num px-3 py-2.5', r.profitPct > 0 ? 'text-gain' : r.profitPct < 0 ? 'text-loss' : '')} dir="ltr">
                    {r.profitPct > 0 ? '+' : ''}
                    {fmtNum(r.profitPct, 2)}%
                  </td>
                  <td className="px-3 py-2.5 text-muted">{dateTime(r.createdAt)}</td>
                  <td className="px-3 py-2.5">
                    <button type="button" className="btn-ghost h-9 px-3 text-[12px]" onClick={() => setOpen(r)}>
                      مشاهده
                    </button>
                  </td>
                </tr>
              ))}
              {!data.rows.items.length && (
                <tr>
                  <td colSpan={7} className="px-3 py-8 text-center text-muted">
                    حسابی پیدا نشد.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Pager page={page} total={data.rows.total} pageSize={20} onPage={setPage} />
      </section>
      {open && (
        <AccountDetail
          userId={open.userId}
          accountId={open.accountId}
          onClose={() => setOpen(null)}
          onDeleted={() => {
            setOpen(null);
            void reload();
          }}
        />
      )}
    </div>
  );
}

// ---------- partner and links ----------

function LinkModal({ link, onClose, onSaved }: { link: Partial<PropLink>; onClose: () => void; onSaved: (v: PropPartnerAdmin) => void }) {
  const [v, setV] = useState({
    slug: link.slug ?? '',
    name: link.name ?? '',
    source: link.source ?? 'telegram',
    medium: link.medium ?? 'post',
    campaign: link.campaign ?? '',
    active: link.active !== false,
  });
  const set = (p: Partial<typeof v>) => setV((x) => ({ ...x, ...p }));
  return (
    <Modal
      open
      onClose={onClose}
      title={link.id ? 'ویرایش لینک' : 'لینک کمپین جدید'}
      footer={
        <>
          <button type="button" className="btn-ghost" onClick={onClose}>
            انصراف
          </button>
          <button
            type="button"
            className="btn-primary"
            onClick={async () => {
              const r = await act(backend.admin.savePropLink({ ...link, ...v }), 'لینک ذخیره شد');
              if (r) onSaved(r);
            }}
          >
            ذخیره
          </button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5 text-[13px]">
          <span className="label">نام</span>
          <input className="field" value={v.name} onChange={(e) => set({ name: e.target.value })} placeholder="مثلاً: پست تلگرام آذر" />
        </label>
        <label className="flex flex-col gap-1.5 text-[13px]">
          <span className="label">نشانی کوتاه</span>
          <input className="field" dir="ltr" value={v.slug} disabled={!!link.placement} onChange={(e) => set({ slug: e.target.value.toLowerCase() })} placeholder="tg-azar" />
        </label>
        <label className="flex flex-col gap-1.5 text-[13px]">
          <span className="label">utm_source</span>
          <input className="field" dir="ltr" value={v.source} onChange={(e) => set({ source: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1.5 text-[13px]">
          <span className="label">utm_medium</span>
          <input className="field" dir="ltr" value={v.medium} onChange={(e) => set({ medium: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1.5 text-[13px]">
          <span className="label">utm_campaign</span>
          <input className="field" dir="ltr" value={v.campaign} onChange={(e) => set({ campaign: e.target.value })} />
        </label>
        <div className="flex items-center justify-between gap-2 self-end rounded-xl border border-line/70 px-3 py-2.5 text-[13px]">
          فعال
          <Toggle checked={v.active} onChange={(x) => set({ active: x })} label="فعال" />
        </div>
      </div>
      <p className="mt-3 text-[12px] leading-6 text-muted">
        هر بار کسی این لینک را باز کند، کلیک ثبت می‌شود و به سایت پراپ (با همین پارامترها) می‌رود. لینک‌های کمپین برای جاهای بیرون از سایت‌اند: کانال تلگرام، اینستاگرام، پیامک.
      </p>
    </Modal>
  );
}

function PartnerTab() {
  const { data, setData } = useLoad<PropPartnerAdmin>(() => backend.admin.propPartner(), []);
  const [p, setP] = useState<PropPartner | null>(null);
  const [editing, setEditing] = useState<Partial<PropLink> | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (data) setP(data.partner);
  }, [data]);
  if (!data || !p) return <Loading />;
  const set = (patch: Partial<PropPartner>) => setP({ ...p, ...patch });
  const goUrl = (slug: string) => `${API_URL || location.origin}/go/${slug}`;
  const save = async (newKey = false) => {
    const r = await act(backend.admin.savePropPartner(p, { newKey }), newKey ? 'کلید تازه ساخته شد' : 'ذخیره شد');
    if (r) setData(r);
  };
  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card flex flex-col gap-4 p-5" aria-labelledby="partner">
          <div className="flex items-center justify-between gap-2">
            <h2 id="partner" className="text-[15px] font-bold">
              پراپ همکار
            </h2>
            <span className="flex items-center gap-2 text-[13px]">
              نمایش به کاربران
              <Toggle checked={p.enabled} onChange={(v) => set({ enabled: v })} label="نمایش پراپ همکار به کاربران" />
            </span>
          </div>
          <div className="flex items-center gap-3">
            {p.logoUrl ? (
              <img src={mediaSrc(p.logoUrl)} alt="لوگوی پراپ" className="h-14 w-14 rounded-xl border border-line object-contain" />
            ) : (
              <span className="grid h-14 w-14 place-items-center rounded-xl border border-dashed border-line text-[11px] text-muted">لوگو</span>
            )}
            {backend.mode === 'server' && (
              <>
                <input
                  ref={file}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/svg+xml"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    const m = await act(backend.admin.uploadMedia(f));
                    if (m) set({ logoUrl: m.url });
                    e.target.value = '';
                  }}
                />
                <button type="button" className="btn-soft" onClick={() => file.current?.click()}>
                  <Upload size={15} /> بارگذاری لوگو
                </button>
              </>
            )}
            <input
              className="field flex-1"
              dir="ltr"
              placeholder="https://…/logo.png"
              value={p.logoUrl}
              onChange={(e) => set({ logoUrl: e.target.value })}
              aria-label="آدرس لوگو"
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5">
              <span className="label">نام</span>
              <input className="field" value={p.name} onChange={(e) => set({ name: e.target.value })} />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="label">برچسب کنار پیشنهاد</span>
              <Select<PartnerLabel>
                value={p.label}
                onChange={(v) => set({ label: v })}
                options={(Object.keys(PARTNER_LABEL) as PartnerLabel[]).map((x) => ({ value: x, label: PARTNER_LABEL[x] }))}
              />
            </label>
            <label className="flex flex-col gap-1.5 sm:col-span-2">
              <span className="label">آدرس سایت</span>
              <input className="field" dir="ltr" placeholder="https://" value={p.url} onChange={(e) => set({ url: e.target.value })} />
            </label>
            <label className="flex flex-col gap-1.5 sm:col-span-2">
              <span className="label">متن پیشنهاد</span>
              <textarea className="field min-h-[72px] py-2" value={p.text} maxLength={400} onChange={(e) => set({ text: e.target.value })} />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="label">کد تخفیف</span>
              <input className="field" dir="ltr" value={p.code} onChange={(e) => set({ code: e.target.value })} />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="label">نمایش به</span>
              <Select<PartnerAudience>
                value={p.audience}
                onChange={(v) => set({ audience: v })}
                options={(Object.keys(AUDIENCE_LABEL) as PartnerAudience[]).map((x) => ({ value: x, label: AUDIENCE_LABEL[x] }))}
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/60 pt-3">
            <span className="text-[13px]">
              <span className="block font-bold">قوانین چالش همکار</span>
              <span className="block text-[12px] text-muted">{rulesList(p).join(' · ')}</span>
            </span>
            <button type="button" className="btn-soft" onClick={() => setRulesOpen(true)}>
              ویرایش قوانین
            </button>
          </div>
        </section>

        <section className="card flex flex-col p-5" aria-labelledby="places">
          <h2 id="places" className="mb-2 text-[15px] font-bold">
            جاهای نمایش پیشنهاد
          </h2>
          {PLACEMENTS.map((pl) => (
            <div key={pl.id} className="flex items-center gap-3 border-t border-line/60 py-3 first:border-t-0">
              <span className="flex-1">
                <span className="block text-[13px] font-bold">{pl.label}</span>
                <span className="block text-[12px] text-muted">{pl.hint}</span>
              </span>
              <Toggle checked={p.placements[pl.id]} onChange={(v) => set({ placements: { ...p.placements, [pl.id]: v } })} label={pl.label} />
            </div>
          ))}
          <button type="button" className="btn-primary mt-auto min-h-[44px]" onClick={() => void save()}>
            ذخیره‌ی تغییرات
          </button>
        </section>
      </div>

      <section className="card p-5" aria-labelledby="links">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="links" className="text-[15px] font-bold">
              لینک‌های ردیابی
            </h2>
            <p className="text-[12px] text-muted">کلیک‌ها اول در بک‌تست‌لب ثبت می‌شوند و بعد کاربر با پارامترهای UTM و شناسه‌ی کلیک (btl_click) به سایت همکار می‌رود.</p>
          </div>
          <button type="button" className="btn-soft" onClick={() => setEditing({})}>
            <Plus size={15} /> لینک کمپین جدید
          </button>
        </div>
        <div className="overflow-x-auto rounded-xl border border-line/70">
          <table className="w-full min-w-[820px] text-[13px]">
            <thead className="bg-raised/50 text-muted">
              <tr>
                {['نام', 'لینک', 'پارامترها', 'کلیک (۳۰ روز)', 'وضعیت', ''].map((h, i) => (
                  <th key={i} scope="col" className="px-3 py-2.5 text-start font-semibold">
                    {h || <span className="sr-only">عملیات</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.links.map((l) => (
                <tr key={l.id} className="border-t border-line/60">
                  <td className="px-3 py-2.5">
                    {l.name}
                    {l.placement && <span className="block text-[11px] text-muted">داخل سایت</span>}
                  </td>
                  <td className="px-3 py-2.5" dir="ltr">
                    <button
                      type="button"
                      className="inline-flex items-center gap-1.5 text-accent-ink hover:underline"
                      title="کپی لینک"
                      onClick={() => {
                        void navigator.clipboard?.writeText(goUrl(l.slug));
                        toast('لینک کپی شد');
                      }}
                    >
                      <Link2 size={14} /> /go/{l.slug} <Copy size={12} />
                    </button>
                  </td>
                  <td className="px-3 py-2.5 text-[12px] text-muted" dir="ltr">
                    {[l.source, l.medium, l.campaign].filter(Boolean).join(' · ')}
                  </td>
                  <td className="num px-3 py-2.5">{fmtNum(l.clicks)}</td>
                  <td className="px-3 py-2.5">
                    <Badge tone={l.active ? 'gain' : 'muted'}>{l.active ? 'فعال' : 'متوقف'}</Badge>
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex gap-1">
                      <button type="button" className="btn-ghost h-9 px-3 text-[12px]" onClick={() => setEditing(l)}>
                        ویرایش
                      </button>
                      {!l.placement && (
                        <button
                          type="button"
                          className="icon-btn text-loss"
                          aria-label={`حذف ${l.name}`}
                          onClick={async () => {
                            const r = await act(backend.admin.deletePropLink(l.id), 'لینک حذف شد');
                            if (r) setData(r);
                          }}
                        >
                          <Trash2 size={15} />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {backend.mode === 'demo' && <p className="mt-2 text-[12px] text-amber">در نسخه‌ی نمایشی سروری نیست؛ لینک‌های /go فقط روی سرور کار می‌کنند.</p>}

        <div className="mt-4 flex flex-col gap-2 rounded-xl bg-raised/50 p-4">
          <span className="flex items-center gap-2 text-[13px] font-bold">
            <KeyRound size={15} /> ثبت خرید در سایت همکار (اختیاری)
          </span>
          <p className="text-[12px] leading-6 text-muted">
            سایت همکار بعد از هر خرید، شناسه‌ی کلیکی را که با پارامتر btl_click گرفته به این آدرس بفرستد تا خریدها در آمار دیده شوند:
          </p>
          <code className="block overflow-x-auto rounded-lg bg-bg px-3 py-2 text-[12px]" dir="ltr">
            POST {API_URL || location.origin}/api/go/conversion {'{'} "click_id": "…", "amount": 99, "key": "{data.postbackKey}" {'}'}
          </code>
          <button type="button" className="btn-ghost w-fit text-[12px]" onClick={() => void save(true)}>
            ساخت کلید تازه
          </button>
        </div>
      </section>

      {editing && (
        <LinkModal
          link={editing}
          onClose={() => setEditing(null)}
          onSaved={(v) => {
            setData(v);
            setEditing(null);
          }}
        />
      )}
      {rulesOpen && (
        <Modal
          open
          onClose={() => setRulesOpen(false)}
          size="lg"
          title="قوانین چالش همکار"
          footer={
            <button type="button" className="btn-primary" onClick={() => setRulesOpen(false)}>
              تأیید (بعد ذخیره کنید)
            </button>
          }
        >
          <div className="mb-3 flex items-center gap-3 text-[13px]">
            <span className="text-muted">تعداد فاز</span>
            {([1, 2] as const).map((n) => (
              <button
                key={n}
                type="button"
                className={clsx('h-9 rounded-xl px-3', p.phaseCount === n ? 'bg-raised font-bold' : 'text-muted')}
                onClick={() => set({ phaseCount: n })}
              >
                {n === 1 ? 'یک‌مرحله‌ای' : 'دومرحله‌ای'}
              </button>
            ))}
          </div>
          <RulesEditor rules={p.rules} phaseCount={p.phaseCount} onChange={(r) => set({ rules: r })} />
        </Modal>
      )}
    </div>
  );
}

// ---------- clicks ----------

function DailyClicks({ data }: { data: PropClickStats['daily'] }) {
  const p = useChartTheme();
  const Tip = ({ active, payload }: TooltipProps<number, string>) => {
    if (!active || !payload?.length) return null;
    const r = payload[0].payload as PropClickStats['daily'][number];
    return (
      <div dir="rtl" className="rounded-xl border px-3 py-2 text-xs shadow-pop" style={{ background: p.tooltipBg, borderColor: p.tooltipBorder, color: p.text }}>
        <p className="mb-0.5 text-muted">{new Date(`${r.day}T12:00:00Z`).toLocaleDateString('fa-IR', { day: 'numeric', month: 'long' })}</p>
        <p className="num font-bold">
          {fmtNum(r.clicks)} کلیک · {fmtNum(r.users)} نفر
        </p>
      </div>
    );
  };
  return (
    <div className="chart-ltr" style={{ height: 240 }} role="img" aria-label={`کلیک روزانه، مجموع ${fmtNum(data.reduce((s, d) => s + d.clicks, 0))}`}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 12, right: 12, left: -16, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke={p.grid} strokeDasharray="4 4" />
          <XAxis
            dataKey="day"
            tick={{ fill: p.axis, fontSize: 11 }}
            tickLine={false}
            axisLine={{ stroke: p.grid }}
            minTickGap={40}
            tickFormatter={(d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('fa-IR', { day: 'numeric', month: 'short' })}
          />
          <YAxis allowDecimals={false} tick={{ fill: p.axis, fontSize: 11 }} tickLine={false} axisLine={false} width={40} />
          <Tooltip cursor={{ stroke: p.axis, strokeDasharray: '3 3' }} content={<Tip />} />
          <Line type="linear" dataKey="clicks" stroke={p.accent} strokeWidth={2} dot={false} activeDot={{ r: 5, stroke: p.surface, strokeWidth: 2 }} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function ClicksTab({ days }: { days: number }) {
  const [slug, setSlug] = useState('');
  const links = useLoad<PropPartnerAdmin>(() => backend.admin.propPartner(), []);
  const { data, loading } = useLoad<PropClickStats>(() => backend.admin.propStats({ days: days || 365, slug: slug || undefined }), [days, slug]);
  if (!data) return <Loading />;
  const maxCtr = Math.max(1, ...data.byLink.map((r) => r.ctr ?? 0));
  const exportCsv = async () => {
    const csv = await act(backend.admin.propClicksCsv({ days: days || 365, slug: slug || undefined }));
    if (csv === null) return;
    const url = URL.createObjectURL(new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `prop-clicks-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div className={clsx('flex flex-col gap-5', loading && 'opacity-70')}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <label className="flex items-center gap-2 text-[13px] text-muted">
          لینک
          <Select
            value={slug || '__all'}
            onChange={(v) => setSlug(v === '__all' ? '' : v)}
            options={[{ value: '__all', label: 'همه‌ی لینک‌ها' }, ...(links.data?.links ?? []).map((l) => ({ value: l.slug, label: l.name }))]}
          />
        </label>
        <button type="button" className="btn-soft" onClick={() => void exportCsv()}>
          <Download size={15} /> خروجی CSV
        </button>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="نمایش پیشنهاد" value={fmtNum(data.impressions)} />
        <Stat label="کلیک" value={fmtNum(data.clicks)} />
        <Stat label="نرخ کلیک داخل سایت" value={fmtPct(data.ctr, 1)} />
        <Stat label="کاربران یکتا" value={fmtNum(data.users)} />
        <Stat label="خرید در سایت همکار" value={fmtNum(data.conversions)} tone="gain" />
      </div>
      <section className="card p-5" aria-labelledby="daily">
        <h2 id="daily" className="mb-2 text-[15px] font-bold">
          کلیک روزانه
        </h2>
        <DailyClicks data={data.daily} />
      </section>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card p-5" aria-labelledby="by-link">
          <h2 id="by-link" className="mb-3 text-[15px] font-bold">
            بر اساس لینک و جای نمایش
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[440px] text-[13px]">
              <thead className="text-muted">
                <tr>
                  {['لینک', 'نمایش', 'کلیک', 'نرخ کلیک', 'خرید'].map((h) => (
                    <th key={h} scope="col" className="px-2 py-2 text-start font-semibold">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.byLink.map((r) => (
                  <tr key={r.slug} className="border-t border-line/60">
                    <td className="px-2 py-2">{r.placement ? PLACEMENT_LABEL[r.placement] : r.name}</td>
                    <td className="num px-2 py-2">{r.impressions === null ? '—' : fmtNum(r.impressions)}</td>
                    <td className="num px-2 py-2">{fmtNum(r.clicks)}</td>
                    <td className="px-2 py-2">
                      {r.ctr === null ? (
                        <span className="text-muted">بیرون از سایت</span>
                      ) : (
                        <span className="flex items-center gap-2">
                          <span className="h-2 flex-1 rounded bg-raised">
                            <span className="block h-2 rounded bg-accent" style={{ width: `${(r.ctr / maxCtr) * 100}%` }} />
                          </span>
                          <span className="num">{fmtPct(r.ctr, 1)}</span>
                        </span>
                      )}
                    </td>
                    <td className="num px-2 py-2">{fmtNum(r.conversions)}</td>
                  </tr>
                ))}
                {!data.byLink.length && (
                  <tr>
                    <td colSpan={5} className="px-2 py-6 text-center text-muted">
                      هنوز کلیکی ثبت نشده است.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
        <section className="card p-5" aria-labelledby="by-seg">
          <h2 id="by-seg" className="mb-3 text-[15px] font-bold">
            کلیک‌کننده‌ها بر اساس وضعیت پراپ
          </h2>
          <table className="w-full text-[13px]">
            <thead className="text-muted">
              <tr>
                {['کاربران', 'کلیک‌کرده', 'درصد'].map((h) => (
                  <th key={h} scope="col" className="px-2 py-2 text-start font-semibold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.bySegment.map((r) => (
                <tr key={r.segment} className="border-t border-line/60">
                  <td className="px-2 py-2">{SEGMENT_LABEL[r.segment]}</td>
                  <td className="num px-2 py-2">
                    {fmtNum(r.clickers)}
                    {r.users !== null ? ` از ${fmtNum(r.users)}` : ''}
                  </td>
                  <td className="num px-2 py-2 font-bold">{r.users ? fmtPct((r.clickers / r.users) * 100, 0) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
      <section className="card p-5" aria-labelledby="recent">
        <h2 id="recent" className="mb-3 text-[15px] font-bold">
          آخرین کلیک‌ها
        </h2>
        <div className="overflow-x-auto rounded-xl border border-line/70">
          <table className="w-full min-w-[720px] text-[13px]">
            <thead className="bg-raised/50 text-muted">
              <tr>
                {['زمان', 'کاربر', 'لینک', 'وضعیت پراپ کاربر', 'دستگاه', 'خرید'].map((h) => (
                  <th key={h} scope="col" className="px-3 py-2.5 text-start font-semibold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.recent.map((c) => (
                <tr key={c.id} className="border-t border-line/60">
                  <td className="px-3 py-2.5 text-muted">{dateTime(c.at)}</td>
                  <td className="px-3 py-2.5">{c.userName ?? <span className="text-muted">مهمان</span>}</td>
                  <td className="px-3 py-2.5">{c.linkName}</td>
                  <td className="px-3 py-2.5">{SEGMENT_LABEL[c.segment]}</td>
                  <td className="px-3 py-2.5">{c.device === 'mobile' ? 'موبایل' : 'دسکتاپ'}</td>
                  <td className="px-3 py-2.5">{c.converted ? <Badge tone="gain">ثبت شد</Badge> : <span className="text-muted">—</span>}</td>
                </tr>
              ))}
              {!data.recent.length && (
                <tr>
                  <td colSpan={6} className="px-3 py-8 text-center text-muted">
                    هنوز کلیکی ثبت نشده است.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[12px] text-muted">کلیک‌های پشت سر هم یک نفر روی یک لینک تا نیم ساعت یک بار شمرده می‌شوند. IP ذخیره نمی‌شود، فقط نوع دستگاه.</p>
      </section>
    </div>
  );
}

export default function AdminProp() {
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find((t) => t.id === params.get('tab'))?.id ?? 'accounts') as Tab;
  const [range, setRange] = useState('30');
  const days = Number(range);
  return (
    <div>
      <PageHeader
        title="شبیه‌ساز پراپ"
        text="حساب‌های چالش پراپ کاربران، پراپ همکاری که به آن‌ها معرفی می‌شود و آمار کلیک روی آن."
        actions={tab !== 'partner' && <Select value={range} onChange={setRange} options={RANGES} />}
      />
      <nav aria-label="بخش‌های شبیه‌ساز" className="mb-5 flex flex-wrap gap-1.5 border-b border-line pb-2.5">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-current={tab === t.id ? 'page' : undefined}
            onClick={() => setParams({ tab: t.id }, { replace: true })}
            className={clsx('h-10 rounded-xl px-3.5 text-[13px]', tab === t.id ? 'bg-raised font-bold text-ink' : 'text-muted hover:text-ink')}
          >
            {t.label}
          </button>
        ))}
      </nav>
      {tab === 'accounts' && <AccountsTab days={days} />}
      {tab === 'partner' && <PartnerTab />}
      {tab === 'clicks' && <ClicksTab days={days} />}
    </div>
  );
}
