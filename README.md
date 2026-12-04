# Tienda Mega Juegos

Aplicación de demostración con React, NestJS, PostgreSQL y pagos de tarjeta en Wompi sandbox o simulación local explícita. No está certificada para producción.

**Estado de verificación:** las pruebas de PostgreSQL se ejecutaron en una base separada; el usuario verificó aprobación y rechazo en Wompi sandbox, incluido su efecto en el inventario. La prueba sandbox de `ERROR` está pospuesta y una interrupción real con el proveedor no se ha verificado. La aplicación no está certificada para producción.

## Preparación

Se necesitan Node.js, npm y una base PostgreSQL dedicada al proyecto. Con las
versiones instaladas, utiliza Node.js **24.15 o superior de la rama 24**, o
**26 o superior**; también es compatible la rama 22 desde la versión 22.22.2.
Comprueba tus versiones con `node --version` y `npm --version`.

Para usar Docker Compose, inicia Docker Desktop y ejecuta desde la raíz en PowerShell:

```powershell
$env:POSTGRES_PASSWORD = Read-Host "Contraseña local de PostgreSQL"
docker compose up -d
docker compose ps
```

Compose usa PostgreSQL 16, crea por defecto el usuario `usuario` y la base `mega_juegos`, y expone el puerto `5432` solo en localhost. La contraseña no está incluida en el archivo; `POSTGRES_USER` y `POSTGRES_DB` también se pueden configurar como variables de entorno. Los datos se conservan en un volumen de Docker. La contraseña y los demás valores de inicialización se aplican al crear el volumen por primera vez; cambiarlos después no modifica la base existente.

Desde la raíz, copia el archivo `.env.example` de cada módulo a su propio
archivo `.env`, **solo si todavía no existe**. Así se conservan las
configuraciones locales existentes:

```powershell
if (-not (Test-Path -LiteralPath 'backend\.env')) {
  Copy-Item -LiteralPath 'backend\.env.example' -Destination 'backend\.env'
}
if (-not (Test-Path -LiteralPath 'frontend\.env')) {
  Copy-Item -LiteralPath 'frontend\.env.example' -Destination 'frontend\.env'
}
```

Configura `DATABASE_URL` en `backend\.env`. Para usar Wompi sandbox, configura
las credenciales correspondientes en `backend\.env` y la llave pública en
`frontend\.env`. No publiques ninguno de estos archivos `.env`. Después,
desde la raíz del proyecto:

```powershell
cd backend
npm install
npm run db:generate
npm run db:migrate
npm run db:seed
npm run start:dev
```

Si la contraseña contiene caracteres especiales, codifícalos para URL en
`DATABASE_URL`.

La semilla crea productos faltantes sin restablecer inventario existente. Las
migraciones modifican la base de datos configurada: utiliza una base destinada
a esta aplicación. La migración que elimina la columna duplicada `reference`
comprueba que cada referencia existente coincida exactamente con `id`; si no
coincide, se detiene sin eliminar la columna. Investiga cualquier discrepancia
antes de resolver y volver a ejecutar una migración fallida. La migración de
IDs conservó temporalmente los anteriores `requestId`; la migración posterior
que elimina `legacyRequestId` se detiene si aún existen órdenes que dependen
de esos identificadores históricos.

En otra terminal, desde la raíz:

```powershell
cd frontend
npm install
npm run dev
```

- Frontend: `http://localhost:5173`
- API: `http://localhost:3000/api`
- Swagger: `http://localhost:3000/docs`
- Salud: `http://localhost:3000/api/health`

Swagger se documenta para ejecución local; este repositorio a su vez incluye una colección [`Postman`](./Postman%20Collection.postman_collection.json) para visualizar ejemplos de consumo de la API expuesta por el backend de la aplicación, así como ejemplos de consumo de la pasarela de pagos.
La interfaz describe parámetros, solicitudes, respuestas y errores; el documento
OpenAPI está disponible en `http://localhost:3000/docs-json`. El ejemplo del
checkout usa un token ficticio: para crear una compra válida se necesita una
sesión de aceptación vigente y un token obtenido según el modo de pago. Usar
«Try it out» para crear una compra modifica inventario y puede enviar una
transacción al proveedor configurado.

## Estructura y documentación

- [`frontend/`](./frontend/): interfaz React, Redux y Vite.
- [`backend/`](./backend/): API NestJS, lógica de compra y conexión con PostgreSQL.
- [`GUIA_DESDE_CERO.md`](./GUIA_DESDE_CERO.md): visión general y recorrido del proyecto.
- [`FRONTEND_DOCUMENTACION_TECNICA.md`](./FRONTEND_DOCUMENTACION_TECNICA.md):
  estado, formulario, pago y pruebas del frontend.
- [`Guia_backend.md`](./Guia_backend.md): componentes y flujo del backend.
- [`PLAN_INTEGRACION_WOMPI.md`](./PLAN_INTEGRACION_WOMPI.md): plan y estado de verificación.

