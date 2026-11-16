const {
    conciliarReservasVencidas
  } = require('../services/conciliacion.service');
  
  const consultarConciliacion = async (req, res) => {
    try {
      const resultados = await conciliarReservasVencidas();
  
      return res.json({
        total: resultados.length,
        resultados
      });
  
    } catch (error) {
      console.error('Error de conciliación:', error);
  
      return res.status(500).json({
        message: 'Error al consultar reservas vencidas'
      });
    }
  };
  
  module.exports = {
    consultarConciliacion
  };
  