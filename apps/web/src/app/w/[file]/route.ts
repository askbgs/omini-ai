import { publicAgent } from '@/lib/server';
import { siteUrl } from '@/lib/site';
import { WIDGET } from '@/features/visitors/widget';
import { inkOn } from '@/features/visitors/color';

/** The one line that businesses paste into their website loads this. The colour and the name are baked in, so a change there needs no new line. */
export async function GET(_: Request, { params }: RouteContext<'/w/[file]'>) {
  const key = /^([\w-]{1,64})\.js$/.exec((await params).file)?.[1], agent = key ? await publicAgent(key).catch(() => null) : null;
  const config = agent && { url: new URL(`/a/${key}?embed=widget`, siteUrl()).href, name: agent.name, color: agent.color, ink: inkOn(agent.color), domains: agent.domains };
  // An agent that is switched off leaves no trace on the website.
  const body = config ? `(${WIDGET})(${JSON.stringify(config).replace(/</g, '\\u003c')});` : '/* This chat is switched off. */';
  return new Response(body, { headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'public, max-age=300', 'cross-origin-resource-policy': 'cross-origin' } });
}
