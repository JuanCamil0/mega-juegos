import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import axios from 'axios';
import type { Transaction } from '@prisma/client';
import { CheckoutConflict, CheckoutRepository, InsufficientStock, PriceChanged, ProductNotFound, type CheckoutDetails } from './infrastructure/checkout-repository.js';
import { PrismaService } from './infrastructure/prisma.service.js';
import { WompiClient, type AcceptanceDocuments, type WompiTransaction } from './infrastructure/wompi-client.js';

interface ConsentSession {
  documents: AcceptanceDocuments;
  expiresAt: number;
}

interface CheckoutSubmission extends Omit<CheckoutDetails, 'termsTokenHash' | 'personalTokenHash'> {
  cardToken: string;
  consentSessionId: string;
  acceptedTerms: boolean;
  acceptedPersonalData: boolean;
}

const maxReconciliationAttempts = 5;
const reconciliationRetryBaseMs = 30000;

function publicTransaction(transaction: Transaction) {
  const reconciliationPaused = transaction.status === 'PENDING' &&
    transaction.checkAttempts >= maxReconciliationAttempts && !transaction.nextCheckAt;
  return {
    id: transaction.id,
    reference: transaction.id,
    status: transaction.status,
    totalInCents: transaction.totalInCents,
    currency: transaction.currency,
    ...(reconciliationPaused ? { syncError: 'La consulta automática se pausó. Consulta manualmente o contacta soporte.' } : {}),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requiredStrings(value: unknown, keys: string[]): boolean {
  return isRecord(value) && keys.every((key) => typeof value[key] === 'string' && value[key].trim().length > 0);
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function acceptanceExpiry(token: string): number {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Invalid acceptance token from Wompi');
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch {
    throw new Error('Invalid acceptance token from Wompi');
  }
  if (!isRecord(payload)) throw new Error('Invalid acceptance token from Wompi');
  if (payload.exp === undefined) return Number.POSITIVE_INFINITY;
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) {
    throw new Error('Invalid acceptance token expiration from Wompi');
  }
  return payload.exp * 1000;
}

function parseCheckout(value: unknown): CheckoutSubmission {
  if (!isRecord(value) || !isUuid(value.orderId) || typeof value.productId !== 'string' || !value.productId ||
      !Number.isSafeInteger(value.quantity) || Number(value.quantity) < 1 || Number(value.quantity) > 2147483647 ||
      !Number.isSafeInteger(value.installments) || Number(value.installments) < 1 || Number(value.installments) > 36 ||
      !Number.isSafeInteger(value.expectedTotalInCents) || Number(value.expectedTotalInCents) < 1 ||
      Number(value.expectedTotalInCents) > 2147483647 ||
      typeof value.cardToken !== 'string' || !value.cardToken ||
      !isUuid(value.consentSessionId) || value.acceptedTerms !== true || value.acceptedPersonalData !== true ||
      !requiredStrings(value.customer, ['name', 'email', 'phone', 'document']) ||
      !requiredStrings(value.delivery, ['address', 'city', 'region', 'postalCode'])) {
    throw new BadRequestException('Datos de compra o aceptación incompletos');
  }
  const customer = value.customer as CheckoutDetails['customer'];
  const delivery = value.delivery as CheckoutDetails['delivery'];
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email)) {
    throw new BadRequestException('Correo electrónico inválido');
  }
  return {
    orderId: value.orderId, productId: value.productId, quantity: Number(value.quantity),
    installments: Number(value.installments), customer: {
      name: customer.name, email: customer.email, phone: customer.phone, document: customer.document,
    }, delivery: {
      address: delivery.address, city: delivery.city, region: delivery.region, postalCode: delivery.postalCode,
    }, expectedTotalInCents: Number(value.expectedTotalInCents), cardToken: value.cardToken, consentSessionId: value.consentSessionId,
    acceptedTerms: true, acceptedPersonalData: true,
  };
}

