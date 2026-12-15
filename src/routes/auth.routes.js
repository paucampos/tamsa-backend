const express = require("express");
const { rateLimit } = require("express-rate-limit");

const { registrar, login, obtenerPerfil } = require("../controllers/auth.controller");

const { autenticar } = require("../middlewares/auth.middleware");

const router = express.Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    message: "Demasiados intentos. Intenta más tarde"
  }
});

router.post("/registro", authLimiter, registrar);
router.post("/login", authLimiter, login);
router.get("/perfil", autenticar, obtenerPerfil);

module.exports = router;
