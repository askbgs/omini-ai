/** Dev mode for the API and worker: compile, then recompile and restart on change. Works in any shell. */
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const tsc = createRequire(resolve('package.json')).resolve('typescript/bin/tsc');
spawnSync(process.execPath, [tsc, '-p', '.'], { stdio: 'inherit' });
const children = [
  spawn(process.execPath, [tsc, '-p', '.', '--watch', '--preserveWatchOutput'], { stdio: 'inherit' }),
  spawn(process.execPath, ['--watch', '--env-file=../../.env', 'dist/main.js'], { stdio: 'inherit' }),
];
const stop = () => { for (const child of children) child.kill(); process.exit(); };
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, stop);
