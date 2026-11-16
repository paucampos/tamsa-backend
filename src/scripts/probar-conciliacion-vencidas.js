require('dotenv').config();

const pool = require('../config/database');

const {
  conciliarReservasVencidas
} = require('../services/conciliacion.service');

async function main() {
  try {
    const resultados = await conciliarReservasVencidas();

    console.log(
      JSON.stringify(resultados, null, 2)
    );
  } catch (error) {
    console.error('Error:', error);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main();
