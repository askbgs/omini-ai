/** Command-line entry, kept apart from migrate.ts so it runs however it is reached (pnpm symlinks its path). */
import { migrate } from './migrate.js';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}
try {
  await migrate(url);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
