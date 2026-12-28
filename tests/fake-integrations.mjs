/** Stands in for Google (sign-in, Sheets, Drive, Gmail), Telegram and a workspace's own n8n. */
export const newOutside = () => ({
  google: { rows: [['Name', 'Phone', 'Order', 'Total'], ['Kumar', '0771110001', 'Green tea', 1450]], mails: [], docs: [], services: null, dead: false, refreshes: 0, revoked: [], challenge: '', busy: 0 },
  telegram: { sent: [], busy: 0 }, n8n: { calls: [] },
});
const SHEET = 'sheet_0123456789abcdefghij';

export async function handleOutside(req, res, url, state, json) {
  const chunks = []; for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8'), type = req.headers['content-type'] ?? '';
  const body = !raw ? {} : type.includes('urlencoded') ? Object.fromEntries(new URLSearchParams(raw)) : type.includes('json') ? JSON.parse(raw) : raw;
  const { google: g, telegram, n8n } = state;

  if (url.pathname.startsWith('/telegram/')) {
    const [, token, method] = /^\/telegram\/bot([^/]+)\/(\w+)$/.exec(url.pathname) ?? [];
    if (!token?.startsWith('12345678:')) return json(401, { ok: false, error_code: 401, description: 'Unauthorized' });
    if (method === 'getMe') return json(200, { ok: true, result: { id: 1, first_name: 'Shop alerts', username: 'shop_alerts_bot' } });
    if (method === 'getUpdates') return json(200, { ok: true, result: [{ update_id: 1, message: { chat: { id: -100200, title: 'Shop team' } } }, { update_id: 2, message: { chat: { id: -100200, title: 'Shop team' } } }, { update_id: 3, message: { chat: { id: 77, first_name: 'Nila' } } }] });
    if (telegram.busy > 0) { telegram.busy--; return json(429, { ok: false, description: 'Too Many Requests: retry after 1' }); }
    if (body.chat_id === '404') return json(400, { ok: false, description: 'Bad Request: chat not found' });
    telegram.sent.push(body);
    return json(200, { ok: true, result: { message_id: telegram.sent.length } });
  }
  if (url.pathname.startsWith('/n8n/')) {
    if (url.pathname === '/n8n/api/v1/workflows') {
      if (req.headers['x-n8n-api-key'] !== 'n8n-good-key') return json(401, { message: 'unauthorized' });
      return json(200, { data: [{ name: 'Print label', nodes: [{ type: 'n8n-nodes-base.webhook', parameters: { path: 'label', httpMethod: 'POST' } }, { type: 'n8n-nodes-base.set' }] }, { name: 'Nightly', nodes: [{ type: 'n8n-nodes-base.scheduleTrigger' }] }] });
    }
    n8n.calls.push({ method: req.method, path: url.pathname, key: req.headers['x-n8n-api-key'] ?? null, body });
    return json(200, { label: 'L-1' });
  }

  const path = url.pathname.replace('/google/', '');
  const refuse = (code, message) => json(code, { error: { code, message, status: 'X' } });
  if (path === 'auth') {
    g.challenge = url.searchParams.get('code_challenge');
    const back = new URL(url.searchParams.get('redirect_uri'));
    back.searchParams.set('state', url.searchParams.get('state'));
    if (g.refused) back.searchParams.set('error', 'access_denied'); else back.searchParams.set('code', 'good-code');
    g.scope = url.searchParams.get('scope');
    return res.writeHead(302, { location: back.href }).end();
  }
  if (path === 'token') {
    if (body.client_secret !== 'google-secret-123') return json(401, { error: 'invalid_client', error_description: 'The OAuth client was not found.' });
    if (g.dead) return json(400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' });
    if (body.grant_type === 'refresh_token') { g.refreshes++; return json(200, { access_token: 'ga-fresh', expires_in: 3599 }); }
    const { createHash } = await import('node:crypto');
    if (body.code !== 'good-code' || createHash('sha256').update(body.code_verifier).digest('base64url') !== g.challenge) return json(400, { error: 'invalid_grant', error_description: 'Bad code' });
    return json(200, { access_token: 'ga-first', refresh_token: 'gr-1', expires_in: 3599, scope: g.services ?? g.scope });
  }
  if (path === 'revoke') { g.revoked.push(url.searchParams.get('token')); return json(200, {}); }
  if (!/^Bearer ga-/.test(req.headers.authorization ?? '')) return refuse(401, 'Request had invalid authentication credentials.');
  if (path === 'user') return json(200, { email: 'shop@gmail.com' });
  if (path === 'gmail') { g.mails.push(Buffer.from(body.raw, 'base64url').toString('utf8')); return json(200, { id: `m${g.mails.length}` }); }
  if (path === 'upload') { g.docs.push(raw); return json(200, { id: 'doc1', webViewLink: 'https://docs.google.com/document/d/doc1' }); }
  if (path.startsWith('sheets/')) {
    const [, id, what] = /^sheets\/([\w-]+)\/values(.*)$/.exec(decodeURIComponent(path)) ?? [];
    if (id !== SHEET) return refuse(404, 'Requested entity was not found.');
    if (g.busy > 0) { g.busy--; return refuse(429, 'Quota exceeded'); }
    if (req.method === 'GET') return json(200, { values: g.rows });
    if (what.endsWith(':append')) { g.rows.push(body.values[0].map((v) => (url.searchParams.get('valueInputOption') !== 'RAW' && String(v).startsWith('=') ? '#EVALUATED' : v))); return json(200, { updates: { updatedRange: `Sheet1!A${g.rows.length}` } }); }
    if (what.endsWith(':batchUpdate')) { for (const d of body.data) { const [, col, row] = /([A-Z]+)(\d+)$/.exec(d.range); g.rows[row - 1][col.charCodeAt(0) - 65] = d.values[0][0]; } return json(200, {}); }
  }
  return json(404, { error: 'unknown' });
}

/** What a model would answer inside a workflow. */
export function workflowReply(system, prompt) {
  if (system.includes('Sort the text into exactly one')) {
    const found = [...system.matchAll(/- (\w+): ([^(\\]+)/g)].find(([, , name]) => prompt.toLowerCase().includes(name.trim().toLowerCase()));
    return found?.[1] ?? 'other';
  }
  if (system.includes('return them as one JSON object')) {
    if (prompt.includes('[nojson]')) return 'Sorry.';
    return `\`\`\`json\n${JSON.stringify(Object.fromEntries([...system.matchAll(/- (\w+) \((text|number|date|true)/g)].map(([, k]) => [k, new RegExp(`${k}[=:]\\s*([^,\\n]+)`, 'i').exec(prompt)?.[1] ?? null])))}\n\`\`\``;
  }
  if (system.includes('Summarise the text')) return `Summary: ${prompt.slice(0, 80)}`;
  if (system.includes('Translate the text')) return `Translated: ${prompt}`;
  if (system.includes('for an automatic workflow')) return process.env.FAKE_WF_REPLY ?? `Written: ${prompt}`;
  return null;
}
