const pool = require("../config/database");
const { ejecutarConBloqueoPago } = require("./bloqueo-pago.service");
const { obtenerReservasVencidas, cancelarPedidoSinPago } = require("./inventario.service");
const { consultarTransaccion } = require("./webpay.service");
const { confirmarPagoEnBD, rechazarPagoEnBD } = require("./confirmacion-pago.service");

const conciliarReservasVencidas = async () => {
  const reservas = await obtenerReservasVencidas(pool);
  const resultados = [];

  for (const reserva of reservas) {
    const resultado = {
      pedido_id: reserva.pedido_id,
      estado_local: reserva.estado_transaccion,
      accion: "revision_pendiente"
    };

    try {
      if (reserva.estado_transaccion === "preparando") {
        resultado.accion = "intento_requiere_revision";
        resultados.push(resultado);
        continue;
      }

      if (!reserva.token && reserva.estado_transaccion !== null) {
        resultado.accion = "revision_manual";
        resultados.push(resultado);
        continue;
      }

      // CASO 1: Reserva vencida sin transacción Webpay.
      if (!reserva.token) {
        const cancelacion = await cancelarPedidoSinPago(pool, reserva.pedido_id);

        resultado.accion = cancelacion.accion;
        resultado.stock_liberado = cancelacion.stock_liberado ?? false;

        resultados.push(resultado);
        continue;
      }

      // CASO 2: Existe una transacción Webpay.
      // El bloqueo protege la consulta y la actualización.
      const conciliacion = await ejecutarConBloqueoPago(reserva.token, async (client) => {
        const webpay = await consultarTransaccion(reserva.token);

        switch (webpay.status) {
          case "AUTHORIZED":
            return {
              estado_transbank: webpay.status,
              ...(await confirmarPagoEnBD(reserva.token, webpay, client))
            };

          case "FAILED":
            return {
              estado_transbank: webpay.status,
              ...(await rechazarPagoEnBD(reserva.token, webpay, client))
            };

          case "INITIALIZED":
            return {
              estado_transbank: webpay.status,
              accion: "esperar_o_revisar"
            };

          default:
            return {
              estado_transbank: webpay.status,
              accion: "revision_manual"
            };
        }
      });

      resultado.accion = conciliacion.accion;
      resultado.estado_transbank = conciliacion.estado_transbank;

      if (conciliacion.stock_liberado !== undefined) {
        resultado.stock_liberado = conciliacion.stock_liberado;
      }
    } catch (error) {
      console.error(`Error conciliando pedido ${reserva.pedido_id}:`, error);

      resultado.accion = "error_conciliacion";
      resultado.detalle = error.message;
    }

    resultados.push(resultado);
  }

  return resultados;
};

const conciliarPagoRechazado = async (pedidoId) => {
  // 1. Obtener la transacción del pedido.
  const consulta = await pool.query(
    `
    SELECT
      t.token
    FROM transacciones_pago t
    WHERE t.pedido_id = $1
  `,
    [pedidoId]
  );

  if (!consulta.rows.length) {
    return {
      pedido_id: pedidoId,
      accion: "sin_transaccion"
    };
  }

  const token = consulta.rows[0].token;

  if (!token) {
    return {
      pedido_id: pedidoId,
      accion: "intento_requiere_revision",
      message: "La transacción todavía no tiene token de Webpay"
    };
  }

  // 2. Consultar el estado actual en Transbank.
  return ejecutarConBloqueoPago(token, async (client) => {
    const resultado = await consultarTransaccion(token);

    if (resultado.status !== "FAILED") {
      return {
        pedido_id: pedidoId,
        accion: "requiere_revision",
        estado_transbank: resultado.status
      };
    }

    return rechazarPagoEnBD(token, resultado, client);
  });
};

const conciliarPagoAprobado = async (pedidoId) => {
  const consulta = await pool.query(
    `
    SELECT
      t.token
    FROM transacciones_pago t
    WHERE t.pedido_id = $1
  `,
    [pedidoId]
  );

  if (!consulta.rows.length) {
    return {
      pedido_id: pedidoId,
      accion: "sin_transaccion"
    };
  }

  const token = consulta.rows[0].token;

  if (!token) {
    return {
      pedido_id: pedidoId,
      accion: "intento_requiere_revision",
      message: "La transacción todavía no tiene token de Webpay"
    };
  }

  // Consultar el resultado existente.
  return ejecutarConBloqueoPago(token, async (client) => {
    const resultado = await consultarTransaccion(token);

    if (resultado.status !== "AUTHORIZED") {
      return {
        pedido_id: pedidoId,
        accion: "requiere_revision",
        estado_transbank: resultado.status
      };
    }

    return confirmarPagoEnBD(token, resultado, client);
  });
};

module.exports = {
  conciliarReservasVencidas,
  conciliarPagoRechazado,
  conciliarPagoAprobado
};
