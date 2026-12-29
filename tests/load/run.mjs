/**
 * How fast is the API with a year of data in it?
 *   1. an empty database, `pnpm db:migrate`, then psql "$DATABASE_URL" -f tests/load/seed.sql
 *   2. start the API and the worker against it
 *   3. node tests/load/run.mjs [address] [people at once] [seconds]
 * First every page alone, in the largest workspace. Then many people in many workspaces at once.
 * Never against the live site: the people it logs in as exist only in the test data.
 */
import { createHash } from 'node:crypto';

const [base = 'http://localhost:4000', people = '50', seconds = '20'] = process.argv.slice(2);
if (!/^http:\/\/(localhost|127\.)/.test(base)) throw new Error('only against this computer');
const id = (t, i) => createHash('md5').update(`${t}${i}`).digest('hex').replace(/(.{8})(.{4}).(.{3}).(.{3})(.{12})/, '$1-$2-4$3-8$4-$5');
const call = async (user, path) => {
  const t = performance.now(), res = await fetch(`${base}/api/v1${path}`, { headers: { cookie: `${process.env.SESSION_COOKIE ?? 'omniai_session'}=load-session-${user}`, 'x-organization-id': id('o', 1 + ((user - 1) % 500)) } });
  const body = await res.text();
  return { ms: performance.now() - t, status: res.status, body };
};
const at = (list, share) => list.toSorted((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * share))];

const pages = {
  'who am I': '/auth/me', credits: '/billing/credits', notifications: '/notifications', chats: '/chat/conversations', 'chat search': '/chat/conversations?q=customers', 'chat search, nothing found': '/chat/conversations?q=zebra', chat: null,
  usage: '/billing/usage?days=30', transactions: '/billing/transactions', activity: '/audit', 'activity of one area': '/audit?area=member', members: '/organizations/current/members', workflows: '/workflows', runs: '/workflow-runs',
  creations: '/media/assets', 'WhatsApp inbox': '/whatsapp/conversations', 'WhatsApp search': '/whatsapp/conversations?q=customer 39', 'WhatsApp contacts': '/whatsapp/contacts', 'WhatsApp figures': '/whatsapp/analytics', plan: '/assistant/tasks',
};
const admin = { overview: '/admin/overview', users: '/admin/users', 'user search': '/admin/users?q=person 77', 'one user': `/admin/users/${id('u', 1)}`, workspaces: '/admin/billing/workspaces', 'one workspace': `/admin/workspaces/${id('o', 1)}`, usage: '/admin/usage?days=90', jobs: '/admin/jobs', activity: '/admin/audit', 'activity search': '/admin/audit?q=person 77', health: '/admin/health', income: '/admin/billing' };

const first = JSON.parse((await call(1, '/chat/conversations')).body);
pages.chat = `/chat/conversations/${(first.items ?? first)[0].id}`;
console.log('Alone, largest workspace (middle of 5)');
for (const [group, list] of [['', pages], ['admin ', admin]]) for (const [name, path] of Object.entries(list)) {
  const runs = [];
  for (let i = 0; i < 5; i++) runs.push(await call(1, path));
  const ms = at(runs.map((r) => r.ms), 0.5), bad = runs.find((r) => r.status !== 200);
  console.log(`${ms > 300 ? '!' : ' '} ${`${group}${name}`.padEnd(34)} ${ms.toFixed(0).padStart(6)} ms ${`${(runs[0].body.length / 1024).toFixed(0)} KB`.padStart(8)}${bad ? `  status ${bad.status}` : ''}`);
}

// What people open, about as often as they do.
const mix = ['who am I', 'who am I', 'credits', 'notifications', 'chats', 'chats', 'chat', 'usage', 'transactions', 'workflows', 'creations', 'WhatsApp inbox', 'members', 'runs', 'activity'].map((n) => pages[n]).filter((p) => p !== pages.chat);
const times = [], failed = {}, end = Date.now() + Number(seconds) * 1000;
await Promise.all(Array.from({ length: Number(people) }, async (_, n) => {
  // Each visitor becomes another person every few pages, so nobody meets the limit for one person.
  for (let i = 0; Date.now() < end; i++) {
    const r = await call(1 + ((n * 97 + Math.floor(i / 20) * 31) % 1000), mix[(n + i) % mix.length]).catch(() => ({ ms: 0, status: 'no answer' }));
    if (r.status === 200) times.push(r.ms); else failed[r.status] = (failed[r.status] ?? 0) + 1;
  }
}));
console.log(`\n${people} at once for ${seconds} s: ${(times.length / Number(seconds)).toFixed(0)} answers a second, half in ${at(times, 0.5).toFixed(0)} ms, 95% in ${at(times, 0.95).toFixed(0)} ms, 99% in ${at(times, 0.99).toFixed(0)} ms, failed ${JSON.stringify(failed)}`);
