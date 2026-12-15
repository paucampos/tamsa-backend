const { registrarUsuario, autenticarUsuario } = require("../services/auth.service");

function emailValido(email) {
  return typeof email === "string" && email.length <= 150 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

async function registrar(req, res) {
  const { nombre, email, password } = req.body || {};

  if (typeof nombre !== "string" || !nombre.trim() || nombre.trim().length > 100) {
    return res.status(400).json({
      message: "Nombre inválido"
    });
  }

  if (!emailValido(email)) {
    return res.status(400).json({
      message: "Email inválido"
    });
  }

  if (typeof password !== "string" || password.length < 8 || Buffer.byteLength(password, "utf8") > 72) {
    return res.status(400).json({
      message: "Contraseña inválida"
    });
  }

  try {
    const usuario = await registrarUsuario(nombre.trim(), email.trim().toLowerCase(), password);

    return res.status(201).json({
      message: "Usuario registrado correctamente",
      usuario
    });
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({
        message: "El email ya está registrado"
      });
    }

    console.error("Error al registrar usuario:", error.code);

    return res.status(500).json({
      message: "Error al registrar usuario"
    });
  }
}

async function login(req, res) {
  const { email, password } = req.body || {};

  if (!emailValido(email) || typeof password !== "string" || !password || Buffer.byteLength(password, "utf8") > 72) {
    return res.status(400).json({
      message: "Credenciales inválidas"
    });
  }

  try {
    const resultado = await autenticarUsuario(email.trim().toLowerCase(), password);

    if (!resultado) {
      return res.status(401).json({
        message: "Email o contraseña incorrectos"
      });
    }

    res.set("Cache-Control", "no-store");

    return res.status(200).json(resultado);
  } catch (error) {
    console.error("Error de autenticación:", error.code);

    return res.status(500).json({
      message: "Error de autenticación"
    });
  }
}

function obtenerPerfil(req, res) {
  return res.json({
    usuario: req.usuario
  });
}

module.exports = {
  registrar,
  login,
  obtenerPerfil
};
