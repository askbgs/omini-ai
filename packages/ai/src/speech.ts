import type { PrismaClient } from '@omniai/database';
import { z } from 'zod';

/** The model that turns speech into text for everyone. Administrators can choose another one. */
export const SPEECH_SETTING = 'speech';
const speechSettingsSchema = z.object({ model: z.string().default('openai/gpt-4o-transcribe') });
export async function getSpeechModel(prisma: PrismaClient): Promise<string> {
  return speechSettingsSchema.parse((await prisma.systemSetting.findUnique({ where: { key: SPEECH_SETTING } }))?.value ?? {}).model;
}
