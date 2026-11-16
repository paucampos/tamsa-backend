const pool = require("../config/database");
const { crearTransaccion, confirmarTransaccion, consultarTransaccion } = require("../services/webpay.service");

const iniciarPago = async (req, res) => {
  const pedidoId = Number(req.body.pedido_id);

  if (!Number.isSafeInteger(pedidoId) || pedidoId <= 0) {
    return res.status(400).json({
      message: "ID de pedido no válido"
    });
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    // Bloquear el pedido para evitar inicios simultáneos
    const pedidoResult = await client.query(
      `
      SELECT *
      FROM pedidos
      WHERE id = $1
      FOR UPDATE
    `,
      [pedidoId]
    );

    if (!pedidoResult.rows.length) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        message: "Pedido no encontrado"
      });
    }

    const pedido = pedidoResult.rows[0];

    if (pedido.estado !== "pendiente" || !pedido.stock_reservado) {
      await client.query("ROLLBACK");
      return res.status(409).json({
        message: "El pedido no está disponible para pagar"
      });
    }

    if (!pedido.reserva_expira || new Date(pedido.reserva_expira) <= new Date()) {
      await client.query("ROLLBACK");
      return res.status(409).json({
        message: "La reserva del pedido ha expirado"
      });
    }

    // No crear dos transacciones para el mismo pedido
    const existente = await client.query(
      `
      SELECT id
      FROM transacciones_pago
      WHERE pedido_id = $1
      LIMIT 1
    `,
      [pedidoId]
    );

    if (existente.rows.length) {
      await client.query("ROLLBACK");
      return res.status(409).json({
        message: "El pedido ya tiene una transacción iniciada"
      });
    }

    const buyOrder = `TAMSA-${pedido.id}`;
    const sessionId = `SESSION-${pedido.id}`;

    const returnUrl = `${process.env.BACKEND_URL}/api/pagos/retorno`;

    // Transacción de integración con Transbank
    const respuesta = await crearTransaccion(buyOrder, sessionId, pedido.total, returnUrl);

    await client.query(
      `
      INSERT INTO transacciones_pago (
        pedido_id,
        token,
        buy_order,
        estado,
        monto
      )
      VALUES ($1, $2, $3, 'iniciada', $4)
    `,
      [pedido.id, respuesta.token, buyOrder, pedido.total]
    );

    await client.query("COMMIT");

    return res.status(201).json({
      message: "Transacción creada correctamente",
      pedido_id: pedido.id,
      monto: pedido.total,
      url: respuesta.url,
      token: respuesta.token
    });
  } catch (error) {
    await client.query("ROLLBACK");

    console.error("Error al iniciar Webpay:", error.message);

    return res.status(500).json({
      message: "No fue posible iniciar el pago"
    });
  } finally {
    client.release();
  }
};

