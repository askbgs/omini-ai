import type { Locale } from '@omniai/shared';
import en_whatsapp from '@/assets/screens/en-whatsapp.webp';
import en_whatsapp_tall from '@/assets/screens/en-whatsapp-tall.webp';
import en_chat from '@/assets/screens/en-chat.webp';
import en_chat_tall from '@/assets/screens/en-chat-tall.webp';
import en_images from '@/assets/screens/en-images.webp';
import en_images_tall from '@/assets/screens/en-images-tall.webp';
import en_workflows from '@/assets/screens/en-workflows.webp';
import en_workflows_tall from '@/assets/screens/en-workflows-tall.webp';
import en_assistant from '@/assets/screens/en-assistant.webp';
import en_assistant_tall from '@/assets/screens/en-assistant-tall.webp';
import ta_whatsapp from '@/assets/screens/ta-whatsapp.webp';
import ta_whatsapp_tall from '@/assets/screens/ta-whatsapp-tall.webp';
import ta_chat from '@/assets/screens/ta-chat.webp';
import ta_chat_tall from '@/assets/screens/ta-chat-tall.webp';
import ta_images from '@/assets/screens/ta-images.webp';
import ta_images_tall from '@/assets/screens/ta-images-tall.webp';
import ta_workflows from '@/assets/screens/ta-workflows.webp';
import ta_workflows_tall from '@/assets/screens/ta-workflows-tall.webp';
import ta_assistant from '@/assets/screens/ta-assistant.webp';
import ta_assistant_tall from '@/assets/screens/ta-assistant-tall.webp';
import si_whatsapp from '@/assets/screens/si-whatsapp.webp';
import si_whatsapp_tall from '@/assets/screens/si-whatsapp-tall.webp';
import si_chat from '@/assets/screens/si-chat.webp';
import si_chat_tall from '@/assets/screens/si-chat-tall.webp';
import si_images from '@/assets/screens/si-images.webp';
import si_images_tall from '@/assets/screens/si-images-tall.webp';
import si_workflows from '@/assets/screens/si-workflows.webp';
import si_workflows_tall from '@/assets/screens/si-workflows-tall.webp';
import si_assistant from '@/assets/screens/si-assistant.webp';
import si_assistant_tall from '@/assets/screens/si-assistant-tall.webp';
import type { Screens } from './jobs';

/** Taken from the app itself with example data. Take them again when the screens change much. */
export const SCREENS: Record<Locale, Screens> = {
  en: { whatsapp: { wide: en_whatsapp, tall: en_whatsapp_tall }, chat: { wide: en_chat, tall: en_chat_tall }, images: { wide: en_images, tall: en_images_tall }, workflows: { wide: en_workflows, tall: en_workflows_tall }, assistant: { wide: en_assistant, tall: en_assistant_tall }, },
  ta: { whatsapp: { wide: ta_whatsapp, tall: ta_whatsapp_tall }, chat: { wide: ta_chat, tall: ta_chat_tall }, images: { wide: ta_images, tall: ta_images_tall }, workflows: { wide: ta_workflows, tall: ta_workflows_tall }, assistant: { wide: ta_assistant, tall: ta_assistant_tall }, },
  si: { whatsapp: { wide: si_whatsapp, tall: si_whatsapp_tall }, chat: { wide: si_chat, tall: si_chat_tall }, images: { wide: si_images, tall: si_images_tall }, workflows: { wide: si_workflows, tall: si_workflows_tall }, assistant: { wide: si_assistant, tall: si_assistant_tall }, },
};
