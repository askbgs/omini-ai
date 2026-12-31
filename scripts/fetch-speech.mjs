// Fetches TinyASR (speech to text on our own server) into a folder: node scripts/fetch-speech.mjs <folder>
// https://huggingface.co/TelegramMessenger/TinyASR, Apache License 2.0. The files come from one fixed version of its repository, and each must have
// exactly the content that was tested. Nothing but Node is needed, because the Docker build runs it on its own.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const VERSION = 'c2e03f26442ab2e4b9e14c3919a85eede2f86d84', FROM = `https://raw.githubusercontent.com/dkaraush/tinyasr/${VERSION}/`;
const FILES = {
  LICENSE: 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30',
  'web/tinyasr-relaxed.wasm': '02f5b68c069a71596817992adfdfeb1657e979b39fdb9463c48ecbef7acf1e1d',
  'models/silero_vad.onnx.gz': '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13',
  'models/tinylid.bin.gz': '3c5a84e8ef21c8245f07a9fe1f3ea2c0bf1366b2a2db7ecc26668d491ecf8e79',
  'models/en-ru-uk.tzf.gz': '5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53',
  'models/ta-te-kn-ml.tzf.gz': '650a602c38c3472f0edc7aed79419fa059dc1b8887dc2e49e2333503add04853',
  'models/gu-bn-pa-si-or-as.tzf.gz': '5199fb8981ed019731d7baa1b078043607814b9c10ee76f0ef741a4583d9c83d',
};
const folder = process.argv[2];
if (!folder) throw new Error('Which folder? node scripts/fetch-speech.mjs <folder>');
const good = (data, sum) => createHash('sha256').update(data).digest('hex') === sum;

mkdirSync(folder, { recursive: true });
for (const [path, sum] of Object.entries(FILES)) {
  const to = join(folder, path.split('/').at(-1));
  if (existsSync(to) && good(readFileSync(to), sum)) continue;
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(FROM + path, { signal: AbortSignal.timeout(180_000) });
      if (!res.ok) throw new Error(`${path}: ${res.status}`);
      const data = Buffer.from(await res.arrayBuffer());
      if (!good(data, sum)) throw new Error(`${path}: not the file that was tested`);
      writeFileSync(`${to}.part`, data); renameSync(`${to}.part`, to);
      console.log(`${path} ${(data.length / 1e6).toFixed(1)} MB`);
      break;
    } catch (error) {
      if (attempt === 4) throw error;
      console.warn(`${error.message}, once more`);
      await new Promise((r) => setTimeout(r, attempt * 3000));
    }
  }
}
