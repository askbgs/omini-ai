import { Inject, Injectable } from '@nestjs/common';
import { getSettings, resolveProvider, toMillicredits, type AiProvider, type AiSettings } from '@omniai/ai';
import type { ChatModel } from '@omniai/shared';
import { aiConfig, type Env } from '@omniai/shared/server';
import { Database, ENV } from '../../common/infra.module.js';

/** The single way into AI providers for the API. Keys are resolved here and go no further. */
@Injectable()
export class AiService {
  constructor(private readonly db: Database, @Inject(ENV) private readonly env: Env) {}

  provider(): Promise<AiProvider> {
    return resolveProvider(this.db.system, aiConfig(this.env));
  }

  settings(): Promise<AiSettings> {
    return getSettings(this.db.system);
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
      contextWindow: m.contextWindow, vision: m.vision, reasoning: m.reasoning, isDefault: m.isDefault,
      inputCredits: credits(Number(m.inputUsdPerMillion)), outputCredits: credits(Number(m.outputUsdPerMillion)),
    }));
  }
}
