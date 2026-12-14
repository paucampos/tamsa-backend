require("dotenv").config();

const app = require("./app");
const { iniciarConciliacionAutomatica } = require("./jobs/conciliacion.job");

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`Servidor ejecutándose en http://localhost:${PORT}`);

  if (process.env.CONCILIACION_AUTOMATICA === "true") {
    iniciarConciliacionAutomatica();
  } else {
    console.log("[Conciliación] Ejecución automática deshabilitada");
  }
});
