const pool = require("../config/database");
const { crearTransaccion, confirmarTransaccion } = require("../services/webpay.service");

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
  const token = req.body?.token_ws || req.query.token_ws;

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

module.exports = { iniciarPago, retornarPago };
