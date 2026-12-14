# TamSa Boutique — Backend

API REST para una demostración académica de comercio electrónico de **TamSa Boutique**, un emprendimiento de vestuario y accesorios. Permite consultar el catálogo, crear pedidos con reserva de inventario e integrar pagos de prueba mediante **Transbank Webpay Plus (ambiente de integración)**.

> **Alcance:** proyecto académico y entorno de desarrollo. No está preparado para operar con pagos reales ni para exponerse públicamente sin medidas adicionales de seguridad y operación.

## Tecnologías

- **Node.js 22** y **Express**: servidor y API REST.
- **PostgreSQL** y paquete **pg**: persistencia y transacciones SQL.
- **Transbank SDK**: integración con Webpay Plus en ambiente de integración.
- **dotenv**: configuración por variables de entorno.
- **cors**: acceso desde el frontend Angular local.
- **nodemon**: recarga durante el desarrollo.

## Funcionalidades implementadas

- Consulta del catálogo de productos, categorías y variantes.
- Creación y consulta de pedidos.
- Reserva de stock al generar un pedido, con vencimiento inicial de **15 minutos**.
- Inicio de pagos con Webpay Plus y procesamiento del retorno del navegador.
- Consulta del estado de pago de un pedido.
- Validación de monto, identificador de compra y resultado informado por Transbank antes de confirmar un pago.
- Restauración de stock cuando corresponde rechazar un pago o cancelar una reserva sin intento de pago.
- Conciliación de reservas vencidas, ejecutable manualmente o mediante un job periódico opcional.
- Bloqueos de PostgreSQL e idempotencia para reducir el riesgo de procesar dos veces una misma transacción.

## Estructura principal

```text
backend/
├── src/
│   ├── config/
│   │   └── database.js
│   ├── controllers/
│   │   ├── pedidos.controller.js
│   │   ├── pagos.controller.js
│   │   └── conciliacion.controller.js
│   ├── routes/
│   │   ├── productos.routes.js
│   │   ├── pedidos.routes.js
│   │   ├── pagos.routes.js
│   │   └── conciliacion.routes.js
│   ├── services/
│   │   ├── webpay.service.js
│   │   ├── inventario.service.js
│   │   ├── confirmacion-pago.service.js
│   │   ├── bloqueo-pago.service.js
│   │   └── conciliacion.service.js
│   ├── jobs/
│   │   └── conciliacion.job.js
│   └── scripts/
│       └── ...
├── webpay-test.html
├── .env
└── package.json
```

La estructura muestra los archivos principales desarrollados; pueden existir otros archivos en el repositorio.

## Requisitos

- Node.js 22 (o una versión compatible con las dependencias instaladas).
- PostgreSQL en ejecución.
- Base de datos con el esquema y datos iniciales del proyecto.
- Conectividad con el ambiente de integración de Transbank para las pruebas de pago.

## Instalación y ejecución

Desde la carpeta `backend`:

```bash
npm install
```

Configurar el archivo `.env` con los nombres de variables utilizados en `src/config/database.js` y el resto de los módulos. Como referencia:

```dotenv
PORT=3000

# Configurar la conexión según src/config/database.js
# DB_HOST=localhost
# DB_PORT=5432
# DB_NAME=tamsa_boutique
# DB_USER=...
# DB_PASSWORD=...

# Clave para ejecutar la conciliación manual
ADMIN_API_KEY=reemplazar_por_una_clave_aleatoria_larga

# Desactivado por defecto durante el desarrollo
CONCILIACION_AUTOMATICA=false
```

> **Importante:** los nombres `DB_*` son ilustrativos; comprobar los nombres exactos en `database.js`. La integración de Transbank utiliza la configuración definida en `webpay.service.js`. No copiar credenciales reales al repositorio.

Para iniciar el backend en modo desarrollo:

```bash
npm run dev
```

Servidor local predeterminado: `http://localhost:3000`.

