import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startServer } from './harness';
import { priceAt, replayBars, tradingDayStart } from '../../src/lib/market';
import { balanceAt, checkPropStep, cleanPropRules, defaultPropRules, newPhase, phasePassed, propLive, tradingDays, type PropAccount, type PropRules } from '../../src/lib/prop';
import type { Trade } from '../../src/lib/types';
import { FREE_PROP_LIMIT, freePropAllowed, regularSessions } from '../../src/services/plan';
import type { WorkspacePatch } from '../../src/services/workspace';

const DAY = 86_400_000;
const FROM = Date.parse('2024-03-05T00:00:00Z');
const PV = 100_000;

function account(rules: Partial<PropRules>, size = 50_000): PropAccount {
  const r = { ...defaultPropRules(), ...rules };
  return {
    id: 'prop_t1',
    number: 'BTL-10001',
    size,
    program: 'custom',
    programName: 'سفارشی',
    rules: r,
    phaseCount: 2,
    symbols: ['EURUSD'],
    phases: [newPhase('se_t1', size, FROM)],
    status: 'active',
    createdAt: 1,
    updatedAt: 1,
  };
}

function trade(p: Partial<Trade>): Trade {
  return {
    id: 'tr_1',
    sessionId: 'se_t1',
    symbol: 'EURUSD',
    side: 'buy',
    orderType: 'market',
    status: 'open',
    entry: priceAt('EURUSD', FROM),
    sl: 0,
    tp: 0,
    lots: 1,
    initialLots: 1,
    pointValue: PV,
    risk: 0,
    riskPct: 1,
    placedTime: FROM,
    openTime: FROM,
    partials: [],
    executedAt: 1,
    ...p,
  };
}

/** A position big enough to lose `loss` dollars at its worst point of the day, on the side that loses more. */
function losing(loss: number): { t: Trade; firstAt: (limit: number) => number } {
  const entry = priceAt('EURUSD', FROM);
  const bars = replayBars('EURUSD', FROM, FROM + DAY);
  const down = entry - Math.min(...bars.map((b) => b.low));
  const up = Math.max(...bars.map((b) => b.high)) - entry;
  const side = down >= up ? 'buy' : 'sell';
  const lots = Math.round((loss / ((side === 'buy' ? down : up) * PV)) * 100) / 100;
  const t = trade({ side, entry, lots, initialLots: lots });
  // the end of the first bar whose worst price loses `limit` dollars
  const firstAt = (limit: number) => {
    for (const b of bars) {
      const worst = side === 'buy' ? (b.low - entry) * PV * lots : (entry - b.high) * PV * lots;
      if (-worst >= limit) return b.time + b.ms;
    }
    return -1;
  };
  return { t, firstAt };
}

test('rules from anywhere are kept in range', () => {
  const r = cleanPropRules({
    target: { on: true, phase1: 900, phase2: -3 },
    dailyLoss: { pct: 'x', base: 'balance' },
    maxLoss: { on: false, mode: 'trailing' },
    minDays: { days: 4.6 },
  });
  assert.equal(r.target.phase1, 100);
  assert.equal(r.target.phase2, 0);
  assert.equal(r.dailyLoss.pct, 5, 'a wrong value takes the default');
  assert.equal(r.dailyLoss.base, 'balance');
  assert.deepEqual(r.maxLoss, { on: false, pct: 10, mode: 'trailing' });
  assert.equal(r.minDays.days, 5);
});

test('floating risk: breaks at the first bar whose worst price goes past the limit, and every position gets its close price there', () => {
  const { t, firstAt } = losing(2_000);
  const a = account({ dailyLoss: { ...defaultPropRules().dailyLoss, on: false }, maxLoss: { ...defaultPropRules().maxLoss, on: false }, floatingRisk: { on: true, pct: 2 } });
  const step = checkPropStep(a, 0, [t], FROM, FROM + DAY);
  assert.ok(step.breach, 'the rule broke');
  assert.equal(step.breach!.rule, 'floatingRisk');
  assert.equal(step.breach!.at, firstAt(1_000), '2% of $50,000');
  assert.ok(step.breach!.value >= 2);
  assert.ok(Number.isFinite(step.breach!.closePrices[t.id]));
  assert.equal(step.phase.status, 'failed');
});

