const express = require("express");
const { iniciarPago, retornarPago, consultarEstadoPago } = require("../controllers/pagos.controller");

const router = express.Router();

router.post("/iniciar", iniciarPago);
// Webpay puede retornar mediante GET o POST
router.get("/retorno", retornarPago);
router.post("/retorno", retornarPago);

router.get('/estado/:pedidoId', consultarEstadoPago);

module.exports = router;