@Injectable()
export class AppService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AppService.name);
  private readonly repository: CheckoutRepository;
  private readonly sessions = new Map<string, ConsentSession>();
  private readonly mode: 'wompi' | 'simulation';
  private readonly wompi: WompiClient | null;
  private timer?: ReturnType<typeof setInterval>;
  private running = false;

  constructor(private readonly db: PrismaService) {
    this.repository = new CheckoutRepository(db);
    const mode = process.env.PAYMENT_MODE;
    if (mode !== 'wompi' && mode !== 'simulation') throw new Error('PAYMENT_MODE must be wompi or simulation');
    this.mode = mode;
    if (mode === 'wompi') {
      const { WOMPI_PUBLIC_KEY, WOMPI_PRIVATE_KEY, WOMPI_INTEGRITY_SECRET, WOMPI_API_URL } = process.env;
      if (!WOMPI_PUBLIC_KEY || !WOMPI_PRIVATE_KEY || !WOMPI_INTEGRITY_SECRET || !WOMPI_API_URL) {
        throw new Error('Wompi configuration is incomplete');
      }
      const url = new URL(WOMPI_API_URL);
      if (url.origin !== 'https://api-sandbox.co.uat.wompi.dev' || url.pathname.replace(/\/$/, '') !== '/v1') {
        throw new Error('WOMPI_API_URL must point to the Wompi sandbox');
      }
      this.wompi = new WompiClient({
        publicKey: WOMPI_PUBLIC_KEY, privateKey: WOMPI_PRIVATE_KEY,
        integritySecret: WOMPI_INTEGRITY_SECRET, baseUrl: WOMPI_API_URL,
      });
    } else {
      this.wompi = null;
    }
  }

  onModuleInit() {
    this.timer = setInterval(() => { void this.reconcilePending(); }, 5000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  getProducts(platform?: string) {
    if (platform && !['PS5', 'XBOX', 'SWITCH'].includes(platform)) throw new BadRequestException('Plataforma inválida');
    return this.db.product.findMany({ where: platform ? { platform: platform as 'PS5' | 'XBOX' | 'SWITCH' } : undefined });
  }

  async getProduct(id: string) {
    const product = await this.db.product.findUnique({ where: { id } });
    if (!product) throw new NotFoundException('Producto no encontrado');
    return product;
  }

  async createConsentSession() {
    for (const [id, session] of this.sessions) {
      if (session.expiresAt <= Date.now()) this.sessions.delete(id);
    }
    const documents = this.wompi ? await this.wompi.getAcceptanceDocuments() : {
      terms: { token: randomUUID(), permalink: 'https://docs.wompi.co/docs/colombia/tokens-de-aceptacion/' },
      personalData: { token: randomUUID(), permalink: 'https://docs.wompi.co/docs/colombia/tokens-de-aceptacion/' },
    };
    const id = randomUUID();
    const expiresAt = this.wompi
      ? Math.min(Date.now() + 10 * 60 * 1000, acceptanceExpiry(documents.terms.token), acceptanceExpiry(documents.personalData.token))
      : Date.now() + 10 * 60 * 1000;
    if (expiresAt <= Date.now()) throw new Error('Wompi returned expired acceptance documents');
    this.sessions.set(id, { documents, expiresAt });
    return { id, mode: this.mode, termsUrl: documents.terms.permalink, personalDataUrl: documents.personalData.permalink };
  }

  async createCheckout(body: unknown) {
    const input = parseCheckout(body);
    const previous = await this.repository.findById(input.orderId);
    if (previous) {
      try {
        return publicTransaction((await this.repository.reserve({
          ...input, termsTokenHash: previous.termsTokenHash, personalTokenHash: previous.personalTokenHash,
        })).transaction);
      } catch (error) {
        if (error instanceof CheckoutConflict) throw new ConflictException('La compra cambió o el identificador ya fue utilizado');
        throw error;
      }
    }
    const session = this.sessions.get(input.consentSessionId);
    if (!session || session.expiresAt <= Date.now()) {
      this.sessions.delete(input.consentSessionId);
      throw new BadRequestException('La aceptación expiró; revisa y acepta los documentos de nuevo');
    }
    let order: Awaited<ReturnType<CheckoutRepository['reserve']>>;
    try {
      order = await this.repository.reserve({
        ...input,
        termsTokenHash: createHash('sha256').update(session.documents.terms.token).digest('hex'),
        personalTokenHash: createHash('sha256').update(session.documents.personalData.token).digest('hex'),
      });
    } catch (error) {
      if (error instanceof InsufficientStock) throw new ConflictException('Inventario insuficiente');
      if (error instanceof ProductNotFound) throw new BadRequestException('Producto no disponible');
      if (error instanceof PriceChanged) throw new BadRequestException('El precio cambió; vuelve a consultar el catálogo');
      if (error instanceof CheckoutConflict) throw new ConflictException('Identificador de compra ya utilizado');
      throw error;
    }
    this.sessions.delete(input.consentSessionId);
    if (!order.created) return publicTransaction(order.transaction);

    let transaction: WompiTransaction;
    try {
      transaction = this.wompi
        ? await this.wompi.createTransaction({
          reference: order.transaction.id,
          amountInCents: order.transaction.totalInCents,
          customerEmail: input.customer.email,
          cardToken: input.cardToken,
          installments: input.installments,
          acceptance: session.documents,
        })
        : {
          id: `simulation-${order.transaction.id}`,
          reference: order.transaction.id,
          amountInCents: order.transaction.totalInCents,
          currency: 'COP',
          status: input.cardToken === 'simulation-declined' ? 'DECLINED' as const : 'APPROVED' as const,
        };
    } catch (error) {
      if (axios.isAxiosError(error) && error.response && [400, 401, 403].includes(error.response.status)) {
        return publicTransaction(await this.repository.failBeforeCreation(order.transaction.id));
      }
      this.logger.error(`No se pudo determinar el resultado del pago ${order.transaction.id}; requiere conciliación`);
      return publicTransaction((await this.repository.findById(order.transaction.id)) ?? order.transaction);
    }
    try {
      return publicTransaction(await this.repository.applyProviderResult(order.transaction.id, transaction));
    } catch {
      this.logger.error(`No se pudo guardar el resultado de ${order.transaction.id}, transacción Wompi ${transaction.id}; requiere conciliación`);
      return publicTransaction((await this.repository.findById(order.transaction.id)) ?? order.transaction);
    }
  }

  async getTransaction(id: string, refresh = true) {
    if (!isUuid(id)) throw new NotFoundException('Transacción no encontrada');
    const transaction = await this.repository.findById(id);
    if (!transaction) throw new NotFoundException('Transacción no encontrada');
    if (refresh && transaction.status === 'PENDING' && transaction.providerId && this.wompi) {
      const now = new Date();
      const lease = new Date(now.getTime() + 60000);
      const claim = await this.db.transaction.updateMany({
        where: {
          id: transaction.id, status: 'PENDING', providerId: transaction.providerId,
          OR: [{ checkLeaseUntil: null }, { checkLeaseUntil: { lt: now } }],
        },
        data: { checkLeaseUntil: lease },
      });
      if (!claim.count) {
        return { ...publicTransaction(transaction), syncError: 'Ya hay una consulta de estado en curso.' };
      }
      try {
        return publicTransaction(await this.repository.applyProviderResult(transaction.id, await this.wompi.getTransaction(transaction.providerId)));
      } catch {
        this.logger.warn(`No se pudo actualizar el estado de ${id}`);
        return { ...publicTransaction(transaction), syncError: 'No se pudo consultar Wompi; el resultado sigue pendiente.' };
      } finally {
        await this.db.transaction.updateMany({
          where: { id: transaction.id, checkLeaseUntil: lease },
          data: { checkLeaseUntil: null },
        });
      }
    }
    return publicTransaction(transaction);
  }

  private async reconcilePending() {
    if (!this.wompi || this.running) return;
    this.running = true;
    try {
      const now = new Date();
      const pending = await this.db.transaction.findMany({
        where: { status: 'PENDING', providerId: { not: null }, nextCheckAt: { lte: now },
          OR: [{ checkLeaseUntil: null }, { checkLeaseUntil: { lt: now } }] },
        take: 10,
        orderBy: { nextCheckAt: 'asc' },
      });
      for (const item of pending) {
        const lease = new Date(Date.now() + 60000);
        const claim = await this.db.transaction.updateMany({
          where: {
            id: item.id, status: 'PENDING', nextCheckAt: { lte: now }, checkAttempts: item.checkAttempts,
            OR: [{ checkLeaseUntil: null }, { checkLeaseUntil: { lt: now } }],
          },
          data: { checkLeaseUntil: lease },
        });
        if (!claim.count || !item.providerId) continue;
        try {
          await this.repository.applyProviderResult(item.id, await this.wompi.getTransaction(item.providerId));
        } catch {
          this.logger.warn(`No se pudo conciliar la transacción ${item.id}`);
          const attempts = item.checkAttempts + 1;
          const nextCheckAt = attempts >= maxReconciliationAttempts
            ? null
            : new Date(Date.now() + reconciliationRetryBaseMs * 2 ** (attempts - 1));
          const updated = await this.db.transaction.updateMany({
            where: { id: item.id, status: 'PENDING', checkLeaseUntil: lease },
            data: { checkLeaseUntil: null, checkAttempts: attempts, nextCheckAt },
          });
          if (updated.count && !nextCheckAt) {
            this.logger.error(`Se agotaron los intentos de conciliación de ${item.id}; requiere revisión manual`);
          }
        }
      }
    } catch {
      this.logger.error('No se pudo ejecutar la conciliación de pagos');
    } finally {
      this.running = false;
    }
  }
}
