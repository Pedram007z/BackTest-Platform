import { defaultPropRules, cleanPropRules, accountStatus, balanceAt, type PropAccount, type PropRuleId, type PropRules, type PropStatus, rulesSummary } from '../lib/prop';
import type { Session, Trade } from '../lib/types';

/**
 * The partner prop firm offered in the prop challenge section, the links to it and what they are
 * worth: where the offer was shown, the clicks on it (and, when the partner's site reports them, the
 * purchases they led to), and the prop accounts users made. Shared by the app (demo backend, pages) and
 * the API server.
 */

export type PropPlacement = 'banner' | 'pass' | 'dashboard' | 'report' | 'fail';

export const PLACEMENTS: { id: PropPlacement; label: string; hint: string }[] = [
  { id: 'banner', label: 'بنر صفحه‌ی چالش پراپ', hint: 'به همه‌ی بازدیدکنندگان بخش' },
  { id: 'pass', label: 'پنجره‌ی پاس شدن کامل چالش', hint: 'بیشترین احتمال کلیک' },
  { id: 'dashboard', label: 'کارت داشبورد', hint: 'بعد از پاس شدن فاز ۱، تا ۷ روز' },
  { id: 'report', label: 'کارنامه', hint: 'پایین کارنامه‌ی چالش' },
  { id: 'fail', label: 'بعد از رد شدن حساب', hint: 'پیشنهاد به کاربر ناموفق' },
];
export const PLACEMENT_LABEL = Object.fromEntries(PLACEMENTS.map((p) => [p.id, p.label])) as Record<PropPlacement, string>;
const PLACEMENT_IDS = new Set<string>(PLACEMENTS.map((p) => p.id));
export const isPlacement = (v: unknown): v is PropPlacement => typeof v === 'string' && PLACEMENT_IDS.has(v);

export type PartnerLabel = 'partner' | 'sponsor' | 'offer';
export const PARTNER_LABEL: Record<PartnerLabel, string> = { partner: 'همکار ما', sponsor: 'اسپانسر', offer: 'پیشنهاد ویژه' };
export type PartnerAudience = 'all' | 'passed' | 'paid';
export const AUDIENCE_LABEL: Record<PartnerAudience, string> = { all: 'همه‌ی کاربران', passed: 'فقط کسانی که حسابی را پاس کرده‌اند', paid: 'کاربران پلن پولی' };

export interface PropPartner {
  /** Shown to users at all. */
  enabled: boolean;
  name: string;
  /** Logo address (an uploaded image or any https address). */
  logoUrl: string;
  /** The partner's site; the tracking parameters are added to it. */
  url: string;
  text: string;
  code: string;
  label: PartnerLabel;
  audience: PartnerAudience;
  placements: Record<PropPlacement, boolean>;
  /** The partner's challenge, offered in the simulator as a program of its own. */
  rules: PropRules;
  phaseCount: 1 | 2;
}

/** A tracking link: a built-in placement's, or a campaign the admin made (Telegram posts, …). */
export interface PropLink {
  id: string;
  /** /go/<slug> */
  slug: string;
  name: string;
  placement?: PropPlacement;
  source: string;
  medium: string;
  campaign: string;
  active: boolean;
  createdAt: number;
}

/** What the app gets: the partner without the admin's secrets, and the placements' links. */
export interface PublicPropPartner extends PropPartner {
  links: Partial<Record<PropPlacement, Pick<PropLink, 'slug' | 'source' | 'medium' | 'campaign'>>>;
}

export interface PropPartnerAdmin {
  partner: PropPartner;
  /** The partner's site sends it with purchases (POST /api/go/conversion). */
  postbackKey: string;
  links: (PropLink & { clicks: number })[];
}

export interface PropClick {
  id: string;
  at: number;
  slug: string;
  placement?: PropPlacement;
  userId?: string;
  device: 'mobile' | 'desktop';
  /** The user's prop standing when they clicked. */
  segment: PropSegment;
  converted?: { at: number; amount?: number };
}