Para verificar conectividad con PostgreSQL:

```http
GET http://localhost:3000/api/health
```

Respuesta esperada cuando la conexión está disponible:

```json
{
  "status": "OK",
  "message": "Backend TamSa Boutique funcionando",
  "database": "connected"
}
```

El servidor habilita CORS para el frontend local en `http://localhost:4200`.

## Endpoints principales

| Método | Ruta | Descripción |
|---|---|---|
| `GET` | `/api/health` | Verifica servidor y conexión a la base de datos. |
| `GET` | `/api/productos` | Consulta el catálogo de productos. |
| `POST` | `/api/pedidos` | Crea un pedido y reserva stock. |
| `GET` | `/api/pedidos/:id` | Consulta pedidos según las rutas implementadas. |
| `POST` | `/api/pagos/iniciar` | Inicia una transacción Webpay para un pedido. |
| `GET / POST` | `/api/pagos/retorno` | Recibe el retorno del flujo de pago. |
| `GET` | `/api/pagos/estado/:pedidoId` | Consulta el estado de pago del pedido. |
| `POST` | `/api/conciliacion` | Ejecuta conciliación manual; requiere `x-admin-key`. |
| `GET` | `/webpay-test` | Página auxiliar de pruebas de integración. |

**Nota:** consultar los archivos de rutas para conocer los parámetros y cuerpos exactos de cada solicitud. El endpoint de conciliación es `POST` porque puede modificar pedidos, transacciones y stock.

### Conciliación manual

```bash
curl -X POST http://localhost:3000/api/conciliacion \
  -H 'x-admin-key: TU_CLAVE_ADMIN'
```

Sin una clave válida, la API responde `403`.

La clave administrativa debe mantenerse exclusivamente en el backend o en herramientas de administración; **no debe incorporarse al código del frontend Angular**.

## Flujo de compra y pago

1. **Catálogo:** el cliente consulta los productos y selecciona variantes.
2. **Pedido:** el backend valida disponibilidad, descuenta temporalmente las unidades y registra la reserva de inventario.
3. **Inicio de pago:** se registra un intento de pago y se solicita a Webpay Plus una transacción de integración.
4. **Retorno de Webpay:** el backend comprueba el resultado y valida los datos de la transacción.
5. **Confirmación:** si el pago fue autorizado y las validaciones coinciden, el pedido pasa a `pagado`.
6. **Rechazo:** si Transbank confirma un resultado fallido válido, se registra el rechazo y se restituye el inventario correspondiente.
7. **Conciliación:** las reservas vencidas se revisan para resolver resultados confirmados y detectar casos que requieren revisión.

### Manejo de reservas y estados ambiguos

La reserva inicial dura 15 minutos. **El vencimiento no implica liberar automáticamente el stock si existe un intento de pago cuyo resultado no es concluyente.**

- `AUTHORIZED`: puede conciliarse como pago aprobado, previa validación.
- `FAILED`: puede conciliarse como pago rechazado, previa validación.
- `INITIALIZED`: permanece pendiente de revisión; no se libera stock por suposición.
- `preparando`: intento local que requiere revisión; no se libera stock automáticamente.
- Pedido vencido **sin transacción de pago**: puede cancelarse y restituirse el stock.

Este comportamiento prioriza evitar inconsistencias entre el pago externo y el inventario local.

## Conciliación automática

El archivo `src/jobs/conciliacion.job.js` permite ejecutar la conciliación periódicamente. El intervalo definitivo configurado es de **5 minutos**.

Para habilitarlo en una única instancia local:

```dotenv
CONCILIACION_AUTOMATICA=true
```

Reiniciar el servidor para aplicar el cambio. Para el desarrollo normal se recomienda mantenerlo en `false` y usar la conciliación manual cuando sea necesario.

El job y el endpoint manual comparten un control de ejecución para evitar superposiciones **dentro del mismo proceso Node.js**. Este mecanismo no coordina múltiples procesos o servidores.

