import { z } from 'zod';

/** Platform settings an administrator can change. Stored in system_settings under "ai". */
export const aiSettingsSchema = z.object({
  /** How many credits one US dollar of provider cost is worth, before margin. */
  creditsPerUsd: z.number().int().min(1).max(1_000_000).default(1000),
  marginPercent: z.number().min(0).max(1000).default(30),
  maxOutputTokens: z.number().int().min(256).max(64_000).default(4096),
  allowDataCollection: z.boolean().default(false),
});
export type AiSettings = z.infer<typeof aiSettingsSchema>;

export interface TokenPrices { inputUsdPerMillion: number; outputUsdPerMillion: number }

export const costOfTokens = (p: TokenPrices, input: number, output: number) => (input * p.inputUsdPerMillion + output * p.outputUsdPerMillion) / 1e6;

/** Rounds up, so a charge never falls below cost. The subtraction absorbs floating-point dust. */
export function toMillicredits(costUsd: number, s: AiSettings): bigint {
  return BigInt(Math.max(0, Math.ceil(costUsd * (1 + s.marginPercent / 100) * s.creditsPerUsd * 1000 - 1e-6)));
}

/**
 * Rough token count without a tokenizer, erring high. Counts bytes, not characters: Tamil and
 * Sinhala take three bytes a letter and also cost several times more tokens than English.
 */
export const estimateTokens = (text: string) => Math.ceil(Buffer.byteLength(text, 'utf8') / 3);
export const IMAGE_TOKENS = 1600;

/** The longest reply the balance can pay for, up to `wanted`. Zero if even the input is too expensive. */
export function affordableOutput(p: TokenPrices, s: AiSettings, inputTokens: number, wanted: number, available: bigint): number {
  if (toMillicredits(costOfTokens(p, inputTokens, wanted), s) <= available) return wanted;
  const budgetUsd = Number(available) / 1000 / s.creditsPerUsd / (1 + s.marginPercent / 100);
  const left = budgetUsd * 1e6 - inputTokens * p.inputUsdPerMillion;
  return left <= 0 ? 0 : Math.max(0, Math.floor(left / p.outputUsdPerMillion) - 1);
}
