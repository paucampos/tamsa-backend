const jwt = require("jsonwebtoken");
const pool = require("../config/database");

async function autenticar(req, res, next) {
  const authorization = req.headers.authorization;

  if (!authorization || !authorization.startsWith("Bearer ")) {
    return res.status(401).json({ message: "Token de autenticación requerido" });
  }

  const token = authorization.slice(7);

  let payload;

  try {
    payload = jwt.verify(token, process.env.JWT_SECRET, {
      algorithms: ["HS256"],
      issuer: "tamsa-backend",
      audience: "tamsa-app"
    });
  } catch {
    return res.status(401).json({ message: "Token inválido o expirado" });
  }

  const usuarioId = Number(payload.sub);

  if (!Number.isSafeInteger(usuarioId) || usuarioId <= 0) {
    return res.status(401).json({ message: "Token inválido" });
  }

  try {
    const result = await pool.query(
      `SELECT id, nombre, email, rol
       FROM usuarios
       WHERE id = $1`,
      [usuarioId]
    );

    if (!result.rows.length) {
      return res.status(401).json({ message: "Usuario no disponible" });
    }

    req.usuario = result.rows[0];

    return next();
  } catch (error) {
    return res.status(500).json({ message: "Error al verificar usuario" });
  }
}

function autorizarRoles(...roles) {
  return (req, res, next) => {
    if (!req.usuario) {
      return res.status(401).json({ message: "Autenticación requerida" });
    }

    if (!roles.includes(req.usuario.rol)) {
      return res.status(403).json({ message: "Permisos insuficientes" });
    }

    return next();
  };
}

module.exports = {
  autenticar,
  autorizarRoles
};
