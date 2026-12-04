import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiBody, ApiConflictResponse, ApiCreatedResponse,
  ApiInternalServerErrorResponse, ApiNotFoundResponse, ApiOkResponse,
  ApiOperation, ApiParam, ApiQuery, ApiTags,
} from '@nestjs/swagger';
import {
  ApiErrorResponseDoc, CheckoutRequestDoc, ConsentSessionResponseDoc, HealthResponseDoc,
  ProductResponseDoc, TransactionResponseDoc,
} from './api-docs.js';
import { AppService } from './app.service.js';

@ApiTags('Store')
@ApiInternalServerErrorResponse({ description: 'Error interno o fallo de una dependencia.', type: ApiErrorResponseDoc })
@Controller('api')
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get('health')
  @ApiOperation({ summary: 'Comprobar que la API responde' })
  @ApiOkResponse({ description: 'La API responde.', type: HealthResponseDoc })
  health() {
    return { status: 'ok' };
  }

  @Get('products')
  @ApiOperation({ summary: 'Consultar el catálogo de productos' })
  @ApiQuery({
    name: 'platform', required: false, type: String, example: 'PS5',
    description: 'Filtra por plataforma; el backend admite el valor en mayúsculas o minúsculas.',
  })
  @ApiOkResponse({ description: 'Productos del catálogo.', type: ProductResponseDoc, isArray: true })
  @ApiBadRequestResponse({ description: 'La plataforma no es válida.', type: ApiErrorResponseDoc })
  getProducts(@Query('platform') platform?: string) {
    return this.appService.getProducts(platform?.toUpperCase());
  }

  @Get('products/:id')
  @ApiOperation({ summary: 'Consultar un producto por su ID' })
  @ApiParam({ name: 'id', type: String, example: 'ps5-elden' })
  @ApiOkResponse({ description: 'Producto encontrado.', type: ProductResponseDoc })
  @ApiNotFoundResponse({ description: 'El producto no existe.', type: ApiErrorResponseDoc })
  getProduct(@Param('id') id: string) {
    return this.appService.getProduct(id);
  }

  @Get('checkout-consent')
  @ApiOperation({
    summary: 'Obtener una sesión de aceptación',
    description: 'Muestra ambos documentos al comprador y solicita su aceptación explícita. La sesión vence como máximo a los 10 minutos y se mantiene en memoria del backend.',
  })
  @ApiOkResponse({ description: 'Sesión y enlaces a los documentos.', type: ConsentSessionResponseDoc })
  getCheckoutConsent() {
    return this.appService.createConsentSession();
  }

  @Post('checkouts')
  @ApiOperation({
    summary: 'Crear una compra y solicitar el pago',
    description: 'Usa una sesión de aceptación vigente y un token de tarjeta. El backend calcula el total y reserva inventario antes de solicitar el pago. No envíes datos de tarjeta sin tokenizar. Un estado INDETERMINATE no implica rechazo: consulta la orden y no envíes un nuevo pago.',
  })
  @ApiBody({ type: CheckoutRequestDoc, description: 'Datos del pedido y aceptación explícita de ambos documentos.' })
  @ApiCreatedResponse({ description: 'Compra creada o recuperación idempotente; consulta el estado de la transacción.', type: TransactionResponseDoc })
  @ApiBadRequestResponse({ description: 'Datos inválidos, sesión de aceptación vencida, producto inexistente o precio desactualizado.', type: ApiErrorResponseDoc })
  @ApiConflictResponse({ description: 'Inventario insuficiente o conflicto de idempotencia o aceptación.', type: ApiErrorResponseDoc })
  createCheckout(@Body() body: unknown) {
    return this.appService.createCheckout(body);
  }

  @Get('transactions/:id')
  @ApiOperation({ summary: 'Consultar una transacción por su ID local' })
  @ApiParam({ name: 'id', type: String, format: 'uuid', description: 'UUID v4 de la orden; no es el ID del proveedor.' })
  @ApiQuery({
    name: 'refresh', required: false, type: String, example: 'false',
    description: 'Solo el valor false evita consultar al proveedor. Si se omite, se solicita actualización cuando el estado lo permite.',
  })
  @ApiOkResponse({ description: 'Estado local de la transacción.', type: TransactionResponseDoc })
  @ApiNotFoundResponse({ description: 'ID inválido o transacción no encontrada.', type: ApiErrorResponseDoc })
  getTransaction(@Param('id') id: string, @Query('refresh') refresh?: string) {
    return this.appService.getTransaction(id, refresh !== 'false');
  }
}
