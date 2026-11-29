import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config';
import { db } from './db';
import { HttpError, Reply, badRequest, notFound, type Ctx } from './http';
import type { AccountUser } from './shared';
import { DAY_MS, todayKey } from './util';
import { RULE_LABEL, type PropAccount } from '../../src/lib/prop';
import { onFreePlan } from '../../src/services/plan';
import {
  BUILTIN_LINKS,
  CLICK_ID,
  DEFAULT_PARTNER,
  cleanLink,
  cleanPartner,
  clickStats,
  clicksCsv,
  destinationUrl,
  deviceOf,
  isPlacement,
  partnerVisible,
  propOverview,
  segmentOf,
  summarizePropAccounts,
  type PropAccountRow,
  type PropClick,
  type PropImpressions,
  type PropLink,
  type PropPartner,
  type PropPartnerAdmin,
  type PropPlacement,
  type PropSegment,
  type PublicPropPartner,
} from '../../src/services/propTracking';
import type { WorkspaceData } from '../../src/services/workspace';

/**
 * The prop challenge simulator on the server (the accounts themselves are users' data, workspace.ts):
 *
 * - an index of every user's prop accounts for the admin panel (DATA_DIR/prop/index.json), refreshed
 *   whenever a user's data is saved;
 * - the partner prop firm offered to users, its tracking links, and what they did
 *   (DATA_DIR/prop/tracking.json): where the offer was seen (once a day per user and place), the
 *   clicks (in the app, and on campaign links /go/<slug> shared elsewhere), and the purchases the
 *   partner's site reports with the click's id (POST /api/go/conversion with the secret key).
 *
 * No IP address is kept: repeated anonymous clicks are recognised for half an hour by a hash held in memory.
 */

interface Tracking {
  partner: PropPartner;
  postbackKey: string;
  links: PropLink[];
  clicks: PropClick[];
  impressions: PropImpressions;
  /** user:placement → the last day counted */
  seen: Record<string, string>;
}

const DIR = () => join(config.dataDir, 'prop');
const INDEX = () => join(DIR(), 'index.json');
const TRACKING = () => join(DIR(), 'tracking.json');
const MAX_CLICKS = 50_000;
const CLICK_GAP = 30 * 60_000;
const newKey = () => `pk_${createHash('sha256').update(`${Math.random()}${Date.now()}${config.dataDir}`).digest('hex').slice(0, 24)}`;

let index: Record<string, PropAccountRow[]> | null = null;
let tracking: Tracking | null = null;
let timer: NodeJS.Timeout | null = null;
const recent = new Map<string, number>();

function readFile<T>(file: string): T | null {
  try {
    return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as T) : null;
  } catch (e) {
    console.error(`[prop] cannot read ${file}:`, (e as Error).message);
    return null;
  }
}

function idx(): Record<string, PropAccountRow[]> {
  return (index ??= readFile<Record<string, PropAccountRow[]>>(INDEX()) ?? {});
}

function tr(): Tracking {
  if (!tracking) {
    const t = readFile<Partial<Tracking>>(TRACKING());
    const links = t?.links ?? [];
    // the placements' own links are always there
    for (const b of BUILTIN_LINKS()) if (!links.some((l) => l.placement === b.placement)) links.push({ ...b, createdAt: Date.now() });
    tracking = {
      partner: t?.partner ? cleanPartner(t.partner) : DEFAULT_PARTNER(),
      postbackKey: t?.postbackKey ?? newKey(),
      links,
      clicks: t?.clicks ?? [],
      impressions: t?.impressions ?? {},
      seen: t?.seen ?? {},
    };
  }
  return tracking;
}

function writeAtomic(file: string, data: string) {
  mkdirSync(DIR(), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, data);
  renameSync(tmp, file);
}

/** Writes what changed now (also called on shutdown). */
export function flushProp() {
  if (timer) clearTimeout(timer);
  timer = null;
  if (index) writeAtomic(INDEX(), JSON.stringify(index));
  if (tracking) {
    // a day's "seen" marks are needed for that day only
    const today = todayKey();
    for (const [k, day] of Object.entries(tracking.seen)) if (day < today) delete tracking.seen[k];
    writeAtomic(TRACKING(), JSON.stringify(tracking));
  }
}
const later = () => {
  if (!timer) timer = setTimeout(flushProp, 1500);
};

// ---------- the accounts ----------

/** A user's saved data changed (workspace.ts): their accounts in the admin's index. */
export function storePropCopy(userId: string, data: WorkspaceData) {
  const rows = summarizePropAccounts(userId, data);
  const all = idx();
  if (!rows.length && !all[userId]) return;
  if (rows.length) all[userId] = rows;
  else delete all[userId];
  later();
}

export function dropPropCopy(userId: string) {
  const all = idx();
  if (!all[userId]) return;
  delete all[userId];
  later();
}

function segmentOfUser(userId: string): PropSegment {
  const rows = idx()[userId];
  if (!rows?.length) return 'none';
  return segmentOf(rows.map((r) => ({ status: r.status, phases: r.passedPhase1 ? [{ status: 'passed' }] : [] })) as never);
}

