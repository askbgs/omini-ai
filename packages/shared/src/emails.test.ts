import { describe, expect, it } from 'vitest';
import { renderEmail } from './emails.js';
import { loadEnv } from './server.js';

describe('renderEmail', () => {
  it('escapes names in HTML and keeps line breaks out of the subject', () => {
    const mail = renderEmail({ to: 'a@b.lk', locale: 'en', template: 'invite', vars: { inviter: '<b>Eve</b>\r\nBcc: x@y.z', organization: 'Shop & Co', url: 'https://x.lk/invite?token=1' } });
    expect(mail.html).not.toContain('<b>Eve');
    expect(mail.html).toContain('Shop &amp; Co');
    expect(mail.subject).not.toMatch(/[\r\n]/);
  });
  it.each(['en', 'ta', 'si'] as const)('fills every placeholder in %s', (locale) => {
    for (const template of ['verify', 'reset'] as const) {
      const mail = renderEmail({ to: 'a@b.lk', locale, template, vars: { name: 'Nila', code: '123456', url: 'https://x.lk' } });
      expect(mail.text + mail.subject + mail.html).not.toMatch(/\{\w+\}/);
      if (template === 'verify') for (const part of [mail.subject, mail.text, mail.html]) expect(part).toContain('123456');
    }
  });
});

describe('loadEnv', () => {
  const base = { DATABASE_URL: 'postgresql://secret-value', REDIS_URL: 'redis://x', APP_URL: 'https://app.lk', EMAIL_TRANSPORT: 'disabled' };
  it('reports missing settings by name without printing values', () => {
    expect(() => loadEnv({ ...base, REDIS_URL: '' })).toThrow(/REDIS_URL/);
    try { loadEnv({ ...base, REDIS_URL: '' }); } catch (e) { expect(String(e)).not.toContain('secret-value'); }
  });
  it('refuses unsafe production settings', () => {
    expect(() => loadEnv({ ...base, NODE_ENV: 'production', EMAIL_TRANSPORT: 'file' })).toThrow(/EMAIL_TRANSPORT/);
    expect(() => loadEnv({ ...base, NODE_ENV: 'production', APP_URL: 'http://app.lk' })).toThrow(/APP_URL/);
  });
});
