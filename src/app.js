require("dotenv").config();

const helmet = require("helmet");
const express = require("express");
const cors = require("cors");
const path = require("path");

const pool = require("./config/database");
const productosRoutes = require("./routes/productos.routes");
const pedidosRoutes = require("./routes/pedidos.routes");
const pagosRoutes = require("./routes/pagos.routes");
const conciliacionRoutes = require("./routes/conciliacion.routes");
const authRoutes = require("./routes/auth.routes");

const app = express();
app.disable("x-powered-by");
app.use(helmet());

if (
  !process.env.JWT_SECRET ||
  Buffer.byteLength(process.env.JWT_SECRET, "utf8") < 32
) {
  throw new Error("JWT_SECRET no configurado correctamente");
}

app.use(
  cors({
    origin: process.env.FRONTEND_URL || "http://localhost:4200"
  })
);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use("/api/auth", authRoutes);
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

app.use("/api/productos", productosRoutes);
app.use("/api/pedidos", pedidosRoutes);
app.use("/api/pagos", pagosRoutes);
app.use("/api/conciliacion", conciliacionRoutes);

app.get("/webpay-test", (req, res) => {
  res.sendFile(path.join(__dirname, "../webpay-test.html"));
});

module.exports = app;
