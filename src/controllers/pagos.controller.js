const pool = require("../config/database");
const { crearTransaccion, confirmarTransaccion, consultarTransaccion } = require("../services/webpay.service");
const { confirmarPagoEnBD, rechazarPagoEnBD } = require("../services/confirmacion-pago.service");

/* primero guarda el intento en PostgreSQL y
 * después solicita la transacción a Webpay */
const iniciarPago = async (req, res) => {
  const pedidoId = Number(req.body?.pedido_id);

  if (!Number.isSafeInteger(pedidoId) || pedidoId <= 0) {
    return res.status(400).json({
      message: "ID de pedido no válido"
    });
  }

  const usuarioId = req.usuario.id;
  const esAdmin = req.usuario.rol === "admin";

  const client = await pool.connect();
  let intentoId = null;
  let respuestaWebpay = null;

  try {
    // PASO 1: Registrar el intento antes de llamar a Webpay.
    await client.query("BEGIN");

    // Bloquear el pedido para evitar inicios simultáneos
    const pedidoResult = await client.query(
      `
      SELECT *
      FROM pedidos
      WHERE id = $1
        AND (usuario_id = $2 OR $3::boolean)
      FOR UPDATE
      `,
      [pedidoId, usuarioId, esAdmin]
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
        message: "El pedido ya tiene un intento de pago registrado"
      });
    }

    const buyOrder = `TAMSA-${pedido.id}`;
    const sessionId = `SESSION-${pedido.id}`;

    const intento = await client.query(
      `
      INSERT INTO transacciones_pago (
        pedido_id,
        buy_order,
        estado,
        monto
      )
      VALUES ($1, $2, 'preparando', $3)
      RETURNING id
    `,
      [pedido.id, buyOrder, pedido.total]
    );

    intentoId = intento.rows[0].id;

    await client.query("COMMIT");

    // PASO 2: Crear la transacción externa.
    const returnUrl = `${process.env.BACKEND_URL}/api/pagos/retorno`;

    respuestaWebpay = await crearTransaccion(buyOrder, sessionId, pedido.total, returnUrl);

    // PASO 3: Guardar el token recibido.
    const actualizacion = await pool.query(
      `
      UPDATE transacciones_pago
      SET
        token = $1,
        estado = 'iniciada'
      WHERE id = $2
        AND estado = 'preparando'
      RETURNING id
    `,
      [respuestaWebpay.token, intentoId]
    );

    if (!actualizacion.rows.length) {
      throw new Error("No fue posible actualizar el intento de pago");
    }

    return res.status(201).json({
      message: "Transacción creada correctamente",
      pedido_id: pedidoId,
      monto: pedido.total,
      url: respuestaWebpay.url,
      token: respuestaWebpay.token
    });
  } catch (error) {
    // Si Transbank pudo haber creado la transacción,
    // no se debe marcar el intento como fallido
    // ni permitir reintentos automáticos.
    if (intentoId) {
      console.error(`Intento ${intentoId} requiere revisión:`, error.message);

      return res.status(502).json({
        message: "No fue posible completar el inicio del pago",
        detalle: "El intento quedó registrado para revisión",
        intento_id: intentoId
      });
    }

    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      console.error("Error al revertir transacción:", rollbackError.message);
    }

    console.error("Error al iniciar pago:", error.message);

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

  // Cancelación informada por Webpay
  if (params.TBK_TOKEN && !params.token_ws) {
    return cancelarPago(req, res);
  }

  const token = params.token_ws;

  if (!token) {
    return res.status(400).json({
      message: "Retorno de Webpay sin token válido"
    });
  }

  const client = await pool.connect();

  try {
    // Bloqueo exclusivo para procesar este token.
    await client.query("BEGIN");

    await client.query(
      `SELECT pg_advisory_xact_lock(
        hashtextextended($1, 0)
      )`,
      [token]
    );

    const consulta = await client.query(
      `
      SELECT
        t.estado AS estado_transaccion,
        t.pedido_id,
        p.estado AS estado_pedido
      FROM transacciones_pago t
      JOIN pedidos p ON p.id = t.pedido_id
      WHERE t.token = $1
    `,
      [token]
    );

    if (!consulta.rows.length) {
      await client.query("ROLLBACK");

      return res.status(404).json({
        message: "Transacción no encontrada"
      });
    }

    const pago = consulta.rows[0];

    // Evitar repetir commit() cuando el pago ya
    // fue procesado correctamente.
    if (pago.estado_transaccion === "aprobada" && pago.estado_pedido === "pagado") {
      await client.query("COMMIT");

      return res.redirect(303, `${process.env.FRONTEND_URL}/confirmacion?pedido_id=${pago.pedido_id}`);
    }

    if (pago.estado_transaccion === "rechazada" && pago.estado_pedido === "rechazado") {
      await client.query("COMMIT");

      return res.redirect(303, `${process.env.FRONTEND_URL}/confirmacion?pedido_id=${pago.pedido_id}`);
    }

    // Consultar Transbank antes de intentar commit().
    let resultado = await consultarTransaccion(token);

    if (resultado.status === "INITIALIZED") {
      resultado = await confirmarTransaccion(token);
    }

    let conciliacion;

    if (resultado.status === "AUTHORIZED") {
      conciliacion = await confirmarPagoEnBD(token, resultado, client);
    } else if (resultado.status === "FAILED") {
      conciliacion = await rechazarPagoEnBD(token, resultado, client);
    } else {
      await client.query("COMMIT");

      return res.status(409).json({
        pedido_id: pago.pedido_id,
        estado: "requiere_revision",
        estado_transbank: resultado.status
      });
    }

    await client.query("COMMIT");

    if (conciliacion.accion === "requiere_revision" || conciliacion.accion === "conflicto_requiere_revision") {
      return res.status(409).json(conciliacion);
    }

    return res.redirect(303, `${process.env.FRONTEND_URL}/confirmacion?pedido_id=${pago.pedido_id}`);
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      console.error("Error al revertir transacción:", rollbackError.message);
    }

    console.error("Error al procesar retorno Webpay:", error);

    return res.status(502).json({
      message: "No fue posible verificar el pago",
      detalle: "Consultar estado antes de reintentar"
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
    console.log("Cancelación incompleta:", {
      tbkToken,
      buyOrder,
      sessionId
    });

    return res.status(400).json({
      message: "Retorno de cancelación incompleto"
    });
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    // Utilizar el mismo bloqueo que retornarPago()
    await client.query(
      `SELECT pg_advisory_xact_lock(
        hashtextextended($1, 0)
      )`,
      [tbkToken]
    );

    const result = await client.query(
      `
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
    `,
      [tbkToken, buyOrder]
    );

    if (!result.rows.length) {
      await client.query("ROLLBACK");

      return res.status(404).json({
        message: "No se encontró la transacción"
      });
    }

    const transaccion = result.rows[0];

    // Validar también la sesión utilizada al crear
    // la transacción. En nuestra demo se genera
    // como SESSION-<pedido_id>.
    const expectedSession = `SESSION-${transaccion.pedido_id}`;

    if (sessionId !== expectedSession) {
      await client.query("ROLLBACK");

      return res.status(400).json({
        message: "La sesión no corresponde al pedido"
      });
    }

    if (transaccion.estado_pedido === "pagado") {
      await client.query("COMMIT");

      return res.status(409).json({
        message: "El pedido ya fue pagado"
      });
    }

    if (transaccion.estado_transaccion === "iniciada") {
      await client.query(
        `
        UPDATE transacciones_pago
        SET estado = 'cancelacion_pendiente'
        WHERE id = $1
      `,
        [transaccion.transaccion_id]
      );
    }

    await client.query("COMMIT");

    return res.json({
      pedido_id: transaccion.pedido_id,
      estado: "cancelacion_pendiente",
      message: "Retorno de cancelación recibido. " + "Se requiere verificar el resultado antes " + "de liberar el inventario."
    });
  } catch (error) {
    await client.query("ROLLBACK");

    console.error("Error en cancelación:", error);

    return res.status(500).json({
      message: "Error al procesar la cancelación"
    });
  } finally {
    client.release();
  }
};

