import { execFileSync } from 'node:child_process';

/** The other browser tests work in a free workspace without limits. billing.spec.ts sets its own. */
export default function setup() {
  execFileSync('psql', [process.env.DATABASE_URL!, '-qc', "UPDATE plans SET max_agents = NULL, max_workflows = NULL, max_whatsapp = NULL, video = true WHERE key = 'FREE'"]);
}
