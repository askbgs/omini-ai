import type { MetadataRoute } from 'next';
import { siteUrl } from '@/lib/site';

export const dynamic = 'force-dynamic'; // the address is known only where the app runs
/** Pages behind the login say themselves that they do not want to be listed, which a search engine can only read if it may look. */
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: '*', allow: '/', disallow: '/api/' }, sitemap: new URL('/sitemap.xml', siteUrl()).href };
}
