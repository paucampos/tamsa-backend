const express = require("express");

const { crearPedido, obtenerPedido } = require("../controllers/pedidos.controller");

const { autenticar, autorizarRoles } = require("../middlewares/auth.middleware");

const router = express.Router();

router.use(autenticar);
router.use(autorizarRoles("cliente", "admin"));

router.post("/", crearPedido);
router.get("/:id", obtenerPedido);

module.exports = router;