## Base de datos

El proyecto utiliza las siguientes tablas principales:

| Tabla | Propósito |
|---|---|
| `usuarios` | Información de usuarios. |
| `categorias` | Clasificación de productos. |
| `productos` | Catálogo. |
| `variantes` | Opciones de producto y unidades disponibles. |
| `pedidos` | Pedidos, estados y vigencia de reservas. |
| `detalle_pedidos` | Productos y cantidades asociados a cada pedido. |
| `transacciones_pago` | Intentos de pago, tokens y estados de Webpay. |

Se utilizan transacciones SQL y bloqueos de filas para proteger las actualizaciones de inventario. Las operaciones de conciliación de una transacción comparten una conexión PostgreSQL y emplean un bloqueo asesor por token (`pg_advisory_xact_lock`).

**El repositorio debe incluir el script de creación de tablas y, cuando corresponda, datos de prueba**, para que otras personas puedan reproducir el entorno. Este README no reemplaza esos scripts.

## Pruebas realizadas

Durante el desarrollo se verificaron, entre otros, estos escenarios:

- Creación de pedidos con reserva de stock.
- Cancelación de una reserva vencida sin transacción, con restitución del inventario.
- Confirmación de un pago autorizado.
- Registro de un pago rechazado y recuperación de stock.
- Repetición del retorno de pago sin duplicar sus efectos.
- Clasificación conservadora de transacciones `INITIALIZED` y `preparando`.
- Dos solicitudes de conciliación simultáneas sobre un pedido ya pagado, ambas con resultado `sin_cambios`.
- Conciliación manual mediante `POST`, con respuesta `403` cuando falta la clave administrativa.
- Ejecución automática del job con un intervalo temporal de 30 segundos, posteriormente restaurado a cinco minutos.

La prueba de concurrencia mencionada comprueba un caso de idempotencia, pero no constituye una prueba exhaustiva de todas las condiciones de carrera posibles.

## Consideraciones del desarrollo

Durante la implementación se abordaron varios desafíos:

- **Consistencia de inventario:** se incorporaron reservas y transacciones SQL para evitar descontar o restituir stock de forma incorrecta.
- **Diferencia entre el estado local y Webpay:** se agregó conciliación para comprobar pagos pendientes y evitar decidir el resultado únicamente a partir del retorno del navegador.
- **Operaciones repetidas:** se aplicaron validaciones de estado, idempotencia y bloqueos por token.
- **Fallos durante el inicio de pago:** se introdujo el estado `preparando` para identificar intentos que necesitan revisión.
- **Ejecuciones simultáneas de conciliación:** se centralizó el ejecutor para compartir el control de superposición entre el endpoint manual y el job periódico.
- **Seguridad del endpoint administrativo:** se cambió la operación de `GET` a `POST` y se agregó validación mediante `x-admin-key`.

## Limitaciones y mejoras futuras

Esta implementación es una **demo académica**. Antes de utilizarla en producción sería necesario, como mínimo:

- Incorporar autenticación y autorización completas para clientes y administradores.
- Proteger los endpoints sensibles y aplicar validaciones rigurosas a todas las entradas.
- Establecer timeouts y políticas de reintento para las consultas externas a Transbank.
- Coordinar la conciliación entre múltiples instancias mediante un mecanismo distribuido.
- Implementar revisión administrativa y resolución controlada de transacciones ambiguas.
- Añadir pruebas automatizadas de integración, concurrencia y recuperación ante fallos.
- Configurar registros estructurados, monitoreo, HTTPS y gestión segura de secretos.
- Preparar migraciones de base de datos y procedimientos de despliegue.

## Uso académico

Backend desarrollado como parte del proyecto **TamSa Boutique**, para apoyar la demostración de un sistema de comercio electrónico y su integración posterior con un frontend Angular.

La pasarela de pago utilizada corresponde al **ambiente de integración de Transbank**: las transacciones de prueba no representan cobros reales.
