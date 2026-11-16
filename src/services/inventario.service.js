
const pool = require('../config/database');


const liberarReserva = async (pedidoId, estadoFinal = 'cancelado') => {
  const estadosPermitidos = ['cancelado', 'rechazado'];

  if (!estadosPermitidos.includes(estadoFinal)) {
    throw new Error('Estado final no permitido');
  }

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const pedidoResult = await client.query(`
      SELECT id, estado, stock_reservado
      FROM pedidos
      WHERE id = $1
      FOR UPDATE
    `, [pedidoId]);

    if (!pedidoResult.rows.length) {
      throw new Error('Pedido no encontrado');
    }

    const pedido = pedidoResult.rows[0];

    // Evitar liberar stock más de una vez.
    if (
      pedido.estado !== 'pendiente' ||
      !pedido.stock_reservado
    ) {
      await client.query('COMMIT');
      return false;
    }

    const detalles = await client.query(`
      SELECT variante_id, cantidad
      FROM detalle_pedidos
      WHERE pedido_id = $1
      ORDER BY variante_id
    `, [pedidoId]);

    for (const detalle of detalles.rows) {
      await client.query(`
        UPDATE variantes
        SET stock = stock + $1
        WHERE id = $2
      `, [
        detalle.cantidad,
        detalle.variante_id
      ]);
    }

    await client.query(`
      UPDATE pedidos
      SET
        stock_reservado = FALSE,
        reserva_expira = NULL,
        estado = $2
      WHERE id = $1
    `, [pedidoId, estadoFinal]);

    await client.query('COMMIT');

    return true;

  } catch (error) {
    await client.query('ROLLBACK');
    throw error;

  } finally {
    client.release();
  }
};


const obtenerReservasVencidas = async (pool) => {
  const result = await pool.query(`
    SELECT
      p.id AS pedido_id,
      p.estado AS estado_pedido,
      p.reserva_expira,
      t.token,
      t.estado AS estado_transaccion
    FROM pedidos p
    LEFT JOIN transacciones_pago t
      ON t.pedido_id = p.id
    WHERE p.estado = 'pendiente'
      AND p.stock_reservado = TRUE
      AND p.reserva_expira <= NOW()
    ORDER BY p.reserva_expira ASC
  `);

  return result.rows;
};


const cancelarPedidoSinPago = async (pool, pedidoId) => {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Bloquear el pedido mientras se verifica.
    const pedidoResult = await client.query(`
      SELECT id, estado, stock_reservado, reserva_expira
      FROM pedidos
      WHERE id = $1
      FOR UPDATE
    `, [pedidoId]);

    if (!pedidoResult.rows.length) {
      throw new Error('Pedido no encontrado');
    }

    const pedido = pedidoResult.rows[0];

    if (
      pedido.estado !== 'pendiente' ||
      !pedido.stock_reservado ||
      !pedido.reserva_expira ||
      new Date(pedido.reserva_expira) > new Date()
    ) {
      await client.query('ROLLBACK');

      return {
        pedido_id: pedidoId,
        accion: 'sin_cambios'
      };
    }

    // Verificar que no exista una transacción Webpay.
    const transacciones = await client.query(`
      SELECT id
      FROM transacciones_pago
      WHERE pedido_id = $1
    `, [pedidoId]);

    if (transacciones.rows.length > 0) {
      await client.query('ROLLBACK');

      return {
        pedido_id: pedidoId,
        accion: 'requiere_conciliacion'
      };
    }

    // Obtener las variantes del pedido.
    const detalles = await client.query(`
      SELECT variante_id, cantidad
      FROM detalle_pedidos
      WHERE pedido_id = $1
      ORDER BY variante_id
    `, [pedidoId]);

    // Devolver las unidades reservadas.
    for (const detalle of detalles.rows) {
      await client.query(`
        UPDATE variantes
        SET stock = stock + $1
        WHERE id = $2
      `, [
        detalle.cantidad,
        detalle.variante_id
      ]);
    }

    // Cancelar el pedido y cerrar su reserva.
    await client.query(`
      UPDATE pedidos
      SET
        estado = 'cancelado',
        stock_reservado = FALSE,
        reserva_expira = NULL
      WHERE id = $1
    `, [pedidoId]);

    await client.query('COMMIT');

    return {
      pedido_id: pedidoId,
      accion: 'cancelado',
      stock_liberado: true
    };

  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

module.exports = { liberarReserva, obtenerReservasVencidas, cancelarPedidoSinPago };
