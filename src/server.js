require("dotenv").config();

const express = require("express");
const cors = require("cors");
const pool = require("./config/database");
const productosRoutes = require('./routes/productos.routes');
const pedidosRoutes = require('./routes/pedidos.routes');
const pagosRoutes = require('./routes/pagos.routes');
const conciliacionRoutes = require('./routes/conciliacion.routes');
const { iniciarConciliacionAutomatica } = require("./jobs/conciliacion.job");
const path = require('path');

const app = express();

app.use(
  cors({
    origin: "http://localhost:4200"
  })
);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.get("/api/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");

    res.json({
      status: "OK",
      message: "Backend TamSa Boutique funcionando",
      database: "connected"
    });
  } catch (error) {
    console.error("Error de conexión:", error.message);

    res.status(503).json({
      status: "ERROR",
      message: "Base de datos no disponible"
    });
  }
});

app.use('/api/productos', productosRoutes);
app.use('/api/pedidos', pedidosRoutes);
app.use('/api/pagos', pagosRoutes);
app.use('/api/conciliacion', conciliacionRoutes);

app.get('/webpay-test', (req, res) => {
  res.sendFile(
    path.join(__dirname, '../webpay-test.html')
  );
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`Servidor ejecutándose en http://localhost:${PORT}`);

  if (process.env.CONCILIACION_AUTOMATICA === "true") {
    iniciarConciliacionAutomatica();
  } else {
    console.log("[Conciliación] Ejecución automática deshabilitada");
  }
});