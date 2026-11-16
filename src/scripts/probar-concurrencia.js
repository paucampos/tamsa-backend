const { conciliarPagoAprobado } = require("../services/conciliacion.service");

const pool = require("../config/database");

const pedidoId = Number(process.argv[2]);

const ejecutar = async () => {
  if (!Number.isSafeInteger(pedidoId) || pedidoId <= 0) {
    throw new Error("Debes indicar un ID de pedido válido");
  }

  const resultados = await Promise.allSettled([conciliarPagoAprobado(pedidoId), conciliarPagoAprobado(pedidoId)]);

  console.log(JSON.stringify(resultados, null, 2));
};

ejecutar()
  .catch(console.error)
  .finally(() => pool.end());
