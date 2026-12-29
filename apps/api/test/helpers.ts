import 'reflect-metadata';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { PrismaClient } from '@omniai/database';
import { QUEUES, type EmailJob } from '@omniai/shared/server';
import type { MeResponse } from '@omniai/shared';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import request from 'supertest';
import { createApp } from '../dist/app.js';
import { PRISMA, REDIS } from '../dist/common/infra.module.js';

export const ORIGIN = 'http://localhost:3000';
export const PASSWORD = 'correct horse battery';
let ip = 0;

export async function startApp() {
  const app: NestExpressApplication = await createApp();
  await app.init();
  const redis = app.get<Redis>(REDIS);
  await redis.flushdb();
  const prisma = app.get<PrismaClient>(PRISMA);
  const emails = new Queue<EmailJob>(QUEUES.email, { connection: redis });

  const api = (method: 'get' | 'post' | 'patch' | 'put' | 'delete', path: string, opts: { cookie?: string; org?: string; body?: object; origin?: string | null; ip?: string } = {}) => {
    let r = request(app.getHttpServer())[method](`/api/v1${path}`).set('x-forwarded-for', opts.ip ?? '10.0.0.1');
    if (opts.origin !== null) r = r.set('origin', opts.origin ?? ORIGIN);
    if (opts.cookie) r = r.set('cookie', opts.cookie);
    if (opts.org) r = r.set('x-organization-id', opts.org);
    return opts.body ? r.send(opts.body) : r;
  };
  const cookieOf = (res: { headers: Record<string, unknown> }) => (res.headers['set-cookie'] as string[] | undefined)?.[0]?.split(';')[0] ?? '';

  /** The link from the newest queued email of this kind. */
  const emailToken = async (to: string, template: EmailJob['template']) => {
    const jobs = await emails.getJobs(['waiting']);
    const job = jobs.filter((j) => j.data.to === to && j.data.template === template).sort((a, b) => b.timestamp - a.timestamp)[0];
    return job ? new URL(job.data.vars.url).searchParams.get('token')! : null;
  };

  /** The code from the newest queued email. */
  const emailCode = async (to: string) => {
    const jobs = await emails.getJobs(['waiting']);
    const job = jobs.filter((j) => j.data.to === to && j.data.template === 'verify').sort((a, b) => b.timestamp - a.timestamp)[0];
    return job ? (job.data.vars as { code: string }).code : null;
  };

  const signUp = async (name: string, verify = true) => {
    const email = `${name.toLowerCase()}.${Date.now()}.${++ip}@example.lk`;
    const from = `10.1.${Math.floor(ip / 250)}.${ip % 250}`;
    const res = await api('post', '/auth/register', { body: { name, email, password: PASSWORD }, ip: from }).expect(204);
    const cookie = cookieOf(res);
    if (verify) await api('post', '/auth/verify-email', { cookie, body: { code: await emailCode(email) }, ip: from }).expect(204);
    const me = (await api('get', '/auth/me', { cookie }).expect(200)).body as MeResponse;
    return { name, email, cookie, userId: me.user.id, org: me.organizations[0]!.id };
  };

  const join = async (owner: { cookie: string; org: string }, role: string, name: string) => {
    const user = await signUp(name);
    const { body } = await api('post', '/organizations/current/invitations', { cookie: owner.cookie, org: owner.org, body: { email: user.email, role } }).expect(201);
    await api('post', '/organizations/invitations/accept', { cookie: user.cookie, body: { token: new URL(body.url).searchParams.get('token') } }).expect(200);
    return user;
  };

  return { app, prisma, redis, api, cookieOf, emailToken, emailCode, signUp, join, stop: async () => { await emails.close(); await app.close(); } };
}
