import { local, readJson } from '../lib/storage';
import { seededRng } from '../lib/market';
import { RULE_LABEL, newPhase, defaultPropRules, type PropAccount, type PropRuleId, type PropStatus } from '../lib/prop';
import type { Session, Trade } from '../lib/types';
import { BackendError, type PropAccountDetail, type PropOverviewReply } from './backend';
import {
  BUILTIN_LINKS,
  CLICK_ID,
  DEFAULT_PARTNER,
  cleanLink,
  cleanPartner,
  clickStats,
  clicksCsv,
  deviceOf,
  isPlacement,
  partnerVisible,
  propOverview,
  segmentOf,
  summarizePropAccounts,
  type PropAccountRow,
  type PropClick,
  type PropClickStats,
  type PropImpressions,
  type PropLink,
  type PropPartner,
  type PropPartnerAdmin,
  type PropPlacement,
  type PropSegment,
  type PublicPropPartner,
} from './propTracking';
import type { AccountUser } from './types';

/**
 * The prop simulator's server side for the hosted demo (services/localBackend): the partner firm, its
 * links, clicks and impressions kept in this browser, and the accounts read from each local account's
 * saved data. The sample users get a few generated accounts and clicks so the admin pages show something.
 */

export interface LocalProp {
  partner: PropPartner;
  postbackKey: string;
  links: PropLink[];
  clicks: PropClick[];
  impressions: PropImpressions;
  /** user:placement → the last day they were counted as having seen it */
  seen: Record<string, string>;
  /** Generated accounts of the sample users. */
  sample: PropAccountRow[];
}

interface Ctx {
  store: () => LocalProp | undefined;
  setStore: (p: LocalProp) => void;
  save: () => void;
  users: () => AccountUser[];
  me: () => AccountUser | null;
  requireAdmin: () => void;
  log: (action: string, target?: string) => void;
}

const DAY = 86_400_000;
const CLICK_GAP = 30 * 60_000;
const MAX_CLICKS = 20_000;
const today = () => new Date().toISOString().slice(0, 10);
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
/** The app's saved data of an account in this browser (store/useStore storeKey). */
const storeOf = (userId: string) =>
  readJson<{ state?: { propAccounts?: PropAccount[]; trades?: Trade[]; sessions?: Session[] } } | null>(local, `backtest-dashboard:v2:${userId}`, null)?.state ?? null;

function sampleRows(users: AccountUser[]): PropAccountRow[] {
  const rng = seededRng('prop-sample-v1');
  const sizes = [10_000, 25_000, 50_000, 100_000];
  const rules: PropRuleId[] = ['dailyLoss', 'dailyLoss', 'maxLoss', 'floatingRisk', 'time'];
  const out: PropAccountRow[] = [];
  const now = Date.now();
  for (const u of users.filter((x) => x.role !== 'admin' && x.id !== 'demo').slice(0, 18)) {
    const n = 1 + Math.floor(rng() * 2);
    for (let i = 0; i < n; i++) {
      const roll = rng();
      const status: PropStatus = roll < 0.55 ? 'failed' : roll < 0.8 ? 'active' : 'passed';
      const two = rng() < 0.7;
      const created = now - Math.floor(rng() * 28 * DAY);
      out.push({
        userId: u.id,
        accountId: `prop_s${out.length}`,
        number: `BTL-${30_000 + Math.floor(rng() * 60_000)}`,
        size: sizes[Math.floor(rng() * sizes.length)],
        programName: two ? 'دومرحله‌ای' : 'یک‌مرحله‌ای',
        rules: two ? 'روزانه ۵٪ · کل ۱۰٪' : 'روزانه ۴٪ · کل ۶٪ دنباله‌دار',
        status,
        phase: status === 'passed' ? (two ? 2 : 1) : two && rng() < 0.3 ? 2 : 1,
        phaseCount: two ? 2 : 1,
        profitPct:
          status === 'passed' ? 8 + Math.round(rng() * 400) / 100 : status === 'failed' ? -Math.round((3 + rng() * 6) * 100) / 100 : Math.round((rng() * 8 - 2) * 100) / 100,
        breach: status === 'failed' ? rules[Math.floor(rng() * rules.length)] : undefined,
        createdAt: created,
        updatedAt: created + Math.floor(rng() * 3 * DAY),
        passedPhase1: status === 'passed' || (two && rng() < 0.3),
        traded: status !== 'active' || rng() < 0.8,
      });
    }
  }
  return out;
}

