
const pool = require('../config/database');

const liberarReserva = async (pedidoId) => {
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
        estado = 'cancelado'
      WHERE id = $1
    `, [pedidoId]);

    await client.query('COMMIT');

    return true;

  } catch (error) {
    await client.query('ROLLBACK');
    throw error;

  } finally {
    client.release();
  }
};

module.exports = { liberarReserva };
