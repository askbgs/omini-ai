import type { Locale } from '@omniai/shared';
import type messages from '../../messages/en.json';

declare module 'next-intl' {
  interface AppConfig { Locale: Locale; Messages: typeof messages }
}
