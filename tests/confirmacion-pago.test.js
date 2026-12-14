const { test } = require("node:test");
const assert = require("node:assert/strict");

const { confirmarPagoEnBD, rechazarPagoEnBD } = require("../src/services/confirmacion-pago.service");

function crearPago(cambios = {}) {
  return {
    transaccion_id: 1,
    pedido_id: 10,
    estado_transaccion: "iniciada",
    buy_order: "TAMSA-10",
    monto: 15000,
    estado_pedido: "pendiente",
    stock_reservado: true,
    total: 15000,
    ...cambios
  };
}

function crearResultado(cambios = {}) {
  return {
    status: "AUTHORIZED",
    response_code: 0,
    amount: 15000,
    buy_order: "TAMSA-10",
    authorization_code: "123456",
    ...cambios
  };
}

function crearClienteMock(pago, detalles = []) {
  const consultas = [];

  return {
    consultas,

    async query(sql, params = []) {
      consultas.push({ sql, params });

      if (sql.includes("FROM transacciones_pago")) {
        return {
          rows: pago ? [pago] : []
        };
      }

      if (sql.includes("FROM detalle_pedidos")) {
        return { rows: detalles };
      }

      return {
        rows: [],
        rowCount: 1
      };
    }
  };
}

function obtenerActualizaciones(client) {
  return client.consultas.filter((consulta) => consulta.sql.trim().startsWith("UPDATE"));
}

// 1. Confirmación de un pago válido
test("Confirma un pago autorizado con datos válidos", async () => {
  const client = crearClienteMock(crearPago());

  const resultado = await confirmarPagoEnBD("token-prueba", crearResultado(), client);

  assert.equal(resultado.accion, "pago_conciliado");
  assert.equal(resultado.estado, "pagado");
  assert.equal(obtenerActualizaciones(client).length, 2);
});

// 2. Validación del monto
test("No confirma un pago con monto incorrecto", async () => {
  const client = crearClienteMock(crearPago());

  const resultado = await confirmarPagoEnBD("token-prueba", crearResultado({ amount: 1000 }), client);

  assert.equal(resultado.accion, "requiere_revision");
  assert.equal(obtenerActualizaciones(client).length, 0);
});

// 3. Validación de la orden de compra
test("No confirma un pago con orden de compra diferente", async () => {
  const client = crearClienteMock(crearPago());

  const resultado = await confirmarPagoEnBD("token-prueba", crearResultado({ buy_order: "TAMSA-999" }), client);

  assert.equal(resultado.accion, "requiere_revision");
  assert.equal(obtenerActualizaciones(client).length, 0);
});

// 4. Validación del código de respuesta
test("No confirma un pago con código de respuesta distinto de cero", async () => {
  const client = crearClienteMock(crearPago());

  const resultado = await confirmarPagoEnBD("token-prueba", crearResultado({ response_code: -1 }), client);

  assert.equal(resultado.accion, "requiere_revision");
  assert.equal(obtenerActualizaciones(client).length, 0);
});

// 5. Validación del estado de Webpay
test("No confirma una transacción que sigue inicializada", async () => {
  const client = crearClienteMock(crearPago());

  const resultado = await confirmarPagoEnBD("token-prueba", crearResultado({ status: "INITIALIZED" }), client);

  assert.equal(resultado.accion, "requiere_revision");
  assert.equal(obtenerActualizaciones(client).length, 0);
});

// 6. Idempotencia de un pago aprobado
test("No modifica un pedido que ya fue pagado", async () => {
  const client = crearClienteMock(
    crearPago({
      estado_transaccion: "aprobada",
      estado_pedido: "pagado",
      stock_reservado: false
    })
  );

  const resultado = await confirmarPagoEnBD("token-prueba", crearResultado(), client);

  assert.equal(resultado.accion, "sin_cambios");
  assert.equal(obtenerActualizaciones(client).length, 0);
});

// 7. Conflicto de estado del pedido
test("No confirma un pedido que ya fue rechazado", async () => {
  const client = crearClienteMock(
    crearPago({
      estado_transaccion: "rechazada",
      estado_pedido: "rechazado",
      stock_reservado: false
    })
  );

  const resultado = await confirmarPagoEnBD("token-prueba", crearResultado(), client);

  assert.equal(resultado.accion, "conflicto_requiere_revision");

  assert.equal(obtenerActualizaciones(client).length, 0);
});

// 8. Transacción inexistente
test("Genera un error si la transacción no existe", async () => {
  const client = crearClienteMock(null);

  await assert.rejects(() => confirmarPagoEnBD("token-inexistente", crearResultado(), client), /Transacción no encontrada/);
});

// 9. Rechazo y restitución de inventario
test("Rechaza un pago fallido y solicita restituir el stock", async () => {
  const client = crearClienteMock(crearPago(), [{ variante_id: 2, cantidad: 3 }]);

  const resultado = await rechazarPagoEnBD(
    "token-prueba",
    crearResultado({
      status: "FAILED",
      response_code: -1
    }),
    client
  );

  assert.equal(resultado.accion, "rechazo_confirmado");
  assert.equal(resultado.estado, "rechazado");
  assert.equal(resultado.stock_liberado, true);

  const actualizaciones = obtenerActualizaciones(client);

  assert.equal(actualizaciones.length, 3);

  const actualizacionStock = actualizaciones.find((consulta) => consulta.sql.includes("UPDATE variantes"));

  assert.ok(actualizacionStock);
  assert.deepEqual(actualizacionStock.params, [3, 2]);
});

// 10. Idempotencia de un pago rechazado
test("No restituye nuevamente el stock de un pedido rechazado", async () => {
  const client = crearClienteMock(
    crearPago({
      estado_transaccion: "rechazada",
      estado_pedido: "rechazado",
      stock_reservado: false
    })
  );

  const resultado = await rechazarPagoEnBD(
    "token-prueba",
    crearResultado({
      status: "FAILED",
      response_code: -1
    }),
    client
  );

  assert.equal(resultado.accion, "sin_cambios");
  assert.equal(obtenerActualizaciones(client).length, 0);
});
