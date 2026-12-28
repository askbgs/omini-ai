import { Invoice } from '@/features/billing/invoice';

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) { return <Invoice id={(await params).id} />; }