/** Per day (YYYY-MM-DD), per placement: how many users saw the offer. */
export type PropImpressions = Record<string, Partial<Record<PropPlacement, number>>>;

export type PropSegment = 'passed' | 'phase1' | 'active' | 'failed' | 'none' | 'guest';
export const SEGMENT_LABEL: Record<PropSegment, string> = {
  passed: 'پاس کامل',
  phase1: 'پاس فاز ۱',
  active: 'در حال انجام',
  failed: 'ردشده',
  none: 'بدون حساب پراپ',
  guest: 'مهمان (بیرون از سایت)',
};

export const DEFAULT_PARTNER = (): PropPartner => ({
  enabled: false,
  name: '',
  logoUrl: '',
  url: '',
  text: 'آماده‌ی حساب واقعی هستید؟ چالش واقعی را با تخفیف ویژه‌ی کاربران بک‌تست‌لب شروع کنید.',
  code: '',
  label: 'partner',
  audience: 'all',
  placements: { banner: true, pass: true, dashboard: true, report: true, fail: false },
  rules: defaultPropRules(),
  phaseCount: 2,
});

export const BUILTIN_LINKS = (): PropLink[] =>
  (
    [
      ['banner', 'prop-banner', 'banner'],
      ['pass', 'prop-pass', 'pass_modal'],
      ['dashboard', 'prop-dash', 'dashboard'],
      ['report', 'prop-report', 'report'],
      ['fail', 'prop-fail', 'failed'],
    ] as const
  ).map(([placement, slug, medium]) => ({
    id: `link_${placement}`,
    slug,
    name: PLACEMENT_LABEL[placement],
    placement,
    source: 'backtestlab',
    medium,
    campaign: 'prop_simulator',
    active: true,
    createdAt: 0,
  }));

