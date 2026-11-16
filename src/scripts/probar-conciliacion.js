require('dotenv').config();

const pool = require('../config/database');

const {
  conciliarPagoRechazado
} = require('../services/conciliacion.service');

async function main() {
  try {
    const resultado = await conciliarPagoRechazado(6);

    console.log('Resultado:', resultado);
  } catch (error) {
    console.error('Error:', error);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main();
