import { Inject, Injectable } from '@nestjs/common';
import { getSettings, resolveProvider, toMillicredits, type AiProvider, type AiSettings } from '@omniai/ai';
import type { ChatModel, ErrorCode } from '@omniai/shared';
import { aiConfig, type Env } from '@omniai/shared/server';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { Database, ENV, LOGGER, REDIS } from '../../common/infra.module.js';

/** The single way into AI providers for the API. Keys are resolved here and go no further. */
@Injectable()
export class AiService {
  constructor(
    private readonly db: Database, @Inject(ENV) private readonly env: Env, @Inject(REDIS) private readonly redis: Redis, @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  provider(): Promise<AiProvider> {
    return resolveProvider(this.db.system, aiConfig(this.env));
  }

  settings(): Promise<AiSettings> {
    return getSettings(this.db.system);
  }

  /** Only administrators can do something about the platform's own balance. Customers see a plain outage. */
  shownCode(code: ErrorCode, platformRole: string): ErrorCode {
    return code === 'AI_BALANCE_LOW' && platformRole !== 'ADMIN' ? 'AI_UNAVAILABLE' : code;
  }

  /** One notification a day, however many requests fail. */
  async warnBalanceLow(model: string) {
    try {
      if (!(await this.redis.set('ai:balance-low-warned', '1', 'EX', 86_400, 'NX'))) return;
      const admins = await this.db.system.user.findMany({ where: { platformRole: 'ADMIN', suspendedAt: null }, select: { id: true } });
      await this.db.system.notification.createMany({ data: admins.map(({ id }) => ({ userId: id, type: 'ai.balanceLow', params: { model } })) });
    } catch (error) {
      this.logger.error({ err: (error as Error).message }, 'could not warn administrators');
    }
  }

  /** Models people can pick, cheapest first within each maker. */
  async models(): Promise<ChatModel[]> {
    const [rows, settings] = await Promise.all([
      this.db.system.aiModel.findMany({ where: { isEnabled: true, removedAt: null }, orderBy: [{ name: 'asc' }] }),
      this.settings(),
    ]);
    const credits = (usd: number) => Number(toMillicredits(usd, settings)) / 1000;
    return rows.map((m) => ({
      id: m.id, name: m.name.replace(/^[^:]+: /, ''), maker: /^([^:]+): /.exec(m.name)?.[1] ?? m.externalId.split('/')[0]!,
      contextWindow: m.contextWindow, vision: m.vision, tools: m.tools, reasoning: m.reasoning, isDefault: m.isDefault,
      inputCredits: credits(Number(m.inputUsdPerMillion)), outputCredits: credits(Number(m.outputUsdPerMillion)),
    }));
  }
}
