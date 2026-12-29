import { NextResponse, type NextRequest } from 'next/server';

/**
 * Forwards /api to the private API service, so browser and API share one origin: cookies stay
 * first-party and no CORS is needed. Read at runtime, so one build works in every environment.
 * Pages get a per-request Content-Security-Policy.
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (pathname.startsWith('/api/')) {
    return NextResponse.rewrite(new URL(pathname + search, process.env.API_INTERNAL_URL ?? 'http://localhost:4000'));
  }

  // This app has no server actions. Whoever calls one is guessing.
  if (request.headers.has('next-action')) return new NextResponse(null, { status: 404 });

  // One address for people: sign-in only works there, and links and cookies belong to it. Railway's health check uses a host of its own, so only known other names move.
  const home = process.env.APP_URL && new URL(process.env.APP_URL), host = request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? '';
  if (home && host !== home.host && (host === `www.${home.host}` || host.endsWith('.up.railway.app'))) return NextResponse.redirect(new URL(pathname + search, home), 307);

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
    "object-src 'none'", "base-uri 'self'", `form-action 'self' https://*.payhere.lk ${process.env.INTEGRATIONS_TEST_URL ?? ''}`.trim(), "frame-ancestors 'none'",
  ].join('; ');
  const headers = new Headers(request.headers);
  headers.set('x-path', pathname + search); // for the way back after confirming the address
  headers.set('content-security-policy', csp); // Next reads the nonce from here
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('content-security-policy', csp);
  return response;
}

export const config = { matcher: ['/((?!_next/static|_next/image|icon.svg).*)'] };
