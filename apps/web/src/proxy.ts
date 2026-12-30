import { NextResponse, type NextRequest } from 'next/server';
import { siteRoute } from '@/lib/site';

/**
 * Forwards /api to the private API service, so browser and API share one origin: cookies stay
 * first-party and no CORS is needed. Read at runtime, so one build works in every environment.
 * Pages get a per-request Content-Security-Policy.
 */
/** Which websites may show a shared agent inside their pages. Its owner decides. Nothing on that page needs a login, so nobody can be tricked there. */
async function mayFrame(key: string): Promise<string> {
  const res = await fetch(`${process.env.API_INTERNAL_URL ?? 'http://localhost:4000'}/api/v1/public/agents/${encodeURIComponent(key)}`, { cache: 'no-store', signal: AbortSignal.timeout(5000) }).catch(() => null);
  if (!res?.ok) return res?.status === 404 ? '*' : "'none'"; // the page then says that there is nothing here
  const { domains } = (await res.json()) as { domains: string[] };
  return domains.length ? ["'self'", ...domains.flatMap((d) => [`https://${d}`, `https://*.${d}`])].join(' ') : '*';
}

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (pathname.startsWith('/api/')) {
    return NextResponse.rewrite(new URL(pathname + search, process.env.API_INTERNAL_URL ?? 'http://localhost:4000'));
  }

  // This app has no server actions. Whoever calls one is guessing.
  if (request.headers.has('next-action')) return new NextResponse(null, { status: 404 });

  // One address for people: sign-in only works there, and links and cookies belong to it. Railway's health check uses a host of its own, so only known other names move.
  const home = process.env.APP_URL && new URL(process.env.APP_URL), host = request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? '';
  if (home && host !== home.host && (host === `www.${home.host}` || host.endsWith('.up.railway.app'))) return NextResponse.redirect(new URL(pathname + search, home), 307);

  const agent = /^\/a\/([\w-]{1,64})$/.exec(pathname)?.[1];
  const nonce = btoa(crypto.randomUUID());
  const dev = process.env.NODE_ENV !== 'production';
  // Pictures and videos come straight from the private storage, by signed link.
  const media = process.env.MEDIA_ORIGIN ?? '';
  // Paddle's window opens on one page only. In tests a stand-in takes its place.
  const paddle = pathname === '/pay', stand = process.env.INTEGRATIONS_TEST_URL ?? '', cdn = paddle ? `https://cdn.paddle.com https://sandbox-cdn.paddle.com ${stand}` : '';
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    `style-src 'self' 'unsafe-inline' ${cdn}`.trim(),
    `img-src 'self' data: blob: ${media} ${cdn}`.trim(),
    `media-src 'self' blob: ${media}`.trim(),
    `connect-src 'self'${dev ? ' ws:' : ''}${paddle ? ' https://*.paddle.com' : ''}`,
    ...(paddle ? [`frame-src https://buy.paddle.com https://sandbox-buy.paddle.com ${stand}`.trim()] : []),
    "object-src 'none'", "base-uri 'self'", `form-action 'self' https://*.payhere.lk ${process.env.INTEGRATIONS_TEST_URL ?? ''}`.trim(), `frame-ancestors ${agent ? await mayFrame(agent) : "'none'"}`,
  ].join('; ');
  // Pages for visitors have an address in each language, so that search engines find all of them. Whoever is signed in gets the dashboard at "/".
  const signedIn = request.cookies.has('omniai_session') || request.cookies.has('__Host-omniai_session'), site = siteRoute(pathname, signedIn);
  const headers = new Headers(request.headers);
  // Only from here, never from outside.
  headers.delete('x-locale'); headers.delete('x-site');
  if (site) { headers.set('x-site', site.page); if (site.locale) headers.set('x-locale', site.locale); }
  if (agent) headers.set('x-site', 'agent');
  headers.set('x-path', pathname + search); // for the way back after confirming the address
  headers.set('content-security-policy', csp); // Next reads the nonce from here
  const response = site ? NextResponse.rewrite(new URL(site.page + search, request.url), { request: { headers } }) : NextResponse.next({ request: { headers } });
  // So that signing up goes on in the language of the page.
  if (site?.locale && request.cookies.get('locale')?.value !== site.locale) response.cookies.set('locale', site.locale, { path: '/', maxAge: 31_536_000, sameSite: 'lax', secure: !!home && home.protocol === 'https:' });
  response.headers.set('content-security-policy', csp);
  return response;
}

export const config = { matcher: ['/((?!_next/static|_next/image|icon.svg).*)'] };