### Modelo de datos

El esquema activo se encuentra en [`backend/prisma/schema.prisma`](./backend/prisma/schema.prisma):

- `Product`: catálogo, precio e inventario disponible.
- `Transaction`: pedido y pago relacionado con un producto. Su `id` UUID también
  se utiliza como referencia ante el proveedor y se devuelve como `reference` en
  la API; no hay una columna separada para la referencia.

| Campo de `Transaction` | Propósito |
| --- | --- |
| `id` | UUID creado por el cliente antes del checkout; es el ID local, la clave de idempotencia y la referencia enviada al proveedor. |
| `requestHash` | SHA-256 de producto, cantidad, cuotas, total esperado, cliente y envío; detecta cambios al reutilizar un ID de orden. No incluye el token de tarjeta. |
| `termsTokenHash` | SHA-256 único del token de aceptación de términos, para impedir su reutilización. |
| `personalTokenHash` | SHA-256 único del token de autorización de datos personales, para impedir su reutilización. |
| `providerId` | Identificador de la transacción asignado por el proveedor; puede estar ausente si el resultado es incierto. |
| `status` | Estado local o informado por el proveedor, incluido `INDETERMINATE` para resultados inciertos. |
| `reservationStatus` | Estado de la reserva de inventario: `RESERVED`, `CONFIRMED` o `RELEASED`. |
| `amountInCents` | Subtotal de productos en centavos de COP, sin tarifas. |
| `baseFeeInCents`, `deliveryInCents` | Tarifas base y de envío en centavos de COP. |
| `totalInCents`, `currency` | Total solicitado en centavos y moneda del pago, actualmente `COP`. |
| `quantity`, `installments` | Cantidad de unidades y cuotas seleccionadas. |
| `productId` | Identificador del producto asociado. |
| `customer`, `delivery` | Datos del comprador y del envío, guardados como JSON. |
| `nextCheckAt`, `checkLeaseUntil`, `checkAttempts` | Programación, bloqueo temporal y fallos consecutivos de conciliación automática. |
| `createdAt`, `updatedAt` | Fechas de creación y última actualización. |

Los hashes de aceptación no almacenan los tokens originales ni constituyen por
sí solos una prueba de consentimiento. La columna `requestHash` es una
comparación de idempotencia, no una firma de seguridad.

El backend persiste datos de cliente y envío en PostgreSQL. Los datos de la
tarjeta permanecen temporalmente en el estado del navegador y no se guardan en
PostgreSQL ni en `localStorage`; el token de tarjeta tampoco se persiste.

### API principal

| Método | Ruta | Uso |
| --- | --- | --- |
| `GET` | `/api/health` | Comprobar que la API responde. |
| `GET` | `/api/products` | Consultar el catálogo; admite `?platform=PS5`, `XBOX` o `SWITCH`. |
| `GET` | `/api/products/:id` | Consultar un producto. |
| `GET` | `/api/checkout-consent` | Obtener los enlaces y la sesión de aceptación. |
| `POST` | `/api/checkouts` | Crear un pedido y solicitar el pago. |
| `GET` | `/api/transactions/:id` | Consultar una transacción por su ID local. |

`POST /api/checkouts` recibe `orderId`, un UUID v4 generado por el frontend
antes de enviar el checkout. `GET /api/transactions/:id` usa ese mismo ID para
recuperar la compra si se pierde la respuesta y acepta `?refresh=false` para
leer el estado guardado sin consultar al proveedor.


## Modos de pago

`PAYMENT_MODE=simulation` activa la simulación local sin llamadas de pago a Wompi. Los números de prueba válidos que empiezan por `400000` se rechazan; los demás se aprueban. Este resultado no confirma ninguna integración ni cobro real.

Para sandbox real, configura `PAYMENT_MODE=wompi`, `WOMPI_API_URL`, `WOMPI_PUBLIC_KEY`, `WOMPI_PRIVATE_KEY` y `WOMPI_INTEGRITY_SECRET` en `backend\.env` o Copia `backend\.env.example` a `backend\.env` con tus valores personaizados. También debes copiar `frontend\.env.example` a `frontend\.env` con tus valores personalizados y configura allí la misma clave pública como `VITE_WOMPI_PUBLIC_KEY`. Nunca pongas la clave privada ni el secreto de integridad en `VITE_*`, el código o el control de versiones. Rota cualquier credencial privada que se haya compartido fuera de un canal seguro.

El backend falla si falta configuración obligatoria; no cambia silenciosamente a simulación. Se permite únicamente la URL configurada del sandbox colombiano. Reinicia el backend y el frontend después de cambiar sus archivos `.env`.

## Flujo y recuperación

El formulario solicita entre 1 y 36 cuotas y la aceptación explícita de los dos documentos del comercio. En modo Wompi, el navegador tokeniza la tarjeta y genera el UUID de la orden antes de enviarla al backend. Ese ID también es la referencia del proveedor; el backend calcula el monto en centavos y la firma de integridad. La tarjeta y los tokens no se guardan en la base de datos ni en `localStorage`.