test('daily loss and overall drawdown: the daily limit breaks first when it is tighter', () => {
  const { t, firstAt } = losing(4_000);
  const a = account({ dailyLoss: { on: true, pct: 3, base: 'dayStart' }, maxLoss: { on: true, pct: 6, mode: 'static' }, floatingRisk: { on: false, pct: 2 } });
  const step = checkPropStep(a, 0, [t], FROM, FROM + DAY);
  assert.equal(step.breach?.rule, 'dailyLoss');
  assert.equal(step.breach?.at, firstAt(1_500));
  const loose = account({ dailyLoss: { on: true, pct: 9, base: 'dayStart' }, maxLoss: { on: true, pct: 4, mode: 'static' }, floatingRisk: { on: false, pct: 2 } });
  assert.equal(checkPropStep(loose, 0, [t], FROM, FROM + DAY).breach?.rule, 'maxLoss');
});

test('with the limits off nothing breaks, and the worst figures are still kept', () => {
  const { t } = losing(4_000);
  const a = account({ dailyLoss: { on: false, pct: 5, base: 'dayStart' }, maxLoss: { on: false, pct: 10, mode: 'static' }, floatingRisk: { on: false, pct: 2 } });
  const step = checkPropStep(a, 0, [t], FROM, FROM + DAY);
  assert.equal(step.breach, undefined);
  assert.equal(step.phase.status, 'active');
  assert.ok(step.phase.worstFloatingPct >= 7.9, `worst floating ${step.phase.worstFloatingPct}`);
  assert.ok(step.phase.minEquity <= 46_100);
});

test('the time limit ends a phase that has not passed', () => {
  const a = account({ maxDays: { on: true, days: 10 } });
  assert.equal(checkPropStep(a, 0, [], FROM, FROM + 9 * DAY).breach, undefined);
  const step = checkPropStep(a, 0, [], FROM, FROM + 11 * DAY);
  assert.equal(step.breach?.rule, 'time');
  assert.equal(step.breach?.at, FROM + 10 * DAY);
});

test('a new trading day starts at 17:00 New York with that moment’s balance', () => {
  const a = account({});
  const step = checkPropStep(a, 0, [], FROM, FROM + DAY);
  assert.equal(step.phase.day, tradingDayStart(FROM + DAY));
  assert.equal(new Date(step.phase.day).getUTCHours(), 22, '17:00 New York in winter is 22:00 UTC');
  assert.equal(step.phase.dayBalance, 50_000);
});

test('passing: closed profit at the target, enough trading days, nothing open', () => {
  const a = account({ target: { on: true, phase1: 8, phase2: 5 }, minDays: { on: true, days: 2 } });
  const closed = (id: string, day: number, pnl: number) =>
    trade({
      id,
      status: 'closed',
      lots: 0,
      openTime: FROM + day * DAY + 3_600_000,
      closeTime: FROM + day * DAY + 7_200_000,
      partials: [{ time: FROM + day * DAY + 7_200_000, price: 1, lots: 1, pnl }],
    });
  const one = [closed('a', 0, 4_100)];
  assert.equal(phasePassed(a, 0, one), false, 'target not reached');
  const two = [closed('a', 0, 4_100), closed('b', 0, 50)];
  assert.equal(tradingDays(two), 1);
  assert.equal(phasePassed(a, 0, two), false, 'one trading day of two');
  const three = [closed('a', 0, 4_100), closed('b', 1, 50)];
  assert.equal(balanceAt(50_000, three), 54_150);
  assert.equal(phasePassed(a, 0, three), true);
  assert.equal(phasePassed(a, 0, [...three, trade({ id: 'c' })]), false, 'a position still open');
  assert.equal(phasePassed(account({ target: { on: false, phase1: 8, phase2: 5 } }), 0, three), false, 'no target: never passes by itself');
});

