/** Stands in for OpenRouter's image and video services. Behaviour is picked by words in the prompt: [fail] [refused] [half] [svg] [nocost] [vfail] [vlost] [vwait]. */
import { readFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';

const imageModel = (id, name, params, pricing) => ({ id, name, architecture: { input_modalities: ['text', 'image'], output_modalities: ['image'] }, supported_parameters: params, pricing });
const values = (...v) => ({ type: 'enum', values: v });
export const IMAGE_MODELS = [
  imageModel('google/test-flash-lite-image', 'Google: Test Flash Image', { aspect_ratio: values('1:1', '16:9', '9:16', '4:5'), resolution: values('1K', '2K'), input_references: { type: 'range', min: 0, max: 4 } }, [{ billable: 'output_image', unit: 'image', cost_usd: 0.03 }]),
  imageModel('openai/gpt-image-9', 'OpenAI: Test Image', { aspect_ratio: values('1:1', '3:2'), quality: values('auto', 'low', 'high'), background: values('auto', 'transparent'), n: { type: 'range', min: 1, max: 4 }, input_references: { type: 'range', min: 0, max: 8 } }, [{ billable: 'output_image', unit: 'image', cost_usd: 0.05 }]),
  imageModel('acme/no-price', 'Acme: No Price', {}, []),
];
const videoModel = (id, name, extra, skus) => ({ id, name, supported_durations: [8, 4, 6], supported_resolutions: ['720p', '1080p'], supported_aspect_ratios: ['16:9', '9:16'], supported_sizes: ['1280x720'], supported_frame_images: ['first_frame', 'last_frame'], generate_audio: true, pricing_skus: skus, ...extra });
export const VIDEO_MODELS = [
  videoModel('google/veo-test-lite', 'Google: Test Video Lite', {}, { duration_seconds_without_audio_720p: '0.03', duration_seconds_with_audio_720p: '0.05', duration_seconds_without_audio_1080p: '0.05', duration_seconds_with_audio_1080p: '0.08' }),
  videoModel('acme/video-text', 'Acme: Text Only', { supported_durations: Array.from({ length: 27 }, (_, i) => i + 4), supported_frame_images: [], generate_audio: false }, { duration_seconds: '0.02' }),
];

/** A sunset over hills, a little different each time. */
export function picture(seed, w = 512, h = 512) {
  const rows = Buffer.alloc(h * (w * 3 + 1));
  const sun = [w * (0.25 + 0.5 * ((seed * 37) % 100) / 100), h * 0.42, h * 0.13], tint = (seed * 53) % 60;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const t = y / h, i = y * (w * 3 + 1) + 1 + x * 3;
    const hill = 0.62 + 0.07 * Math.sin((x / w) * 6 + seed), near = 0.78 + 0.06 * Math.sin((x / w) * 4 + seed * 2);
    let c = [40 + 215 * t * 1.4, 30 + tint + 130 * t, 90 - 60 * t];
    if ((x - sun[0]) ** 2 + (y - sun[1]) ** 2 < sun[2] ** 2) c = [255, 214, 70];
    if (t > hill) c = [70, 36 + tint / 2, 58];
    if (t > near) c = [24, 16, 32];
    for (let k = 0; k < 3; k++) rows[i + k] = Math.max(0, Math.min(255, c[k]));
  }
  const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]); const out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

const SIZES = { '16:9': [768, 432], '9:16': [432, 768], '4:5': [512, 640], '3:2': [720, 480] };
const clip = () => readFileSync(new URL('./fixtures/clip.mp4', import.meta.url));

/** True when the request was for one of these services. */
export async function handleMedia(req, res, url, state, json) {
  const path = url.pathname.replace(/^\/api\/v1/, '');
  const read = async () => { let raw = ''; for await (const c of req) raw += c; return JSON.parse(raw); };
  if (path === '/images/models') return json(200, { data: IMAGE_MODELS.map(({ pricing: _, ...m }) => m) }), true;
  const endpoints = /^\/images\/models\/(.+)\/endpoints$/.exec(path);
  if (endpoints) return json(200, { id: endpoints[1], endpoints: [{ provider: 'test', pricing: IMAGE_MODELS.find((m) => m.id === endpoints[1]).pricing }] }), true;
  if (path === '/videos/models') return json(200, { data: VIDEO_MODELS }), true;
  const refused = (prompt) => prompt.includes('[refused]') && (json(403, { error: { code: 403, message: 'Your request was flagged', metadata: { reasons: ['violence'], flagged_input: 'x' } } }), true);
  if (path === '/images' && req.method === 'POST') {
    const body = await read();
    state.images.push(body);
    if (refused(body.prompt)) return true;
    if (body.prompt.includes('[fail]') || (body.prompt.includes('[half]') && state.images.length % 2 === 0)) return json(502, { error: { code: 502, message: 'Provider returned error' } }), true;
    if (body.prompt.includes('[poor]')) return json(402, { error: { code: 402, message: 'Insufficient credits' } }), true;
    await new Promise((r) => setTimeout(r, Number(process.env.FAKE_IMAGE_DELAY ?? 0)));
    const n = body.n ?? 1;
    const data = Array.from({ length: n }, (_, i) => ({ b64_json: (body.prompt.includes('[svg]') ? Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><script>alert(1)</script></svg>') : picture(state.images.length * 5 + i, ...(SIZES[body.aspect_ratio] ?? [512, 512]))).toString('base64') }));
    return json(200, { created: 1, data, ...(body.prompt.includes('[nocost]') ? {} : { usage: { cost: 0.02 * n } }) }), true;
  }
  if (path === '/videos' && req.method === 'POST') {
    const body = await read();
    state.videos.push({ ...body, polls: 0 });
    if (refused(body.prompt)) return true;
    if (body.prompt.includes('[fail]')) return json(502, { error: { code: 502, message: 'Provider returned error' } }), true;
    return json(202, { id: `vid-${state.videos.length}`, polling_url: 'x', status: 'pending' }), true;
  }
  const job = /^\/videos\/vid-(\d+)(\/content)?$/.exec(path);
  if (!job) return false;
  const v = state.videos[Number(job[1]) - 1];
  if (job[2]) {
    if (v.prompt.includes('[vlost]')) return json(500, { error: { code: 500, message: 'gone' } }), true;
    return res.writeHead(200, { 'content-type': 'video/mp4' }).end(clip()), true;
  }
  const id = `vid-${job[1]}`;
  if (state.videoOutage) return json(503, { error: { code: 503, message: 'down' } }), true;
  if (v.polls++ < 1 || v.prompt.includes('[vwait]')) return json(200, { id, status: 'in_progress' }), true;
  if (v.prompt.includes('[vfail]')) return json(200, { id, status: 'failed', error: 'Blocked by the safety policy', usage: { cost: 0 } }), true;
  return json(200, { id, status: 'completed', unsigned_urls: ['x'], usage: { cost: 0.1, is_byok: false } }), true;
}
