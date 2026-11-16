const express = require("express");
const router = express.Router();

const { ejecutarConciliacionManual } = require("../controllers/conciliacion.controller");

const validarClaveAdmin = (req, res, next) => {
  const clave = req.header("x-admin-key");

  if (!process.env.ADMIN_API_KEY || clave !== process.env.ADMIN_API_KEY) {
    return res.status(403).json({
      message: "No autorizado para ejecutar conciliación"
    });
  }

  next();
};

router.post("/", validarClaveAdmin, ejecutarConciliacionManual);

module.exports = router;