test('the live panel: profit, target, limits used', () => {
  const a = account({});
  const live = propLive(a, 0, [trade({ id: 'x', status: 'closed', lots: 0, partials: [{ time: FROM, price: 1, lots: 1, pnl: -1_000 }] })], FROM);
  assert.equal(live.balance, 49_000);
  assert.equal(live.profitPct, -2);
  assert.equal(live.targetPct, 8);
  assert.equal(live.drawdownPct, 2);
  assert.equal(live.maxFloor, 45_000);
});

test('free plan limits: one prop account ever, prop phases not counted as sessions', () => {
  assert.equal(FREE_PROP_LIMIT, 1);
  assert.equal(freePropAllowed(new Set(), [{ id: 'p1' }]), true);
  assert.equal(freePropAllowed(new Set(['p1']), [{ id: 'p1' }]), true, 'the one there may change');
  assert.equal(freePropAllowed(new Set(['p1']), []), true);
  assert.equal(freePropAllowed(new Set(['p1']), [{ id: 'p2' }]), false, 'deleted, then another: refused');
  assert.equal(freePropAllowed(new Set(), [{ id: 'p1' }, { id: 'p2' }]), false);
  assert.deepEqual(
    regularSessions([{ id: 's1' }, { id: 's2' }, { id: 's3' }], [{ phases: [{ sessionId: 's2' }, { sessionId: 's3' }] }]).map((s) => s.id),
    ['s1'],
  );
});

// ---------- the server ----------

let s: Awaited<ReturnType<typeof startServer>>;
let admin: { token: string; user: any };
before(async () => {
  s = await startServer({ OTP_DEV_ECHO: 'true' });
  admin = await s.signIn('09120000001', 'مدیر');
});
after(() => s.stop());

const session = (id: string, propId?: string) =>
  ({
    id,
    name: id,
    balance: 50_000,
    symbols: ['EURUSD'],
    startDate: '2024-03-05',
    endDate: '2024-06-01',
    cursor: FROM,
    timeframe: '15m',
    activeSymbol: 'EURUSD',
    createdAt: 1,
    notes: '',
    ...(propId ? { propId } : {}),
  }) as any;
const prop = (id: string, sessionId: string) => ({ ...account({}), id, phases: [newPhase(sessionId, 50_000, FROM)] }) as any;

test('server: a free account makes one prop account, cannot make another after deleting it, and its phase is not its one session', async () => {
  const u = await s.signIn('09130002233', 'کاربر رایگان');
  assert.equal((await s.call('PUT', `/api/admin/users/${u.user.id}`, { planId: 'free' }, admin.token)).status, 200);
  let rev = 0;
  let n = 0;
  const push = async (patch: WorkspacePatch) => {
    const r = await s.call('POST', '/api/me/workspace', { baseRev: rev, pid: `pid_prop_${++n}`, patch }, u.token);
    if (r.status === 200) rev = r.data.rev;
    return r;
  };
  // the prop account and its phase, then the one regular session the free plan has
  assert.equal((await push({ upsert: { sessions: [session('se_p1', 'prop_a')], propAccounts: [prop('prop_a', 'se_p1')] } })).status, 200);
  assert.equal((await push({ upsert: { sessions: [session('se_r1')] } })).status, 200, 'the phase does not use up the free session');
  assert.equal((await push({ upsert: { sessions: [session('se_r2')] } })).status, 403, 'still one regular session');
  // the account may go on changing
  assert.equal((await push({ upsert: { propAccounts: [{ ...prop('prop_a', 'se_p1'), updatedAt: 2 }] } })).status, 200);
  // a second one: refused, also after deleting the first
  const second = await push({ upsert: { sessions: [session('se_p2', 'prop_b')], propAccounts: [prop('prop_b', 'se_p2')] } });
  assert.equal(second.status, 403);
  assert.equal(second.data.error ?? second.data.code, 'plan_limit');
  assert.equal((await push({ remove: { propAccounts: ['prop_a'], sessions: ['se_p1'] } })).status, 200);
  assert.equal((await push({ upsert: { sessions: [session('se_p3', 'prop_c')], propAccounts: [prop('prop_c', 'se_p3')] } })).status, 403, 'deleting does not give the place back');
  // a paid plan has no limit
  assert.equal((await s.call('PUT', `/api/admin/users/${u.user.id}`, { planId: 'pro-3m', planEndsAt: '2099-01-01' }, admin.token)).status, 200);
  assert.equal((await push({ upsert: { sessions: [session('se_p3', 'prop_c')], propAccounts: [prop('prop_c', 'se_p3')] } })).status, 200);
  assert.equal((await push({ upsert: { sessions: [session('se_p4', 'prop_d')], propAccounts: [prop('prop_d', 'se_p4')] } })).status, 200);
});

