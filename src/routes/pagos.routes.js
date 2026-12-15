const express = require("express");
const { iniciarPago, retornarPago, consultarEstadoPago } = require("../controllers/pagos.controller");
const { autenticar, autorizarRoles } = require("../middlewares/auth.middleware");

const router = express.Router();

router.post("/iniciar", autenticar, autorizarRoles("cliente", "admin"), iniciarPago);

// Retorno público desde Webpay
router.get("/retorno", retornarPago);
router.post("/retorno", retornarPago);

router.get("/estado/:pedidoId", autenticar, autorizarRoles("cliente", "admin"), consultarEstadoPago);

module.exports = router;