function sampleClicks(rows: PropAccountRow[], users: AccountUser[]): { clicks: PropClick[]; impressions: PropImpressions } {
  const rng = seededRng('prop-clicks-v1');
  const now = Date.now();
  const clicks: PropClick[] = [];
  const impressions: PropImpressions = {};
  const segOf = (userId: string): PropSegment => {
    const mine = rows.filter((r) => r.userId === userId);
    if (!mine.length) return 'none';
    if (mine.some((r) => r.status === 'passed')) return 'passed';
    if (mine.some((r) => r.passedPhase1)) return 'phase1';
    if (mine.some((r) => r.status === 'active')) return 'active';
    return 'failed';
  };
  const placements: PropPlacement[] = ['banner', 'banner', 'banner', 'pass', 'pass', 'dashboard', 'report'];
  const slugOf: Record<PropPlacement, string> = { banner: 'prop-banner', pass: 'prop-pass', dashboard: 'prop-dash', report: 'prop-report', fail: 'prop-fail' };
  for (let d = 29; d >= 0; d--) {
    const day = new Date(now - d * DAY).toISOString().slice(0, 10);
    impressions[day] = { banner: 120 + Math.floor(rng() * 90), pass: 10 + Math.floor(rng() * 12), dashboard: 30 + Math.floor(rng() * 25), report: 6 + Math.floor(rng() * 8) };
    const n = 6 + Math.floor(rng() * 14);
    for (let i = 0; i < n; i++) {
      const u = users[Math.floor(rng() * users.length)];
      const placement = placements[Math.floor(rng() * placements.length)];
      const at = Date.parse(`${day}T00:00:00Z`) + Math.floor(rng() * DAY);
      if (at > now) continue;
      clicks.push({
        id: `cs${d}x${i}${Math.floor(rng() * 1e6).toString(36)}`,
        at,
        slug: slugOf[placement],
        placement,
        userId: u?.id,
        device: rng() < 0.6 ? 'mobile' : 'desktop',
        segment: u ? segOf(u.id) : 'guest',
        ...(rng() < 0.08 ? { converted: { at: at + 3_600_000, amount: [99, 149, 249][Math.floor(rng() * 3)] } } : {}),
      });
    }
    if (rng() < 0.5)
      clicks.push({ id: `cg${d}${Math.floor(rng() * 1e6).toString(36)}`, at: Date.parse(`${day}T18:00:00Z`), slug: 'tg-campaign', device: 'mobile', segment: 'guest' });
  }
  return { clicks: clicks.filter((c) => c.at <= now), impressions };
}

