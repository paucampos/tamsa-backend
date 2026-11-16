const pool = require('../config/database');
const { liberarReserva } = require('./inventario.service');

const {
  obtenerReservasVencidas
} = require('./inventario.service');

const {
  consultarTransaccion
} = require('./webpay.service');

const conciliarReservasVencidas = async () => {
  const reservas = await obtenerReservasVencidas(pool);
  const resultados = [];

  for (const reserva of reservas) {
    const resultado = {
      pedido_id: reserva.pedido_id,
      estado_local: reserva.estado_transaccion,
      accion: 'revision_pendiente'
    };

    // Pedido sin transacción Webpay
    if (!reserva.token) {
      resultado.accion = 'sin_transaccion';
      resultados.push(resultado);
      continue;
    }

    try {
      const webpay = await consultarTransaccion(
        reserva.token
      );

      resultado.estado_transbank = webpay.status;

      switch (webpay.status) {
        case 'AUTHORIZED':
          resultado.accion = 'conciliar_aprobacion';
          break;

        case 'FAILED':
        case 'REJECTED':
          resultado.accion = 'conciliar_rechazo';
          break;

        case 'INITIALIZED':
          resultado.accion = 'esperar_o_revisar';
          break;

        default:
          resultado.accion = 'revision_manual';
      }

    } catch (error) {
      console.error(
        `Error conciliando pedido ${reserva.pedido_id}:`,
        error
      );

      resultado.accion = 'error_consulta';
    }

    resultados.push(resultado);
  }

  return resultados;
};


const conciliarPagoRechazado = async (pedidoId) => {
  // 1. Buscar la transacción registrada.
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
    throw new Error('Transacción no encontrada');
  }

  const pago = result.rows[0];

  // 2. Consultar nuevamente Transbank.
  const webpay = await consultarTransaccion(pago.token);

  if (
    webpay.status !== 'FAILED' ||
    webpay.buy_order !== pago.buy_order ||
    Number(webpay.amount) !== Number(pago.monto)
  ) {
    return {
      pedido_id: pedidoId,
      accion: 'requiere_revision',
      estado_transbank: webpay.status
    };
  }

  // 3. Comprobar si ya fue procesado.
  if (
    pago.estado_pedido !== 'pendiente' ||
    !pago.stock_reservado
  ) {
    return {
      pedido_id: pedidoId,
      accion: 'sin_cambios',
      stock_liberado: false
    };
  }

  // 4. Liberar el stock reservado.
  // Importante: esta función debe utilizar
  // una transacción SQL y bloqueo del pedido.
  // Para un rechazo confirmado:
  // 4. Liberar el inventario del pedido rechazado.
  const liberado = await liberarReserva(
    pedidoId,
    'rechazado'
  );

  return {
    pedido_id: pedidoId,
    accion: liberado ? 'rechazo_conciliado' : 'sin_cambios',
    stock_liberado: liberado
  };
};

module.exports = {
  conciliarReservasVencidas,
  conciliarPagoRechazado
};
