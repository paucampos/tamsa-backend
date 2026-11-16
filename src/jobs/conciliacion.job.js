const { conciliarReservasVencidas } = require("../services/conciliacion.service");

const INTERVALO_MS = 5 * 60 * 1000;

let ejecutando = false;

/* Cada cinco minutos revisa las reservas vencidas.
 * Si una ejecución anterior sigue activa, omite la siguiente.
 * Los pagos AUTHORIZED y FAILED se procesan con las validaciones que ya desarrollamos.
 * Los estados INITIALIZED y preparando permanecen pendientes de revisión.
 * Los errores se registran en consola. */
const ejecutarConciliacion = async () => {
  if (ejecutando) {
    return {
      ejecutado: false,
      motivo: "conciliacion_en_curso",
      resultados: []
    };
  }

  ejecutando = true;

  try {
    const resultados = await conciliarReservasVencidas();

    return {
      ejecutado: true,
      total: resultados.length,
      resultados
    };
  } finally {
    ejecutando = false;
  }
};

const iniciarConciliacionAutomatica = () => {
  console.log("[Conciliación] Programada cada 5 minutos");

  return setInterval(ejecutarConciliacion, INTERVALO_MS);
};

module.exports = {
  iniciarConciliacionAutomatica,
  ejecutarConciliacion
};