test('server: malformed prop accounts are left out', async () => {
  const u = await s.signIn('09130002244', 'کاربر');
  const r = await s.call(
    'POST',
    '/api/me/workspace',
    {
      baseRev: 0,
      pid: 'pid_prop_bad1',
      patch: {
        upsert: {
          propAccounts: [
            { id: 'p_ok', phases: [{ sessionId: 'se_1' }] },
            { id: 'p_bad', phases: 'x' },
            { id: 'p_many', phases: [{ sessionId: 'a' }, { sessionId: 'b' }, { sessionId: 'c' }] },
          ],
        },
      },
    },
    u.token,
  );
  assert.equal(r.status, 200);
  const got = await s.call('GET', '/api/me/workspace', undefined, u.token);
  assert.deepEqual(
    got.data.data.propAccounts.map((a: any) => a.id),
    ['p_ok'],
  );
});

test('server: the partner offer, its clicks, impressions, campaign links and purchases', async () => {
  const u = await s.signIn('09130002255', 'کاربر پیشنهاد');
  // nothing offered until the admin sets a partner
  assert.equal((await s.call('GET', '/api/prop/partner', undefined, u.token)).data, null);
  const base = (await s.call('GET', '/api/admin/prop/partner', undefined, admin.token)).data;
  assert.equal(base.links.length >= 5, true, 'each placement has its link');
  assert.equal(
    (await s.call('PUT', '/api/admin/prop/partner', { partner: { ...base.partner, enabled: true, url: 'javascript:alert(1)' } }, admin.token)).status,
    400,
    'a safe https address is needed',
  );
  const saved = await s.call(
    'PUT',
    '/api/admin/prop/partner',
    { partner: { ...base.partner, enabled: true, name: 'پراپ آزمایشی', url: 'https://prop.example/ch', code: 'BTL20' } },
    admin.token,
  );
  assert.equal(saved.status, 200);

  const pub = await s.call('GET', '/api/prop/partner', undefined, u.token);
  assert.equal(pub.data.name, 'پراپ آزمایشی');
  assert.equal(pub.data.links.pass.slug, 'prop-pass');
  assert.equal('postbackKey' in pub.data, false, 'the key stays with the admin');

  // a click in the app counts once in half an hour
  assert.equal((await s.call('POST', '/api/prop/click', { id: 'cabc12345678', placement: 'pass' }, u.token)).status, 204);
  await s.call('POST', '/api/prop/click', { id: 'cabc12345679', placement: 'pass' }, u.token);
  assert.equal((await s.call('POST', '/api/prop/click', { id: 'bad id', placement: 'pass' }, u.token)).status, 400);
  // shown at two places, the banner twice: counted once a day each
  await s.call('POST', '/api/prop/impressions', { placements: ['pass', 'banner', 'banner', 'nowhere'] }, u.token);
  await s.call('POST', '/api/prop/impressions', { placements: ['banner'] }, u.token);

  // a campaign link shared outside: counted, then on to the partner with the tracking parameters
  const link = await s.call('POST', '/api/admin/prop/links', { slug: 'tg-test', name: 'تلگرام', source: 'telegram', medium: 'post', campaign: 'azar' }, admin.token);
  assert.equal(link.status, 200);
  assert.equal((await s.call('POST', '/api/admin/prop/links', { slug: 'tg-test', source: 'x' }, admin.token)).status, 400, 'one slug, one link');
  const go = await s.call('GET', '/go/tg-test');
  assert.equal(go.status, 302);
  const to = new URL(go.headers.get('location')!);
  assert.equal(to.origin + to.pathname, 'https://prop.example/ch');
  assert.equal(to.searchParams.get('utm_source'), 'telegram');
  assert.equal(to.searchParams.get('utm_campaign'), 'azar');
  const clickId = to.searchParams.get('btl_click')!;
  assert.match(clickId, /^c[a-z0-9]+$/);
  assert.equal((await s.call('GET', '/go/nothing-here')).status, 404);

  // the partner's site reports a purchase with the click's id and the key
  const key = saved.data.postbackKey;
  assert.equal((await s.call('POST', '/api/go/conversion', { click_id: clickId, amount: 99, key: 'wrong' })).status, 403);
  assert.equal((await s.call('POST', '/api/go/conversion', { click_id: clickId, amount: 99, key })).status, 200);

  const stats = (await s.call('GET', '/api/admin/prop/stats?days=30', undefined, admin.token)).data;
  assert.equal(stats.clicks, 2, 'the app click and the campaign click');
  assert.equal(stats.impressions, 2);
  assert.equal(stats.conversions, 1);
  assert.equal(stats.users, 1);
  const pass = stats.byLink.find((r: any) => r.slug === 'prop-pass');
  assert.deepEqual([pass.impressions, pass.clicks, pass.ctr], [1, 1, 100]);
  assert.equal(stats.recent[0].slug === 'tg-test' || stats.recent[1].slug === 'tg-test', true);
  const csv = (await s.call('GET', '/api/admin/prop/clicks?days=30', undefined, admin.token)).data.csv as string;
  assert.equal(csv.split('\n').length, 3);
  assert.match(csv, /^time,click_id,link/);
  // only admins
  assert.equal((await s.call('GET', '/api/admin/prop/stats', undefined, u.token)).status, 403);
});

