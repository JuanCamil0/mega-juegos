import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { CheckoutRepository } from '../dist/infrastructure/checkout-repository.js';
import { WompiClient } from '../dist/infrastructure/wompi-client.js';

const [orderId, providerId] = process.argv.slice(2);
const { DATABASE_URL, PAYMENT_MODE, WOMPI_API_URL, WOMPI_PUBLIC_KEY, WOMPI_PRIVATE_KEY, WOMPI_INTEGRITY_SECRET } = process.env;
if (!orderId || !providerId || !DATABASE_URL || PAYMENT_MODE !== 'wompi' ||
    !WOMPI_API_URL || !WOMPI_PUBLIC_KEY || !WOMPI_PRIVATE_KEY || !WOMPI_INTEGRITY_SECRET) {
  throw new Error('Provide order ID, provider ID and valid Wompi environment configuration');
}
const url = new URL(WOMPI_API_URL);
if (url.origin !== 'https://api-sandbox.co.uat.wompi.dev' || url.pathname.replace(/\/$/, '') !== '/v1') {
  throw new Error('WOMPI_API_URL must point to the Wompi sandbox');
}

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: DATABASE_URL }) });
try {
  const repository = new CheckoutRepository(db);
  const order = await repository.findById(orderId);
  if (!order || order.status !== 'INDETERMINATE' || order.providerId || order.reservationStatus !== 'RESERVED') {
    throw new Error('Order is not awaiting manual reconciliation');
  }
  const wompi = new WompiClient({
    baseUrl: WOMPI_API_URL, publicKey: WOMPI_PUBLIC_KEY,
    privateKey: WOMPI_PRIVATE_KEY, integritySecret: WOMPI_INTEGRITY_SECRET,
  });
  const providerTransaction = await wompi.getTransaction(providerId);
  if (providerTransaction.id !== providerId) throw new Error('Provider transaction ID does not match');
  const result = await repository.applyProviderResult(orderId, providerTransaction);
  console.log(`Order ${result.id}: ${result.status}`);
} catch {
  console.error('Reconciliation failed. Verify the order and provider transaction in Wompi; no retry was sent.');
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
