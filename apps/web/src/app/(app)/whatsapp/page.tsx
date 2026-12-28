import { Inbox } from '@/features/whatsapp/inbox';

export default async function WhatsappPage({ searchParams }: PageProps<'/whatsapp'>) {
  const { c } = await searchParams;
  return <Inbox start={typeof c === 'string' && /^[0-9a-f-]{36}$/.test(c) ? c : null} />;
}