test('server: the admin sees users’ prop accounts and can remove one (giving a free user their place back)', async () => {
  const { flushWorkspaces } = await import('../src/workspace');
  const u = await s.signIn('09130002266', 'کاربر پراپ');
  assert.equal((await s.call('PUT', `/api/admin/users/${u.user.id}`, { planId: 'free' }, admin.token)).status, 200);
  const push = (rev: number, pid: string, patch: WorkspacePatch) => s.call('POST', '/api/me/workspace', { baseRev: rev, pid, patch }, u.token);
  const r1 = await push(0, 'pid_prop_adm1', { upsert: { sessions: [session('se_a1', 'prop_x')], propAccounts: [prop('prop_x', 'se_a1')] } });
  assert.equal(r1.status, 200);
  flushWorkspaces();
  const list = (await s.call('GET', '/api/admin/prop/accounts?days=0&q=کاربر پراپ', undefined, admin.token)).data;
  const row = list.rows.items.find((r: any) => r.accountId === 'prop_x');
  assert.ok(row, 'listed');
  assert.equal(row.userName, 'کاربر پراپ');
  assert.equal(row.status, 'active');
  const detail = (await s.call('GET', `/api/admin/prop/accounts/${u.user.id}/prop_x`, undefined, admin.token)).data;
  assert.equal(detail.account.id, 'prop_x');
  assert.equal((await s.call('DELETE', `/api/admin/prop/accounts/${u.user.id}/prop_x`, undefined, admin.token)).status, 204);
  const after = (await s.call('GET', '/api/me/workspace', undefined, u.token)).data;
  assert.deepEqual(after.data.propAccounts, []);
  assert.equal(after.data.sessions.length, 0, 'its session went too');
  // the free plan's one account is free again
  assert.equal((await push(after.rev, 'pid_prop_adm2', { upsert: { sessions: [session('se_a2', 'prop_y')], propAccounts: [prop('prop_y', 'se_a2')] } })).status, 200);
});
