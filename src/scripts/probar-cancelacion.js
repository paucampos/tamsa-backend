require('dotenv').config();

const pool = require('../config/database');

const {
  cancelarPedidoSinPago
} = require('../services/inventario.service');

async function main() {
  try {
    const resultado = await cancelarPedidoSinPago(pool, 2);

    console.log('Resultado de cancelación:', resultado);
  } catch (error) {
    console.error('Error:', error);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main();
