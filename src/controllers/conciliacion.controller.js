const { ejecutarConciliacion } = require("../jobs/conciliacion.job");

const ejecutarConciliacionManual = async (req, res) => {
  try {
    const resultado = await ejecutarConciliacion();

    if (!resultado.ejecutado) {
      return res.status(409).json({
        message: "Ya existe una conciliación en ejecución"
      });
    }

    return res.json({
      total: resultado.total,
      resultados: resultado.resultados
    });
  } catch (error) {
    console.error("Error de conciliación:", error);

    return res.status(500).json({
      message: "Error al ejecutar la conciliación"
    });
  }
};

module.exports = {
  ejecutarConciliacionManual
};