// ---------- checking what the admin sends ----------

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const SAFE_URL = /^https?:\/\/[^\s"'<>]+$/i;
const LOGO_URL = /^(https?:\/\/[^\s"'<>]+|\/api\/media\/[A-Za-z0-9_.-]+)$/i;
const SLUG = /^[a-z0-9][a-z0-9-]{1,39}$/;
const PARAM = /^[A-Za-z0-9_.-]{0,60}$/;

export function cleanPartner(raw: unknown): PropPartner {
  const d = DEFAULT_PARTNER();
  const v = isObj(raw) ? raw : {};
  const url = str(v.url, 500);
  const logo = str(v.logoUrl, 500);
  const pl = isObj(v.placements) ? v.placements : {};
  return {
    enabled: v.enabled === true,
    name: str(v.name, 80),
    logoUrl: LOGO_URL.test(logo) ? logo : '',
    url: SAFE_URL.test(url) ? url : '',
    text: str(v.text, 400) || d.text,
    code: str(v.code, 40),
    label: v.label === 'sponsor' || v.label === 'offer' ? v.label : 'partner',
    audience: v.audience === 'passed' || v.audience === 'paid' ? v.audience : 'all',
    placements: Object.fromEntries(PLACEMENTS.map((p) => [p.id, typeof pl[p.id] === 'boolean' ? pl[p.id] : d.placements[p.id]])) as Record<PropPlacement, boolean>,
    rules: cleanPropRules(v.rules),
    phaseCount: v.phaseCount === 1 ? 1 : 2,
  };
}

/** A link the admin made or changed; null when its address or parameters are not valid. */
export function cleanLink(raw: unknown, base?: PropLink): PropLink | null {
  const v = isObj(raw) ? raw : {};
  const slug = str(v.slug, 40).toLowerCase();
  const source = str(v.source, 60);
  const medium = str(v.medium, 60);
  const campaign = str(v.campaign, 60);
  if (!SLUG.test(slug) || !PARAM.test(source) || !PARAM.test(medium) || !PARAM.test(campaign)) return null;
  return {
    id: base?.id ?? '',
    slug,
    name: str(v.name, 80) || slug,
    placement: base?.placement,
    source: source || 'backtestlab',
    medium,
    campaign,
    active: v.active !== false,
    createdAt: base?.createdAt ?? Date.now(),
  };
}

/** The partner's address with the link's tracking parameters and the click's id. */
export function destinationUrl(partner: Pick<PropPartner, 'url'>, link: Pick<PropLink, 'source' | 'medium' | 'campaign'>, clickId: string): string {
  if (!partner.url) return '';
  try {
    const u = new URL(partner.url);
    if (link.source) u.searchParams.set('utm_source', link.source);
    if (link.medium) u.searchParams.set('utm_medium', link.medium);
    if (link.campaign) u.searchParams.set('utm_campaign', link.campaign);
    u.searchParams.set('btl_click', clickId);
    return u.toString();
  } catch {
    return '';
  }
}

export const CLICK_ID = /^c[a-z0-9]{8,24}$/;
export const newClickId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
export const deviceOf = (userAgent: string | undefined): PropClick['device'] => (/Mobi|Android|iPhone|iPad/i.test(userAgent ?? '') ? 'mobile' : 'desktop');

/** Whether a user (by their prop standing and plan) is shown the offer. */
export function partnerVisible(p: Pick<PropPartner, 'enabled' | 'audience' | 'url'>, segment: PropSegment, paid: boolean): boolean {
  if (!p.enabled || !p.url) return false;
  if (p.audience === 'passed') return segment === 'passed' || segment === 'phase1';
  if (p.audience === 'paid') return paid;
  return true;
}

// ---------- the users' prop accounts ----------

/** A user's standing in the simulator: their best result so far. */
export function segmentOf(accounts: readonly Pick<PropAccount, 'status' | 'phases'>[]): PropSegment {
  if (!accounts.length) return 'none';
  if (accounts.some((a) => a.status === 'passed')) return 'passed';
  if (accounts.some((a) => a.phases.some((p) => p.status === 'passed'))) return 'phase1';
  if (accounts.some((a) => a.status === 'active')) return 'active';
  return 'failed';
}

export interface PropAccountRow {
  userId: string;
  userName?: string;
  phone?: string;
  accountId: string;
  number: string;
  size: number;
  programName: string;
  rules: string;
  status: PropStatus;
  /** 1-based: the phase now (or the last one). */
  phase: number;
  phaseCount: number;
  /** Closed profit of the current phase (% of its start). */
  profitPct: number;
  breach?: PropRuleId;
  createdAt: number;
  updatedAt: number;
  passedPhase1: boolean;
  traded: boolean;
}

/** One row per prop account of a user's saved data. */
export function summarizePropAccounts(userId: string, data: { propAccounts?: PropAccount[]; trades?: Trade[]; sessions?: Session[] }): PropAccountRow[] {
  const trades = data.trades ?? [];
  return (data.propAccounts ?? [])
    .filter((a) => Array.isArray(a?.phases) && a.phases.length)
    .map((a) => {
      const last = a.phases[a.phases.length - 1];
      const mine = trades.filter((t) => t.sessionId === last.sessionId);
      const allIds = new Set(a.phases.map((p) => p.sessionId));
      const status = accountStatus(a);
      return {
        userId,
        accountId: a.id,
        number: String(a.number ?? ''),
        size: Number(a.size) || 0,
        programName: String(a.programName ?? ''),
        rules: a.rules ? rulesSummary(cleanPropRules(a.rules)) : '',
        status,
        phase: a.phases.length,
        phaseCount: a.phaseCount === 1 ? 1 : 2,
        profitPct: last.initial ? Math.round(((balanceAt(last.initial, mine) - last.initial) / last.initial) * 10_000) / 100 : 0,
        breach: last.breach?.rule,
        createdAt: Number(a.createdAt) || 0,
        updatedAt: Number(a.updatedAt) || 0,
        passedPhase1: a.phases[0]?.status === 'passed',
        traded: trades.some((t) => allIds.has(t.sessionId) && (t.status === 'open' || t.status === 'closed')),
      };
    });
}

export interface PropOverview {
  accounts: number;
  users: number;
  active: number;
  passed: number;
  failed: number;
  clicks: number;
  funnel: { id: 'made' | 'traded' | 'phase1' | 'passed' | 'clicked'; label: string; count: number }[];
  reasons: { rule: PropRuleId; label: string; count: number }[];
  failedCount: number;
}

/** The overview of the accounts made since `since` (ms; 0: all), with the clicks counted from `clicks`. */
export function propOverview(rows: PropAccountRow[], clicks: PropClick[], since: number, ruleLabel: Record<PropRuleId, string>): PropOverview {
  const inRange = rows.filter((r) => r.createdAt >= since);
  const failed = inRange.filter((r) => r.status === 'failed');
  const reasons = (Object.keys(ruleLabel) as PropRuleId[])
    .map((rule) => ({ rule, label: ruleLabel[rule], count: failed.filter((r) => r.breach === rule).length }))
    .filter((r) => r.count)
    .sort((a, b) => b.count - a.count);
  const passedUsers = new Set(inRange.filter((r) => r.status === 'passed').map((r) => r.userId));
  const clickedPassed = new Set(clicks.filter((c) => c.at >= since && c.userId && passedUsers.has(c.userId)).map((c) => c.userId));
  return {
    accounts: inRange.length,
    users: new Set(inRange.map((r) => r.userId)).size,
    active: inRange.filter((r) => r.status === 'active').length,
    passed: inRange.filter((r) => r.status === 'passed').length,
    failed: failed.length,
    clicks: clicks.filter((c) => c.at >= since).length,
    funnel: [
      { id: 'made', label: 'ساخته شد', count: inRange.length },
      { id: 'traded', label: 'اولین معامله', count: inRange.filter((r) => r.traded).length },
      { id: 'phase1', label: 'پاس فاز ۱', count: inRange.filter((r) => r.passedPhase1 || (r.phaseCount === 1 && r.status === 'passed')).length },
      { id: 'passed', label: 'پاس کامل', count: inRange.filter((r) => r.status === 'passed').length },
      { id: 'clicked', label: 'کلیک پیشنهاد', count: clickedPassed.size },
    ],
    reasons,
    failedCount: failed.length,
  };
}

// ---------- click statistics ----------

export interface PropClickStats {
  impressions: number;
  clicks: number;
  /** Clicks on in-app placements per impression (%). */
  ctr: number;
  users: number;
  conversions: number;
  daily: { day: string; clicks: number; users: number }[];
  byLink: { slug: string; name: string; placement?: PropPlacement; impressions: number | null; clicks: number; ctr: number | null; conversions: number }[];
  bySegment: { segment: PropSegment; clickers: number; users: number | null }[];
  recent: (PropClick & { userName?: string; linkName: string })[];
}

const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * Statistics of the clicks and impressions since `since` (ms). `userSegments`: each user's prop
 * standing now; the users who clicked are counted by it too, so each share compares like with like
 * (the standing a click recorded is the fallback). `names`: user names for the recent list.
 */
export function clickStats(input: {
  clicks: PropClick[];
  impressions: PropImpressions;
  links: PropLink[];
  since: number;
  now: number;
  slug?: string;
  userSegments?: Record<string, PropSegment>;
  names?: Record<string, string>;
}): PropClickStats {
  const { since, now } = input;
  const clicks = input.clicks.filter((c) => c.at >= since && (!input.slug || c.slug === input.slug));
  const linkBySlug = new Map(input.links.map((l) => [l.slug, l]));
  const placementOfSlug = input.slug ? linkBySlug.get(input.slug)?.placement : undefined;
  const sinceDay = dayOf(since);
  const imp: Partial<Record<PropPlacement, number>> = {};
  for (const [day, counts] of Object.entries(input.impressions)) {
    if (day < sinceDay) continue;
    for (const [p, n] of Object.entries(counts) as [PropPlacement, number][]) {
      if (input.slug && p !== placementOfSlug) continue;
      imp[p] = (imp[p] ?? 0) + n;
    }
  }
  const impressions = Object.values(imp).reduce((s, n) => s + (n ?? 0), 0);
  const inApp = clicks.filter((c) => c.placement).length;
  const days: PropClickStats['daily'] = [];
  for (let t = Date.parse(`${sinceDay}T00:00:00Z`); t <= now; t += 86_400_000) {
    const day = dayOf(t);
    const of = clicks.filter((c) => dayOf(c.at) === day);
    days.push({ day, clicks: of.length, users: new Set(of.map((c) => c.userId ?? c.id)).size });
  }
  const slugs = new Set([...input.links.map((l) => l.slug), ...clicks.map((c) => c.slug)]);
  const byLink = [...slugs]
    .filter((slug) => !input.slug || slug === input.slug)
    .map((slug) => {
      const link = linkBySlug.get(slug);
      const n = clicks.filter((c) => c.slug === slug);
      const shown = link?.placement ? (imp[link.placement] ?? 0) : null;
      return {
        slug,
        name: link?.name ?? slug,
        placement: link?.placement,
        impressions: shown,
        clicks: n.length,
        ctr: shown ? Math.round((n.length / shown) * 1000) / 10 : null,
        conversions: n.filter((c) => c.converted).length,
      };
    })
    .filter((r) => r.clicks || r.impressions)
    .sort((a, b) => b.clicks - a.clicks);
  const segments: PropSegment[] = ['passed', 'phase1', 'active', 'failed', 'none', 'guest'];
  const now_ = input.userSegments ?? {};
  const segOf = (c: PropClick): PropSegment => (c.userId ? (now_[c.userId] ?? c.segment) : 'guest');
  const users: Partial<Record<PropSegment, number>> = {};
  for (const s of Object.values(now_)) users[s] = (users[s] ?? 0) + 1;
  const bySegment = segments
    .map((segment) => ({
      segment,
      clickers: new Set(clicks.filter((c) => segOf(c) === segment).map((c) => c.userId ?? c.id)).size,
      users: segment === 'guest' || !input.userSegments ? null : (users[segment] ?? 0),
    }))
    .filter((r) => r.clickers || r.users);
  return {
    impressions,
    clicks: clicks.length,
    ctr: impressions ? Math.round((inApp / impressions) * 1000) / 10 : 0,
    users: new Set(clicks.filter((c) => c.userId).map((c) => c.userId)).size,
    conversions: clicks.filter((c) => c.converted).length,
    daily: days,
    byLink,
    bySegment,
    recent: clicks
      .slice()
      .sort((a, b) => b.at - a.at)
      .slice(0, 50)
      .map((c) => ({ ...c, userName: c.userId ? input.names?.[c.userId] : undefined, linkName: linkBySlug.get(c.slug)?.name ?? c.slug })),
  };
}

/** The clicks as CSV (for the admin's export). */
export function clicksCsv(rows: (PropClick & { userName?: string; linkName?: string })[]): string {
  const esc = (v: unknown) => {
    const s = v === undefined || v === null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ['time', 'click_id', 'link', 'placement', 'user', 'segment', 'device', 'converted', 'amount'];
  return [
    head.join(','),
    ...rows.map((c) =>
      [
        new Date(c.at).toISOString(),
        c.id,
        c.linkName ?? c.slug,
        c.placement ?? '',
        c.userName ?? c.userId ?? '',
        c.segment,
        c.device,
        c.converted ? 'yes' : '',
        c.converted?.amount ?? '',
      ]
        .map(esc)
        .join(','),
    ),
  ].join('\n');
}
