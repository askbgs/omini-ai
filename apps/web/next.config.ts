import createNextIntlPlugin from 'next-intl/plugin';
import type { NextConfig } from 'next';

const config: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: new URL('../../', import.meta.url).pathname,
  poweredByHeader: false,
  reactStrictMode: true,
  headers: async () => [
    {
      source: '/:path*',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'DENY' },
        // Reset and invitation links carry tokens in the URL, so never send it to other sites.
        { key: 'Referrer-Policy', value: 'same-origin' },
        { key: 'Permissions-Policy', value: 'camera=(), geolocation=(), microphone=(self)' },
        { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
      ],
    },
    // Paddle opens its window only for a site it knows, so it may see the name of this one, but no address.
    { source: '/pay', headers: [{ key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' }] },
  ],
};

export default createNextIntlPlugin('./src/i18n/request.ts')(config);