El inventario se reserva en PostgreSQL antes de solicitar el pago. Al aprobar se confirma la reserva; ante un resultado definitivamente no aprobado se libera. `PENDING` y `INDETERMINATE` no significan rechazo: conservan la reserva y no permiten iniciar otro pago desde la pantalla de estado.

La pantalla consulta automáticamente el estado guardado cada cinco segundos; el botón de consulta manual solicita una actualización al proveedor. El backend también consulta transacciones pendientes con ID de Wompi mientras esté ejecutándose. Si fallan las consultas automáticas, reintenta con espera creciente y las pausa después de cinco fallos; el pedido y su reserva permanecen pendientes. Una consulta manual exitosa reanuda el seguimiento si todavía está pendiente.

No se implementaron webhooks. Si se perdió la respuesta de creación y no se conoce el ID de Wompi, verifica manualmente la referencia en el panel o con soporte, **sin reenviar el pago**. Una vez identificado el ID, desde `backend` ejecuta:

```powershell
npm run payment:reconcile -- <uuid-de-orden> <id-de-transaccion-wompi>
```

El comando consulta a Wompi y valida referencia, importe y moneda antes de aplicar el resultado. Si no se puede identificar la transacción, mantén la reserva y continúa la revisión manual. Las sesiones de aceptación se guardan temporalmente en memoria del backend: si este se reinicia hay que volver a aceptar los documentos; para varias instancias se requiere afinidad de sesión o un almacén compartido seguro.

## Pruebas

```powershell
cd backend
npm test
npm run test:e2e
npm run build
```

Las pruebas de integración PostgreSQL solo se ejecutan si `TEST_DATABASE_URL`
apunta a una base de pruebas **separada y ya migrada**; crean y eliminan
únicamente sus propios registros. Sin esa variable se omiten y la suite puede
terminar correctamente sin ejecutar esas pruebas.

Por ejemplo, con el contenedor Compose y el usuario predeterminado `usuario`,
crea `mega_juegos_test` **solo si esa base dedicada aún no existe**. Ejecuta
desde la raíz, en una terminal donde `POSTGRES_PASSWORD` siga configurada:

```powershell
docker compose exec postgres createdb -U usuario mega_juegos_test
```

Si cambiaste `POSTGRES_USER`, usa ese usuario en lugar de `usuario`. Si abriste
otra terminal, vuelve a establecer `POSTGRES_PASSWORD` como se indica en
Preparación para que Compose pueda leer su configuración.

En una terminal PowerShell situada en `backend`, establece la URL de la base
de pruebas en el entorno de esa terminal. La URL tiene la misma forma que
`DATABASE_URL`, pero con `mega_juegos_test` como nombre de base. `Read-Host`
mostrará la URL mientras la escribes; no la compartas:

```powershell
$env:TEST_DATABASE_URL = Read-Host "URL de la base PostgreSQL de pruebas"
```

Comprueba que la URL apunta a la base de pruebas dedicada. Después aplica las
migraciones **a esa base**, sin cambiar permanentemente la URL del backend, y
ejecuta las pruebas:

```powershell
& $env:ComSpec /c 'set "DATABASE_URL=%TEST_DATABASE_URL%" && npm run db:migrate'
npm run test:e2e
```

El primer comando modifica la variable solo en el proceso `cmd` que ejecuta la
migración; no cambia `backend\.env`. Verifica que la salida de Vitest no indique
que se omitieron las pruebas de PostgreSQL. No configures la URL de la base
principal como `TEST_DATABASE_URL`.

Para medir la cobertura de las pruebas unitarias del backend, ejecuta desde
`backend`. La configuración incluye todos los archivos TypeScript de
`backend/src` excepto los tests y exige más del 80% en cada métrica. Estas
pruebas no necesitan PostgreSQL; las pruebas de integración se ejecutan por
separado con `npm run test:e2e` y una base de pruebas dedicada y migrada.

```powershell
npm run test:cov
```

```powershell
cd ..\frontend
npm test
npm run build
npm run lint
npm run test:cov
```

Resultados de cobertura medidos con la configuración actual:

| Módulo | Sentencias | Ramas | Funciones | Líneas |
| --- | ---: | ---: | ---: | ---: |
| Backend (unitarias) | 87,95% | 84,29% | 90,38% | 91,89% |
| Frontend (archivos incluidos por Vitest) | 88,13% | 85,66% | 87,65% | 92,39% |

Las pruebas usan Vitest, aunque el enunciado original menciona Jest. El resultado del frontend refleja los archivos incluidos en su configuración actual, no necesariamente todos sus archivos fuente.

Las pruebas con mocks y la simulación no sustituyen una prueba controlada con credenciales sandbox válidas. No utilices datos de tarjetas reales.
