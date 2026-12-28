import type { Response } from 'express';

/** Streams events until `run` ends. The work goes on if the browser leaves. */
export async function stream<E>(res: Response, reply: { event: E; run: (emit: (e: E) => void) => Promise<void> }) {
  // no-transform and x-accel-buffering stop proxies from collecting the stream into one lump.
  res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no' });
  const write = (chunk: string) => { if (!res.destroyed && !res.writableEnded) res.write(chunk); };
  const emit = (e: E) => write(`data: ${JSON.stringify(e)}\n\n`);
  const keepAlive = setInterval(() => write(': waiting\n\n'), 15_000);
  emit(reply.event);
  await reply.run(emit);
  clearInterval(keepAlive);
  if (!res.destroyed) res.end();
}
