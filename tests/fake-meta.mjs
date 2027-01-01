/**
 * Stands in for Meta's Graph API. Good token: any that starts with EAAG-good. Good secret: 32 times "a".
 * Behaviour is picked by words in a message: [closed] [undeliverable] [expired] [slowdown].
 */
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { picture } from './fake-media.mjs';

export const META = { secret: 'a'.repeat(32), appId: '555000', waba: '102290129340398', phone: '106540352242922' };
const proof = (token) => createHmac('sha256', META.secret).update(token).digest('hex');
export const newMetaState = () => ({ sent: [], reads: [], uploads: [], calls: [], appWebhook: null, accountWebhook: null, accounts: [META.waba], templates: [
  { id: 't1', name: 'order_ready', language: 'en', category: 'UTILITY', status: 'APPROVED', components: [{ type: 'BODY', text: 'Hello {{1}}, your order {{2}} is ready to collect.' }, { type: 'FOOTER', text: 'Write STOP to opt out' }] },
  { id: 't2', name: 'new_year_offer', language: 'ta', category: 'MARKETING', status: 'PENDING', components: [{ type: 'BODY', text: 'புத்தாண்டு சலுகை: 10% தள்ளுபடி.' }] },
  { id: 't3', name: 'photo_offer', language: 'en', category: 'MARKETING', status: 'APPROVED', components: [{ type: 'HEADER', format: 'IMAGE' }, { type: 'BODY', text: 'See our offer.' }] },
], slow: 0, verified: [] });