const consultarEstadoPago = async (req, res) => {
  const pedidoId = Number(req.params.pedidoId);

  if (!Number.isSafeInteger(pedidoId) || pedidoId <= 0) {
    return res.status(400).json({
      message: "ID de pedido inválido"
    });
  }

  const usuarioId = req.usuario.id;
  const esAdmin = req.usuario.rol === "admin";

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
        AND (p.usuario_id = $2 OR $3::boolean)
      `, [pedidoId, usuarioId, esAdmin]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        message: "Transacción no encontrada"
      });
    }

    const pago = result.rows[0];

    // Evita consultar Transbank con un token inexistente
    if (!pago.token) {
      return res.json({
        pedido_id: pedidoId,
        estado_local: {
          pedido: pago.estado_pedido,
          transaccion: pago.estado_transaccion,
          stock_reservado: pago.stock_reservado
        },
        estado_transbank: null,
        message: "El intento de pago aún no tiene token de Transbank"
      });
    }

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
      coincide_orden: resultado.buy_order === pago.buy_order,
      coincide_monto: Number(resultado.amount) === Number(pago.monto)
    });
  } catch (error) {
    console.error("Error consultando Webpay:", error);

    return res.status(502).json({
      message: "No fue posible consultar el estado en Transbank"
    });
  }
};

module.exports = { iniciarPago, retornarPago, cancelarPago, consultarEstadoPago };
