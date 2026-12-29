import { connection } from 'next/server';
import { PaddlePage } from '@/features/billing/pay';

/** Paddle's window opens here, for orders and for the links in its emails. */
export default async function PayPage() {
  await connection(); // the address of the script is read when the page is asked for
  const test = process.env.INTEGRATIONS_TEST_URL;
  return <PaddlePage script={test ? `${test}/paddle/v2/paddle.js` : 'https://cdn.paddle.com/paddle/v2/paddle.js'} />;
}