export async function handleMeta(req, res, url, state, json) {
  const path = decodeURIComponent(url.pathname.replace(/^\/graph\//, ''));
  const token = (req.headers.authorization ?? '').replace('Bearer ', '');
  const fail = (code, message, status = 400) => json(status, { error: { message, type: 'OAuthException', code, error_data: { details: message } } });
  const chunks = []; for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks), isForm = (req.headers['content-type'] ?? '').startsWith('multipart/');
  const body = raw.length && !isForm ? JSON.parse(raw) : {};
  state.calls.push({ method: req.method, path, body });
  if (path === 'file/voice') return token.startsWith('EAAG-good') ? res.writeHead(200, { 'content-type': 'audio/ogg' }).end(readFileSync(new URL('./files/speech.ogg', import.meta.url))) : fail(190, 'no', 401);
  if (path === 'file/song') return res.writeHead(200, { 'content-type': 'audio/mpeg' }).end(Buffer.from('ID3 a song, not a voice'));
  if (path === 'file/1') return token.startsWith('EAAG-good') ? res.writeHead(200, { 'content-type': 'image/png' }).end(picture(3, 300, 300)) : fail(190, 'no', 401);

  const isApp = token === `${META.appId}|${META.secret}`;
  if (path === 'debug_token') {
    const about = url.searchParams.get('input_token');
    if (token.includes('|') ? !isApp : token !== about || !/^EAAG-(good|noscope|temp)/.test(token)) return fail(190, 'Invalid OAuth access token.', 401);
    return json(200, { data: { app_id: META.appId, is_valid: true, expires_at: about.includes('temp') ? Math.floor(Date.now() / 1000) + 3600 : 0, scopes: about.includes('noscope') ? ['public_profile'] : ['whatsapp_business_management', 'whatsapp_business_messaging'], granular_scopes: [{ scope: 'whatsapp_business_management', target_ids: state.accounts }] } });
  }
  if (path === `${META.appId}/subscriptions`) {
    if (!isApp) return fail(190, 'An app access token is required', 401);
    if (req.method === 'GET') return json(200, { data: state.appWebhook ? [{ object: 'whatsapp_business_account', callback_url: state.appWebhook, active: true, fields: [{ name: 'messages' }] }] : [] });
    if (!(await verifies(body.callback_url, body.verify_token, state))) return fail(2200, 'The URL could not be validated. Callback verification failed.');
    state.appWebhook = body.callback_url;
    return json(200, { success: true });
  }
  if (!/^EAAG-(good|temp)/.test(token) || state.expired) return fail(190, 'Error validating access token: Session has expired', 401);
  if (url.searchParams.get('appsecret_proof') !== proof(token)) return fail(100, 'Invalid appsecret_proof provided in the API argument');
  const [id, edge] = path.split('/');
  if (edge === 'subscribed_apps') {
    if (req.method === 'GET') return json(200, { data: state.subscribed || state.accountWebhook ? [{ whatsapp_business_api_data: { id: META.appId, name: 'Shop' }, ...(state.accountWebhook && { override_callback_uri: state.accountWebhook }) }] : [] });
    if (req.method === 'DELETE') { state.subscribed = false; state.accountWebhook = null; return json(200, { success: true }); }
    if (body.override_callback_uri && !(await verifies(body.override_callback_uri, body.verify_token, state))) return fail(2200, 'The URL could not be validated. Callback verification failed.');
    state.subscribed = true; state.accountWebhook = body.override_callback_uri ?? null;
    return json(200, { success: true });
  }
  if (edge === 'phone_numbers') return json(200, { data: [{ id: META.phone, display_phone_number: '+94 77 123 4567', verified_name: 'Trinco Tea Shop', quality_rating: 'GREEN', platform_type: state.registered === false ? 'NOT_APPLICABLE' : 'CLOUD_API' }] });
  if (edge === 'message_templates') {
    if (req.method === 'GET') return json(200, { data: state.templates });
    if (state.templates.some((t) => t.name === body.name && t.language === body.language)) return fail(100, 'There is already English content for this template.');
    state.templates.push({ id: `t${state.templates.length + 1}`, status: 'PENDING', ...body });
    return json(200, { id: 'x', status: 'PENDING', category: body.category });
  }
  if (edge === 'register') { if (body.pin === '000000') return fail(133005, 'Two step verification PIN mismatch'); state.registered = true; return json(200, { success: true }); }
  if (edge === 'media') { state.uploads.push(raw); return json(200, { id: `up-${state.uploads.length}` }); }
  if (edge === 'messages') {
    if (body.status === 'read') { state.reads.push(body); return json(200, { success: true }); }
    const text = body.text?.body ?? body[body.type]?.caption ?? '';
    if (text.includes('[closed]')) return fail(131047, 'More than 24 hours have passed since the customer last replied to this number.');
    if (text.includes('[undeliverable]')) return fail(131026, 'Message undeliverable.');
    if (state.slow > 0) { state.slow--; return fail(130429, 'Rate limit hit'); }
    if (!body.to === !body.recipient) return fail(100, 'one of to and recipient is required');
    state.sent.push(body);
    return json(200, { messaging_product: 'whatsapp', messages: [{ id: `wamid.out${state.sent.length}` }] });
  }
  if (id === META.waba && !edge) return json(200, { id, name: 'Trinco Tea Shop' });
  if (id === 'media-1') return json(200, { url: `http://${req.headers.host}/graph/file/1`, mime_type: 'image/png', id });
  if (id === 'voice-1') return json(200, { url: `http://${req.headers.host}/graph/file/voice`, mime_type: 'audio/ogg; codecs=opus', id });
  if (id === 'song-1') return json(200, { url: `http://${req.headers.host}/graph/file/song`, mime_type: 'audio/mpeg', id });
  if (id === 'media-evil') return json(200, { url: 'https://evil.example/file', mime_type: 'image/png', id });
  return fail(100, `Unsupported request ${path}`);
}

/** Like the real thing, asks the address for the agreed word before accepting it. `state.reach` rewrites the address for tests without a web server in front. */
async function verifies(address, token, state) {
  if (state.verify) return state.verify(address, token);
  const u = new URL(address); u.searchParams.set('hub.mode', 'subscribe'); u.searchParams.set('hub.challenge', '1158201444'); u.searchParams.set('hub.verify_token', token);
  const answer = await fetch(u).then((r) => (r.ok ? r.text() : '')).catch(() => '');
  return answer === '1158201444';
}

let n = 0;
/** What Meta posts for one customer message. Give `userId` alone for someone who hides the number. */
export function incoming({ from, userId, name = 'Kumar', username, text, message = {}, id, at = Date.now() }) {
  const wamid = id ?? `wamid.in${Date.now()}.${++n}`;
  return { object: 'whatsapp_business_account', entry: [{ id: META.waba, changes: [{ field: 'messages', value: {
    messaging_product: 'whatsapp', metadata: { display_phone_number: '94771234567', phone_number_id: META.phone },
    contacts: [{ profile: { name, ...(username && { username }) }, ...(from && { wa_id: from }), ...(userId && { user_id: userId }) }],
    messages: [{ ...(from && { from }), ...(userId && { from_user_id: userId }), id: wamid, timestamp: String(Math.floor(at / 1000)), ...(text !== undefined ? { type: 'text', text: { body: text } } : message) }],
  } }] }] };
}
export const statusReport = (id, status, extra = {}) => ({ object: 'whatsapp_business_account', entry: [{ id: META.waba, changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '94771234567', phone_number_id: META.phone }, statuses: [{ id, status, timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: '94770000000', ...extra }] } }] }] });
export const sign = (raw, secret = META.secret) => `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
