const express = require("express");

const { ejecutarConciliacionManual } = require("../controllers/conciliacion.controller");

const { autenticar, autorizarRoles } = require("../middlewares/auth.middleware");

const router = express.Router();

router.post("/", autenticar, autorizarRoles("admin"), ejecutarConciliacionManual);

module.exports = router;
