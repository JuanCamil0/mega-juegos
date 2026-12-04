import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class HealthResponseDoc {
  @ApiProperty({ example: 'ok' })
  status!: string;
}

export class ProductResponseDoc {
  @ApiProperty({ example: 'ps5-elden' })
  id!: string;

  @ApiProperty({ example: 'Elden Ring' })
  name!: string;

  @ApiProperty({ enum: ['PS5', 'XBOX', 'SWITCH'], example: 'PS5' })
  platform!: string;

  @ApiProperty({ example: 'Edición estándar para PS5' })
  description!: string;

  @ApiProperty({ type: 'integer', description: 'Precio por unidad en pesos colombianos.', example: 249900 })
  price!: number;

  @ApiProperty({ type: 'integer', description: 'Unidades disponibles para reservar.', example: 8 })
  stock!: number;

  @ApiProperty({ example: '' })
  imageUrl!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: string;
}

export class ConsentSessionResponseDoc {
  @ApiProperty({ format: 'uuid', description: 'ID de sesión de aceptación requerido para crear el checkout.' })
  id!: string;

  @ApiProperty({ enum: ['wompi', 'simulation'], description: 'Modo de pago configurado en el backend.' })
  mode!: string;

  @ApiProperty({ format: 'uri', description: 'Enlace al documento de términos que debe aceptar el comprador.' })
  termsUrl!: string;

  @ApiProperty({ format: 'uri', description: 'Enlace al documento de autorización de datos personales.' })
  personalDataUrl!: string;
}

export class CheckoutCustomerDoc {
  @ApiProperty({ minLength: 1, example: 'Cliente de prueba' })
  name!: string;

  @ApiProperty({ format: 'email', minLength: 1, example: 'prueba@example.com' })
  email!: string;

  @ApiProperty({ minLength: 1, example: '3000000000' })
  phone!: string;

  @ApiProperty({ minLength: 1, example: '123456' })
  document!: string;
}

export class CheckoutDeliveryDoc {
  @ApiProperty({ minLength: 1, example: 'Calle de prueba 123' })
  address!: string;

  @ApiProperty({ minLength: 1, example: 'Bogotá' })
  city!: string;

  @ApiProperty({ minLength: 1, example: 'Cundinamarca' })
  region!: string;

  @ApiProperty({ minLength: 1, example: '110111' })
  postalCode!: string;
}

export class CheckoutRequestDoc {
  @ApiProperty({
    format: 'uuid',
    example: '00000000-0000-4000-8000-000000000001',
    description: 'UUID v4 generado por el cliente antes del checkout. Se usa como ID de la orden, referencia e identificador de idempotencia.',
  })
  orderId!: string;

  @ApiProperty({ minLength: 1, example: 'ps5-elden' })
  productId!: string;

  @ApiProperty({ type: 'integer', minimum: 1, maximum: 2147483647, example: 1 })
  quantity!: number;

  @ApiProperty({ type: 'integer', minimum: 1, maximum: 36, example: 1 })
  installments!: number;

  @ApiProperty({
    type: 'integer',
    minimum: 1,
    maximum: 2147483647,
    example: 25390000,
    description: 'Total mostrado al comprador, en centavos de COP, incluidas las tarifas. El backend lo contrasta con el catálogo.',
  })
  expectedTotalInCents!: number;

  @ApiProperty({
    minLength: 1,
    example: 'token-de-tarjeta-de-prueba',
    description: 'Token de tarjeta obtenido del proveedor; nunca envíes el número de tarjeta ni el CVC a esta API.',
  })
  cardToken!: string;

  @ApiProperty({
    format: 'uuid',
    example: '00000000-0000-4000-8000-000000000002',
    description: 'UUID v4 obtenido desde GET /api/checkout-consent.',
  })
  consentSessionId!: string;

  @ApiProperty({ type: Boolean, enum: [true], description: 'El comprador aceptó explícitamente los términos.' })
  acceptedTerms!: boolean;

  @ApiProperty({ type: Boolean, enum: [true], description: 'El comprador aceptó explícitamente la autorización de datos personales.' })
  acceptedPersonalData!: boolean;

  @ApiProperty({ type: () => CheckoutCustomerDoc })
  customer!: CheckoutCustomerDoc;

  @ApiProperty({ type: () => CheckoutDeliveryDoc })
  delivery!: CheckoutDeliveryDoc;
}

export class TransactionResponseDoc {
  @ApiProperty({ format: 'uuid', description: 'ID local de la orden generado por el cliente.', example: '00000000-0000-4000-8000-000000000001' })
  id!: string;

  @ApiProperty({ format: 'uuid', example: '00000000-0000-4000-8000-000000000001', description: 'Referencia enviada al proveedor; coincide con el ID local de la orden.' })
  reference!: string;

  @ApiProperty({
    enum: ['PENDING', 'APPROVED', 'DECLINED', 'ERROR', 'VOIDED', 'INDETERMINATE'],
    example: 'PENDING',
    description: 'PENDING está en procesamiento; INDETERMINATE indica un resultado incierto y no debe provocar un nuevo pago.',
  })
  status!: string;

  @ApiProperty({ type: 'integer', description: 'Total de la compra en centavos de COP.', example: 25390000 })
  totalInCents!: number;

  @ApiProperty({ enum: ['COP'], example: 'COP' })
  currency!: string;

  @ApiPropertyOptional({ description: 'Aviso cuando la consulta al proveedor falla, está en curso o se pausó.' })
  syncError?: string;
}

export class ApiErrorResponseDoc {
  @ApiProperty({ type: 'integer', description: 'Código HTTP de la respuesta.' })
  statusCode!: number;

  @ApiProperty({ description: 'Descripción del error.' })
  message!: string;

  @ApiPropertyOptional({ description: 'Nombre del error HTTP, cuando está disponible.' })
  error?: string;
}