export function createLocalProp(ctx: Ctx) {
  function store(): LocalProp {
    let p = ctx.store();
    if (!p) {
      const users = ctx.users();
      const sample = sampleRows(users);
      const { clicks, impressions } = sampleClicks(sample, users);
      p = {
        partner: { ...DEFAULT_PARTNER(), enabled: true, name: 'پراپ‌فرم نمونه', url: 'https://example.com/', code: 'BTL20' },
        postbackKey: `pk_${Math.random().toString(36).slice(2, 14)}`,
        links: [
          ...BUILTIN_LINKS(),
          { id: 'link_tg', slug: 'tg-campaign', name: 'پست تلگرام', source: 'telegram', medium: 'post', campaign: 'prop', active: true, createdAt: Date.now() - 20 * DAY },
        ],
        clicks,
        impressions,
        seen: {},
        sample,
      };
      ctx.setStore(p);
      ctx.save();
    }
    return p;
  }

  /** Every prop account: the local accounts' (read from their saved data) and the generated ones. */
  function rows(): PropAccountRow[] {
    const users = ctx.users();
    const out: PropAccountRow[] = [];
    for (const u of users) {
      const st = storeOf(u.id);
      if (st) out.push(...summarizePropAccounts(u.id, st));
    }
    const named = new Map(users.map((u) => [u.id, u]));
    return [...out, ...store().sample].map((r) => ({ ...r, userName: named.get(r.userId)?.name, phone: named.get(r.userId)?.phone })).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  const segmentOfUser = (userId: string): PropSegment => {
    const st = storeOf(userId);
    if (st?.propAccounts?.length) return segmentOf(st.propAccounts);
    const sample = store().sample.filter((r) => r.userId === userId);
    if (!sample.length) return 'none';
    return sample.some((r) => r.status === 'passed') ? 'passed' : sample.some((r) => r.passedPhase1) ? 'phase1' : sample.some((r) => r.status === 'active') ? 'active' : 'failed';
  };

  const adminView = (): PropPartnerAdmin => {
    const p = store();
    const since = Date.now() - 30 * DAY;
    return {
      partner: clone(p.partner),
      postbackKey: p.postbackKey,
      links: p.links.map((l) => ({ ...l, clicks: p.clicks.filter((c) => c.slug === l.slug && c.at >= since).length })),
    };
  };

  const publicPartner = (): PublicPropPartner | null => {
    const p = store();
    const me = ctx.me();
    const paid = !!me && me.planId !== 'free';
    if (!partnerVisible(p.partner, me ? segmentOfUser(me.id) : 'none', paid || me?.role === 'admin')) return null;
    const links: PublicPropPartner['links'] = {};
    for (const l of p.links) if (l.placement && l.active) links[l.placement] = { slug: l.slug, source: l.source, medium: l.medium, campaign: l.campaign };
    return { ...clone(p.partner), links };
  };

  return {
    async propPartner(): Promise<PublicPropPartner | null> {
      return publicPartner();
    },
    async propClick(input: { id: string; placement: PropPlacement }): Promise<void> {
      if (!CLICK_ID.test(input.id) || !isPlacement(input.placement)) return;
      const p = store();
      const link = p.links.find((l) => l.placement === input.placement);
      if (!link) return;
      const me = ctx.me();
      const now = Date.now();
      // the same user on the same link within half an hour counts once
      if (me && p.clicks.some((c) => c.userId === me.id && c.slug === link.slug && now - c.at < CLICK_GAP)) return;
      p.clicks.push({
        id: input.id,
        at: now,
        slug: link.slug,
        placement: input.placement,
        userId: me?.id,
        device: deviceOf(navigator.userAgent),
        segment: me ? segmentOfUser(me.id) : 'guest',
      });
      if (p.clicks.length > MAX_CLICKS) p.clicks.splice(0, p.clicks.length - MAX_CLICKS);
      ctx.save();
    },
    async propImpressions(placements: PropPlacement[]): Promise<void> {
      const me = ctx.me();
      if (!me) return;
      const p = store();
      const day = today();
      let changed = false;
      for (const pl of placements.filter(isPlacement)) {
        const key = `${me.id}:${pl}`;
        if (p.seen[key] === day) continue;
        p.seen[key] = day;
        (p.impressions[day] ??= {})[pl] = (p.impressions[day][pl] ?? 0) + 1;
        changed = true;
      }
      if (changed) ctx.save();
    },
    admin: {
      async propOverview(q: { days: number; status?: string; q?: string; page?: number }): Promise<PropOverviewReply> {
        ctx.requireAdmin();
        const all = rows();
        const since = q.days > 0 ? Date.now() - q.days * DAY : 0;
        const term = (q.q ?? '').trim();
        const list = all.filter(
          (r) =>
            (!q.status || q.status === 'all' || r.status === q.status) &&
            (!term || r.number.includes(term.toUpperCase()) || (r.userName ?? '').includes(term) || (r.phone ?? '').includes(term)),
        );
        const page = Math.max(1, q.page ?? 1);
        return { ...propOverview(all, store().clicks, since, RULE_LABEL), rows: { items: list.slice((page - 1) * 20, page * 20), total: list.length } };
      },
      async propAccount(userId: string, accountId: string): Promise<PropAccountDetail> {
        ctx.requireAdmin();
        const row = rows().find((r) => r.userId === userId && r.accountId === accountId);
        if (!row) throw new BackendError('not_found', 'حساب پیدا نشد.');
        const st = storeOf(userId);
        const account = st?.propAccounts?.find((a) => a.id === accountId);
        if (account) {
          const ids = new Set(account.phases.map((p) => p.sessionId));
          return { row, account, trades: (st?.trades ?? []).filter((t) => ids.has(t.sessionId)) };
        }
        // a generated account: its summary only
        const phase = { ...newPhase('sample', row.size, row.createdAt), status: row.status };
        return {
          row,
          account: {
            id: row.accountId,
            number: row.number,
            size: row.size,
            program: 'two',
            programName: row.programName,
            rules: defaultPropRules(),
            phaseCount: row.phaseCount as 1 | 2,
            symbols: [],
            phases: [phase],
            status: row.status,
            createdAt: row.createdAt,
            updatedAt: row.updatedAt,
          },
          trades: [],
        };
      },
      async deletePropAccount(userId: string, accountId: string): Promise<void> {
        ctx.requireAdmin();
        const p = store();
        const before = p.sample.length;
        p.sample = p.sample.filter((r) => !(r.userId === userId && r.accountId === accountId));
        if (p.sample.length !== before) {
          ctx.log('حذف حساب پراپ', accountId);
          ctx.save();
          return;
        }
        const me = ctx.me();
        if (me?.id === userId) {
          const { useStore } = await import('../store/useStore');
          useStore.getState().deletePropAccount(accountId);
        } else {
          const raw = readJson<{ state?: { propAccounts?: PropAccount[]; sessions?: Session[]; trades?: Trade[] } } | null>(local, `backtest-dashboard:v2:${userId}`, null);
          const st = raw?.state;
          const account = st?.propAccounts?.find((a) => a.id === accountId);
          if (!raw || !st || !account) throw new BackendError('not_found', 'حساب پیدا نشد.');
          const ids = new Set(account.phases.map((x) => x.sessionId));
          st.propAccounts = (st.propAccounts ?? []).filter((a) => a.id !== accountId);
          st.sessions = (st.sessions ?? []).filter((s) => !ids.has(s.id));
          st.trades = (st.trades ?? []).filter((t) => !ids.has(t.sessionId));
          local.setItem(`backtest-dashboard:v2:${userId}`, JSON.stringify(raw));
        }
        ctx.log('حذف حساب پراپ', accountId);
      },
      async propPartner(): Promise<PropPartnerAdmin> {
        ctx.requireAdmin();
        return adminView();
      },
      async savePropPartner(input: PropPartner, opts?: { newKey?: boolean }): Promise<PropPartnerAdmin> {
        ctx.requireAdmin();
        const p = store();
        p.partner = cleanPartner(input);
        if (p.partner.enabled && !p.partner.url) throw new BackendError('invalid', 'آدرس سایت پراپ را با https:// وارد کنید.', 'url');
        if (opts?.newKey) p.postbackKey = `pk_${Math.random().toString(36).slice(2, 14)}`;
        ctx.log('تنظیم پراپ همکار', p.partner.name || '—');
        ctx.save();
        return adminView();
      },
      async savePropLink(input: Partial<PropLink>): Promise<PropPartnerAdmin> {
        ctx.requireAdmin();
        const p = store();
        const base = input.id ? p.links.find((l) => l.id === input.id) : undefined;
        if (input.id && !base) throw new BackendError('not_found', 'لینک پیدا نشد.');
        const link = cleanLink(input, base);
        if (!link) throw new BackendError('invalid', 'نشانی کوتاه فقط حروف کوچک انگلیسی، عدد و خط تیره (۲ تا ۴۰) و پارامترها فقط حروف انگلیسی، عدد، _ . -', 'slug');
        if (p.links.some((l) => l.slug === link.slug && l.id !== base?.id)) throw new BackendError('exists', 'این نشانی کوتاه قبلاً ساخته شده است.', 'slug');
        if (base) p.links = p.links.map((l) => (l.id === base.id ? link : l));
        else p.links.push({ ...link, id: `link_${Math.random().toString(36).slice(2, 10)}` });
        ctx.log(base ? 'ویرایش لینک پراپ' : 'ساخت لینک پراپ', link.slug);
        ctx.save();
        return adminView();
      },
      async deletePropLink(id: string): Promise<PropPartnerAdmin> {
        ctx.requireAdmin();
        const p = store();
        const link = p.links.find((l) => l.id === id);
        if (!link) throw new BackendError('not_found', 'لینک پیدا نشد.');
        if (link.placement) throw new BackendError('builtin', 'لینک جاهای نمایش حذف نمی‌شود؛ آن را غیرفعال کنید.');
        p.links = p.links.filter((l) => l.id !== id);
        ctx.log('حذف لینک پراپ', link.slug);
        ctx.save();
        return adminView();
      },
      async propStats(q: { days: number; slug?: string }): Promise<PropClickStats> {
        ctx.requireAdmin();
        const p = store();
        const users = ctx.users();
        const userSegments: Record<string, PropSegment> = {};
        for (const u of users) if (u.role !== 'admin') userSegments[u.id] = segmentOfUser(u.id);
        return clickStats({
          clicks: p.clicks,
          impressions: p.impressions,
          links: p.links,
          since: Date.now() - Math.max(1, q.days) * DAY,
          now: Date.now(),
          slug: q.slug || undefined,
          userSegments,
          names: Object.fromEntries(users.map((u) => [u.id, u.name])),
        });
      },
      async propClicksCsv(q: { days: number; slug?: string }): Promise<string> {
        ctx.requireAdmin();
        const p = store();
        const since = Date.now() - Math.max(1, q.days) * DAY;
        const names = Object.fromEntries(ctx.users().map((u) => [u.id, u.name]));
        const linkName = new Map(p.links.map((l) => [l.slug, l.name]));
        return clicksCsv(
          p.clicks
            .filter((c) => c.at >= since && (!q.slug || c.slug === q.slug))
            .map((c) => ({ ...c, userName: c.userId ? names[c.userId] : undefined, linkName: linkName.get(c.slug) })),
        );
      },
    },
  };
}
