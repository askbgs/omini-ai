/** Proves to Google Search Console that this site is ours. It has to stay: Google looks again from time to time. Nothing in it is secret. */
export const GET = () => new Response('google-site-verification: google0c44968263478c4a.html', { headers: { 'content-type': 'text/html; charset=utf-8' } });