const retornarPago = async (req, res) => {
  const params = {
    ...req.query,
    ...req.body
  };

  console.log('Método de retorno:', req.method);
  console.log('Parámetros de Webpay:', params);

  // Cancelación informada por Webpay
  if (params.TBK_TOKEN && !params.token_ws) {
    return cancelarPago(req, res);
  }

  // Retorno normal de Webpay
  const token = params.token_ws;

  // Retorno normal de Webpay
  // const token = req.body?.token_ws || req.query.token_ws;

  // Webpay también puede retornar TBK_TOKEN
  // cuando el cliente cancela o abandona el pago.
  if (!token) {
    const tokenCancelacion = req.body?.TBK_TOKEN || req.query.TBK_TOKEN;

    console.log("Retorno sin token_ws:", {
      cancelado: Boolean(tokenCancelacion)
    });

    return res.status(400).json({
      message: "Pago cancelado o interrumpido",
      detalle: "La transacción requiere conciliación"
    });
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const transaccionResult = await client.query(
      `
        SELECT
          t.*,
          p.estado AS pedido_estado,
          p.total,
          p.stock_reservado
        FROM transacciones_pago t
        JOIN pedidos p ON p.id = t.pedido_id
        WHERE t.token = $1
        FOR UPDATE OF t, p
      `,
      [token]
    );

    if (!transaccionResult.rows.length) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        message: "Transacción no encontrada"
      });
    }

    const transaccion = transaccionResult.rows[0];

    // Evitar confirmar dos veces el mismo pago.
    if (transaccion.estado !== "iniciada") {
      await client.query("COMMIT");

      return res.json({
        pedido_id: transaccion.pedido_id,
        estado: transaccion.estado,
        message: "Transacción procesada anteriormente"
      });
    }

    // Confirmación directamente con Transbank
    const resultado = await confirmarTransaccion(token);

    const aprobado =
      resultado.status === "AUTHORIZED" &&
      resultado.response_code === 0 &&
      Number(resultado.amount) === Number(transaccion.monto) &&
      resultado.buy_order === transaccion.buy_order;

    if (aprobado) {
      await client.query(
        `
          UPDATE transacciones_pago
          SET
            estado = 'aprobada',
            codigo_autorizacion = $1
          WHERE id = $2
        `,
        [resultado.authorization_code || null, transaccion.id]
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
        [transaccion.pedido_id]
      );
    } else if (resultado.status === "FAILED" || resultado.status === "REJECTED") {
      // Rechazo explícito informado por Transbank.
      await client.query(
        `
        UPDATE transacciones_pago
        SET estado = 'rechazada'
        WHERE id = $1
      `,
        [transaccion.id]
      );

      // Liberar solamente si existe una reserva activa.
      if (transaccion.pedido_estado === "pendiente" && transaccion.stock_reservado) {
        const detalles = await client.query(
          `
            SELECT variante_id, cantidad
            FROM detalle_pedidos
            WHERE pedido_id = $1
            ORDER BY variante_id
          `,
          [transaccion.pedido_id]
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
            UPDATE pedidos
            SET
              estado = 'rechazado',
              stock_reservado = FALSE,
              reserva_expira = NULL
            WHERE id = $1
          `,
          [transaccion.pedido_id]
        );
      }
    } else {
      // Estado desconocido o datos inconsistentes.
      // No confirmar ni liberar stock automáticamente.
      await client.query("COMMIT");

      return res.status(409).json({
        pedido_id: transaccion.pedido_id,
        estado: "requiere_revision",
        message: "Resultado de Webpay pendiente de conciliación"
      });
    }

    await client.query("COMMIT");

    return res.json({
      pedido_id: transaccion.pedido_id,
      estado: aprobado ? 'pagado' : 'rechazado',
      monto: transaccion.monto,
      message: aprobado ? "Pago confirmado correctamente" : "El pago no fue aprobado o requiere revisión"
    });
  } catch (error) {
    await client.query("ROLLBACK");

    console.error("Error al confirmar Webpay:", error.message);

    return res.status(502).json({
      message: "No fue posible verificar el pago",
      detalle: "El estado debe consultarse antes de reintentar"
    });
  } finally {
    client.release();
  }
};

const cancelarPago = async (req, res) => {
  const params = {
    ...req.query,
    ...req.body
  };

  const tbkToken = params.TBK_TOKEN;
  const buyOrder = params.TBK_ORDEN_COMPRA;
  const sessionId = params.TBK_ID_SESION;

  if (!tbkToken || !buyOrder || !sessionId) {
    console.log('Cancelación incompleta:', {
      tbkToken,
      buyOrder,
      sessionId
    });
  
    return res.status(400).json({
      message: 'Retorno de cancelación incompleto'
    });
  }

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const result = await client.query(`
      SELECT
        t.id AS transaccion_id,
        t.estado AS estado_transaccion,
        t.pedido_id,
        p.estado AS estado_pedido
      FROM transacciones_pago t
      JOIN pedidos p ON p.id = t.pedido_id
      WHERE t.token = $1
        AND t.buy_order = $2
      FOR UPDATE OF t, p
    `, [tbkToken, buyOrder]);

    if (!result.rows.length) {
      await client.query('ROLLBACK');

      return res.status(404).json({
        message: 'No se encontró la transacción'
      });
    }

    const transaccion = result.rows[0];

    // Validar también la sesión utilizada al crear
    // la transacción. En nuestra demo se genera
    // como SESSION-<pedido_id>.
    const expectedSession =
      `SESSION-${transaccion.pedido_id}`;

    if (sessionId !== expectedSession) {
      await client.query('ROLLBACK');

      return res.status(400).json({
        message: 'La sesión no corresponde al pedido'
      });
    }

    if (transaccion.estado_pedido === 'pagado') {
      await client.query('COMMIT');

      return res.status(409).json({
        message: 'El pedido ya fue pagado'
      });
    }

    if (transaccion.estado_transaccion === 'iniciada') {
      await client.query(`
        UPDATE transacciones_pago
        SET estado = 'cancelacion_pendiente'
        WHERE id = $1
      `, [transaccion.transaccion_id]);
    }

    await client.query('COMMIT');

    return res.json({
      pedido_id: transaccion.pedido_id,
      estado: 'cancelacion_pendiente',
      message:
        'Retorno de cancelación recibido. ' +
        'Se requiere verificar el resultado antes ' +
        'de liberar el inventario.'
    });

  } catch (error) {
    await client.query('ROLLBACK');

    console.error('Error en cancelación:', error);

    return res.status(500).json({
      message: 'Error al procesar la cancelación'
    });

  } finally {
    client.release();
  }
};


const consultarEstadoPago = async (req, res) => {
  const pedidoId = Number(req.params.pedidoId);

  if (!Number.isSafeInteger(pedidoId) || pedidoId <= 0) {
    return res.status(400).json({
      message: 'ID de pedido inválido'
    });
  }

  try {
    const result = await pool.query(`
      SELECT
        t.token,
        t.buy_order,
        t.monto,
        t.estado AS estado_transaccion,
        p.estado AS estado_pedido,
        p.stock_reservado
      FROM transacciones_pago t
      JOIN pedidos p ON p.id = t.pedido_id
      WHERE t.pedido_id = $1
    `, [pedidoId]);

    if (!result.rows.length) {
      return res.status(404).json({
        message: 'Transacción no encontrada'
      });
    }

    const pago = result.rows[0];

    const resultado = await consultarTransaccion(pago.token);

    return res.json({
      pedido_id: pedidoId,
      estado_local: {
        pedido: pago.estado_pedido,
        transaccion: pago.estado_transaccion,
        stock_reservado: pago.stock_reservado
      },
      estado_transbank: {
        status: resultado.status,
        response_code: resultado.response_code,
        amount: resultado.amount,
        buy_order: resultado.buy_order,
        authorization_code: resultado.authorization_code
      },
      coincide_orden:
        resultado.buy_order === pago.buy_order,
      coincide_monto:
        Number(resultado.amount) === Number(pago.monto)
    });

  } catch (error) {
    console.error('Error consultando Webpay:', error);

    return res.status(502).json({
      message: 'No fue posible consultar el estado en Transbank'
    });
  }
};

module.exports = { iniciarPago, retornarPago, cancelarPago, consultarEstadoPago };
