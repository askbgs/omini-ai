import type { AiModel, PrismaClient } from '@omniai/database';
import { decryptSecret } from './crypto.js';
import { OpenRouterProvider } from './openrouter.js';
import { aiSettingsSchema, type AiSettings } from './pricing.js';
import { AiError, type AiProvider, type CatalogModel } from './types.js';

export interface AiConfig { encryptionKey?: string; openRouterKey?: string; openRouterBaseUrl?: string; appUrl: string }

export const credentialContext = (providerId: string) => `provider:${providerId}`;

export async function getSettings(prisma: PrismaClient): Promise<AiSettings> {
  const row = await prisma.systemSetting.findUnique({ where: { key: 'ai' } });
  return aiSettingsSchema.parse(row?.value ?? {});
}

export function createProvider(config: AiConfig, apiKey: string): AiProvider {
  return new OpenRouterProvider({ apiKey, baseUrl: config.openRouterBaseUrl, appUrl: config.appUrl });
}

/** The key saved in the admin page wins over the one in the environment. */
export async function resolveProvider(prisma: PrismaClient, config: AiConfig): Promise<AiProvider> {
  const credential = await prisma.providerCredential.findFirst({ where: { provider: { kind: 'OPENROUTER' } } });
  let key = config.openRouterKey;
  if (credential) {
    if (!config.encryptionKey) throw new AiError('AI_NOT_CONFIGURED', 'AI_ENCRYPTION_KEY is missing, so the saved key cannot be read');
    try {
      key = decryptSecret(credential.ciphertext, config.encryptionKey, credentialContext(credential.providerId));
    } catch {
      throw new AiError('AI_NOT_CONFIGURED', 'the saved key cannot be decrypted with this AI_ENCRYPTION_KEY');
    }
  }
  if (!key) throw new AiError('AI_NOT_CONFIGURED', 'no OpenRouter key is set');
  return createProvider(config, key);
}

/** Brings the registry in line with the provider. Never changes which existing models are enabled. */
export async function syncModels(prisma: PrismaClient, provider: AiProvider) {
  const row = await prisma.modelProvider.findUniqueOrThrow({ where: { kind: 'OPENROUTER' } });
  try {
    const catalog = await provider.listModels();
    if (!catalog.length) throw new AiError('AI_UNAVAILABLE', 'the provider returned no models');
    const known = new Map((await prisma.aiModel.findMany({ where: { providerId: row.id } })).map((m) => [m.externalId, m]));
    const first = known.size === 0;
    const starters = first ? pickStarters(catalog) : null;

    await prisma.$transaction(async (tx) => {
      const fresh = catalog.filter((m) => !known.has(m.externalId));
      await tx.aiModel.createMany({
        data: fresh.map((m) => ({ ...m, providerId: row.id, isEnabled: starters?.ids.has(m.externalId) ?? false, isDefault: starters?.defaultId === m.externalId })),
      });
      for (const m of catalog) {
        const old = known.get(m.externalId);
        if (old && (old.removedAt || differs(old, m))) await tx.aiModel.update({ where: { id: old.id }, data: { ...m, removedAt: null } });
      }
      await tx.aiModel.updateMany({
        where: { providerId: row.id, removedAt: null, externalId: { notIn: catalog.map((m) => m.externalId) } },
        data: { removedAt: new Date(), isDefault: false },
      });
      await tx.modelProvider.update({ where: { id: row.id }, data: { lastSyncedAt: new Date(), lastError: null } });
    }, { timeout: 60_000 });
    return { total: catalog.length, added: catalog.filter((m) => !known.has(m.externalId)).length };
  } catch (error) {
    await prisma.modelProvider.update({ where: { id: row.id }, data: { lastError: (error as Error).message.slice(0, 500) } });
    throw error;
  }
}

const same = (a: unknown, b: unknown) => (typeof b === 'number' ? Math.abs(Number(a) - b) < 1e-6 : a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b);
const differs = (old: AiModel, next: CatalogModel) => (Object.keys(next) as (keyof CatalogModel)[]).some((k) => !same(old[k], next[k]));

/** First sync only: the two newest paid models of each well-known maker, so chat works before anyone curates the list. */
function pickStarters(catalog: CatalogModel[]) {
  const makers = ['openai', 'anthropic', 'google', 'deepseek', 'meta-llama', 'mistralai', 'qwen'];
  const chosen = makers.flatMap((maker) =>
    catalog
      .filter((m) => m.externalId.startsWith(`${maker}/`) && !m.externalId.includes(':') && m.outputUsdPerMillion > 0)
      .sort((a, b) => (b.releasedAt?.getTime() ?? 0) - (a.releasedAt?.getTime() ?? 0))
      .slice(0, 2));
  const enabled = chosen.length ? chosen : catalog.slice(0, 10);
  const byPrice = [...enabled].sort((a, b) => a.outputUsdPerMillion - b.outputUsdPerMillion);
  const fallback = byPrice.find((m) => m.vision && m.contextWindow >= 100_000) ?? byPrice[0]!;
  return { ids: new Set(enabled.map((m) => m.externalId)), defaultId: fallback.externalId };
}
