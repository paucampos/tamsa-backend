const pool = require("../config/database");

/* Administrador de transacciones: centraliza la apertura,
 * confirmación y reversión de transacciones. */
const ejecutarEnTransaccion = async (operacion) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const resultado = await operacion(client);

    await client.query("COMMIT");

    return resultado;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      console.error("Error al revertir transacción:", rollbackError.message);
    }

    throw error;
  } finally {
    client.release();
  }
};

const confirmarPagoConCliente = async (client, token, resultado) => {
  const consulta = await client.query(
    `
    SELECT
      t.id AS transaccion_id,
      t.pedido_id,
      t.estado AS estado_transaccion,
      t.buy_order,
      t.monto,
      p.estado AS estado_pedido,
      p.stock_reservado,
      p.total
    FROM transacciones_pago t
    JOIN pedidos p ON p.id = t.pedido_id
    WHERE t.token = $1
    FOR UPDATE OF t, p
  `,
    [token]
  );

  if (!consulta.rows.length) {
    throw new Error("Transacción no encontrada");
  }

  const pago = consulta.rows[0];

  // Validar los datos financieros y la orden.
  const aprobado =
    resultado.status === "AUTHORIZED" &&
    Number(resultado.response_code) === 0 &&
    resultado.response_code != null &&
    Number(resultado.amount) === Number(pago.monto) &&
    Number(resultado.amount) === Number(pago.total) &&
    resultado.buy_order === pago.buy_order;

  if (!aprobado) {
    return {
      pedido_id: pago.pedido_id,
      accion: "requiere_revision",
      message: "La autorización no cumple las validaciones"
    };
  }

  // La transacción ya fue registrada correctamente.
  if (pago.estado_transaccion === "aprobada" && pago.estado_pedido === "pagado") {
    return {
      pedido_id: pago.pedido_id,
      accion: "sin_cambios"
    };
  }

  // No sobrescribir pedidos cerrados ni transacciones
  // que fueron clasificadas con un estado incompatible.
  const estadosConciliables = ["iniciada", "cancelacion_pendiente", "error"];

  if (pago.estado_pedido !== "pendiente" || !pago.stock_reservado || !estadosConciliables.includes(pago.estado_transaccion)) {
    return {
      pedido_id: pago.pedido_id,
      accion: "conflicto_requiere_revision"
    };
  }

  await client.query(
    `
    UPDATE transacciones_pago
    SET
      estado = 'aprobada',
      codigo_autorizacion = $1
    WHERE id = $2
  `,
    [resultado.authorization_code || null, pago.transaccion_id]
  );

  await client.query(
    `
    UPDATE pedidos
    SET
      estado = 'pagado',
      stock_reservado = FALSE,
      reserva_expira = NULL
    WHERE id = $1
  `,
    [pago.pedido_id]
  );

  return {
    pedido_id: pago.pedido_id,
    accion: "pago_conciliado",
    estado: "pagado"
  };
};

const confirmarPagoEnBD = async (token, resultado, client = null) => {
  if (client) {
    return confirmarPagoConCliente(client, token, resultado);
  }

  return ejecutarEnTransaccion((dbClient) => confirmarPagoConCliente(dbClient, token, resultado));
};

const rechazarPagoConCliente = async (client, token, resultado) => {
  const consulta = await client.query(
    `
      SELECT
        t.id AS transaccion_id,
        t.pedido_id,
        t.estado AS estado_transaccion,
        t.buy_order,
        t.monto,
        p.estado AS estado_pedido,
        p.stock_reservado,
        p.total
      FROM transacciones_pago t
      JOIN pedidos p ON p.id = t.pedido_id
      WHERE t.token = $1
      FOR UPDATE OF t, p
    `,
    [token]
  );

  if (!consulta.rows.length) {
    throw new Error("Transacción no encontrada");
  }

  const pago = consulta.rows[0];

  // Solo aceptar rechazos confirmados y datos coincidentes.
  const rechazoValido =
    resultado.status === "FAILED" &&
    resultado.buy_order === pago.buy_order &&
    Number(resultado.amount) === Number(pago.monto) &&
    Number(resultado.amount) === Number(pago.total);

  if (!rechazoValido) {
    return {
      pedido_id: pago.pedido_id,
      accion: "requiere_revision"
    };
  }

  if (pago.estado_transaccion === "rechazada" && pago.estado_pedido === "rechazado" && !pago.stock_reservado) {
    return {
      pedido_id: pago.pedido_id,
      accion: "sin_cambios"
    };
  }

  if (
    pago.estado_pedido !== "pendiente" ||
    !pago.stock_reservado ||
    !["iniciada", "cancelacion_pendiente", "rechazada"].includes(pago.estado_transaccion)
  ) {
    return {
      pedido_id: pago.pedido_id,
      accion: "conflicto_requiere_revision"
    };
  }

  const detalles = await client.query(
    `
      SELECT variante_id, cantidad
      FROM detalle_pedidos
      WHERE pedido_id = $1
      ORDER BY variante_id
    `,
    [pago.pedido_id]
  );

  for (const detalle of detalles.rows) {
    await client.query(
      `
        UPDATE variantes
        SET stock = stock + $1
        WHERE id = $2
      `,
      [detalle.cantidad, detalle.variante_id]
    );
  }

  await client.query(
    `
      UPDATE transacciones_pago
      SET estado = 'rechazada'
      WHERE id = $1
    `,
    [pago.transaccion_id]
  );

  await client.query(
    `
      UPDATE pedidos
      SET
        estado = 'rechazado',
        stock_reservado = FALSE,
        reserva_expira = NULL
      WHERE id = $1
    `,
    [pago.pedido_id]
  );

  return {
    pedido_id: pago.pedido_id,
    accion: "rechazo_confirmado",
    estado: "rechazado",
    stock_liberado: true
  };
};

const rechazarPagoEnBD = async (token, resultado, client = null) => {
  if (client) {
    return rechazarPagoConCliente(client, token, resultado);
  }

  return ejecutarEnTransaccion((dbClient) => rechazarPagoConCliente(dbClient, token, resultado));
};

module.exports = {
  confirmarPagoEnBD,
  rechazarPagoEnBD
};
