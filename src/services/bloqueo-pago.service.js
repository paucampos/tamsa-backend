// Este servicio permite ejecutar una operación protegida por un bloqueo asociado al token.
const pool = require("../config/database");

const ejecutarConBloqueoPago = async (token, operacion) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    await client.query(
      `
      SELECT pg_advisory_xact_lock(
        hashtextextended($1, 0)
      )
    `,
      [token]
    );

    const resultado = await operacion(client);

    await client.query("COMMIT");

    return resultado;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      console.error("Error al revertir transacción:", rollbackError.message);
    }

    throw error;
  } finally {
    client.release();
  }
};

module.exports = {
  ejecutarConBloqueoPago
};