function namedRows(): PropAccountRow[] {
  const users = new Map(db().users.map((u) => [u.id, u]));
  return Object.values(idx())
    .flat()
    .filter((r) => users.has(r.userId))
    .map((r) => ({ ...r, userName: users.get(r.userId)!.name, phone: users.get(r.userId)!.phone }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/** GET /api/admin/prop/accounts: the overview and one page of the accounts. */
export function adminPropOverview(q: URLSearchParams) {
  const days = Math.max(0, Number(q.get('days')) || 30);
  const status = q.get('status') ?? 'all';
  const term = (q.get('q') ?? '').trim();
  const page = Math.max(1, Number(q.get('page')) || 1);
  const all = namedRows();
  const since = days ? Date.now() - days * DAY_MS : 0;
  const list = all.filter(
    (r) => (status === 'all' || r.status === status) && (!term || r.number.includes(term.toUpperCase()) || (r.userName ?? '').includes(term) || (r.phone ?? '').includes(term)),
  );
  return { ...propOverview(all, tr().clicks, since, RULE_LABEL), rows: { items: list.slice((page - 1) * 20, page * 20), total: list.length } };
}

export function adminPropRow(userId: string, accountId: string): PropAccountRow {
  const row = namedRows().find((r) => r.userId === userId && r.accountId === accountId);
  if (!row) throw notFound('حساب پیدا نشد.');
  return row;
}

export function accountTrades(data: WorkspaceData, account: PropAccount) {
  const ids = new Set(account.phases.map((p) => p.sessionId));
  return data.trades.filter((t) => ids.has(t.sessionId));
}

// ---------- the partner ----------

function publicPartner(user: AccountUser | undefined): PublicPropPartner | null {
  const t = tr();
  const paid = !!user && (!onFreePlan(user, todayKey()) || user.role === 'admin');
  if (!partnerVisible(t.partner, user ? segmentOfUser(user.id) : 'none', paid)) return null;
  const links: PublicPropPartner['links'] = {};
  for (const l of t.links) if (l.placement && l.active) links[l.placement] = { slug: l.slug, source: l.source, medium: l.medium, campaign: l.campaign };
  return { ...t.partner, links };
}

/** GET /api/prop/partner */
export const getPublicPartner = (user: AccountUser | undefined) => publicPartner(user);

/** POST /api/prop/click { id, placement }: a click in the app (the visitor goes on to the partner's site). */
export function recordClick(ctx: Ctx, user: AccountUser | undefined) {
  const id = String(ctx.body?.id ?? '');
  const placement = ctx.body?.placement;
  if (!CLICK_ID.test(id) || !isPlacement(placement)) throw badRequest('invalid', 'کلیک معتبر نیست.');
  const t = tr();
  const link = t.links.find((l) => l.placement === placement);
  if (!link || !link.active) return undefined;
  if (t.clicks.some((c) => c.id === id)) return undefined;
  const now = Date.now();
  const who = user?.id ?? anon(ctx);
  const key = `${who}:${link.slug}`;
  if (now - (recent.get(key) ?? 0) < CLICK_GAP) return undefined;
  recent.set(key, now);
  addClick({ id, at: now, slug: link.slug, placement, userId: user?.id, device: deviceOf(ctx.userAgent), segment: user ? segmentOfUser(user.id) : 'guest' });
  return undefined;
}

/** POST /api/prop/impressions { placements }: where the offer was shown (once a day per user and place). */
export function recordImpressions(ctx: Ctx, user: AccountUser) {
  const list: PropPlacement[] = Array.isArray(ctx.body?.placements) ? (ctx.body.placements as unknown[]).filter(isPlacement).slice(0, 10) : [];
  const t = tr();
  const day = todayKey();
  let changed = false;
  for (const pl of list) {
    const key = `${user.id}:${pl}`;
    if (t.seen[key] === day) continue;
    t.seen[key] = day;
    (t.impressions[day] ??= {})[pl] = (t.impressions[day][pl] ?? 0) + 1;
    changed = true;
  }
  if (changed) later();
  return undefined;
}

/** GET /go/:slug: a campaign link shared outside the app; counted, then on to the partner's site. */
export function goLink(ctx: Ctx, user: AccountUser | undefined): Reply {
  const t = tr();
  const link = t.links.find((l) => l.slug === String(ctx.params.slug ?? '').toLowerCase());
  if (!link || !link.active || !t.partner.url) throw notFound('این لینک وجود ندارد.');
  const now = Date.now();
  const who = user?.id ?? anon(ctx);
  const key = `${who}:${link.slug}`;
  const id = `c${now.toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  if (now - (recent.get(key) ?? 0) >= CLICK_GAP) {
    recent.set(key, now);
    addClick({ id, at: now, slug: link.slug, placement: link.placement, userId: user?.id, device: deviceOf(ctx.userAgent), segment: user ? segmentOfUser(user.id) : 'guest' });
  }
  const url = destinationUrl(t.partner, link, id);
  if (!url) throw notFound('این لینک وجود ندارد.');
  return Reply.redirect(url);
}

/** POST (or GET) /api/go/conversion { click_id, amount, key }: the partner's site reports a purchase. */
export function recordConversion(ctx: Ctx) {
  const v = { ...Object.fromEntries(ctx.query), ...(ctx.body ?? {}) } as Record<string, unknown>;
  const t = tr();
  if (String(v.key ?? '') !== t.postbackKey) throw new HttpError(403, 'forbidden', 'کلید نادرست است.');
  const click = t.clicks.find((c) => c.id === String(v.click_id ?? ''));
  if (!click) throw notFound('کلیک پیدا نشد.');
  const amount = Number(v.amount);
  click.converted = { at: Date.now(), ...(Number.isFinite(amount) && amount > 0 ? { amount: Math.round(amount * 100) / 100 } : {}) };
  later();
  return { ok: true };
}

function addClick(c: PropClick) {
  const t = tr();
  t.clicks.push(c);
  if (t.clicks.length > MAX_CLICKS) t.clicks.splice(0, t.clicks.length - MAX_CLICKS);
  for (const [k, at] of recent) if (Date.now() - at > CLICK_GAP) recent.delete(k);
  later();
}

/** A visitor who is not signed in, for half an hour (a hash, never stored). */
const anon = (ctx: Ctx) =>
  createHash('sha256')
    .update(`${ctx.ip}|${ctx.userAgent ?? ''}`)
    .digest('hex')
    .slice(0, 16);

// ---------- the admin ----------

function adminView(): PropPartnerAdmin {
  const t = tr();
  const since = Date.now() - 30 * DAY_MS;
  return { partner: t.partner, postbackKey: t.postbackKey, links: t.links.map((l) => ({ ...l, clicks: t.clicks.filter((c) => c.slug === l.slug && c.at >= since).length })) };
}

export const adminPartner = () => adminView();

export function savePartner(body: any): PropPartnerAdmin {
  const t = tr();
  const partner = cleanPartner(body?.partner);
  if (partner.enabled && !partner.url) throw badRequest('invalid', 'آدرس سایت پراپ را با https:// وارد کنید.', 'url');
  t.partner = partner;
  if (body?.newKey === true) t.postbackKey = newKey();
  later();
  return adminView();
}

export function saveLink(id: string | undefined, body: unknown): { view: PropPartnerAdmin; link: PropLink } {
  const t = tr();
  const base = id ? t.links.find((l) => l.id === id) : undefined;
  if (id && !base) throw notFound('لینک پیدا نشد.');
  const link = cleanLink(body, base);
  if (!link) throw badRequest('invalid', 'نشانی کوتاه فقط حروف کوچک انگلیسی، عدد و خط تیره (۲ تا ۴۰) و پارامترها فقط حروف انگلیسی، عدد، _ . -', 'slug');
  if (t.links.some((l) => l.slug === link.slug && l.id !== base?.id)) throw badRequest('exists', 'این نشانی کوتاه قبلاً ساخته شده است.', 'slug');
  if (base) t.links = t.links.map((l) => (l.id === base.id ? link : l));
  else {
    link.id = `link_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    t.links.push(link);
  }
  later();
  return { view: adminView(), link };
}

export function deleteLink(id: string): { view: PropPartnerAdmin; link: PropLink } {
  const t = tr();
  const link = t.links.find((l) => l.id === id);
  if (!link) throw notFound('لینک پیدا نشد.');
  if (link.placement) throw badRequest('builtin', 'لینک جاهای نمایش حذف نمی‌شود؛ آن را غیرفعال کنید.');
  t.links = t.links.filter((l) => l.id !== id);
  later();
  return { view: adminView(), link };
}

function userSegments(): Record<string, PropSegment> {
  const out: Record<string, PropSegment> = {};
  for (const u of db().users) if (u.role !== 'admin') out[u.id] = segmentOfUser(u.id);
  return out;
}

export function adminStats(q: URLSearchParams) {
  const t = tr();
  const days = Math.min(365, Math.max(1, Number(q.get('days')) || 30));
  return clickStats({
    clicks: t.clicks,
    impressions: t.impressions,
    links: t.links,
    since: Date.now() - days * DAY_MS,
    now: Date.now(),
    slug: q.get('slug') || undefined,
    userSegments: userSegments(),
    names: Object.fromEntries(db().users.map((u) => [u.id, u.name])),
  });
}

export function adminClicksCsv(q: URLSearchParams) {
  const t = tr();
  const days = Math.min(365, Math.max(1, Number(q.get('days')) || 30));
  const slug = q.get('slug') || undefined;
  const since = Date.now() - days * DAY_MS;
  const names = new Map(db().users.map((u) => [u.id, u.name]));
  const linkName = new Map(t.links.map((l) => [l.slug, l.name]));
  return {
    csv: clicksCsv(
      t.clicks
        .filter((c) => c.at >= since && (!slug || c.slug === slug))
        .map((c) => ({ ...c, userName: c.userId ? names.get(c.userId) : undefined, linkName: linkName.get(c.slug) })),
    ),
  };
}
