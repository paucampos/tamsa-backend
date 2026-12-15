const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const pool = require("../config/database");

const SALT_ROUNDS = 12;

async function registrarUsuario(nombre, email, password) {
  const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);

  const result = await pool.query(
    `INSERT INTO usuarios (
      nombre,
      email,
      password_hash,
      rol
    )
    VALUES ($1, $2, $3, 'cliente')
    RETURNING id, nombre, email, rol, fecha_creacion`,
    [nombre, email, passwordHash]
  );

  return result.rows[0];
}

async function autenticarUsuario(email, password) {
  const result = await pool.query(
    `SELECT id, nombre, email, password_hash, rol
     FROM usuarios
     WHERE email = $1`,
    [email]
  );

  const usuario = result.rows[0];

  if (!usuario) {
    return null;
  }

  const passwordValida = await bcrypt.compare(password, usuario.password_hash);

  if (!passwordValida) {
    return null;
  }

  const token = jwt.sign(
    {
      sub: String(usuario.id),
      rol: usuario.rol
    },
    process.env.JWT_SECRET,
    {
      algorithm: "HS256",
      expiresIn: process.env.JWT_EXPIRES_IN || "1h",
      issuer: "tamsa-backend",
      audience: "tamsa-app"
    }
  );

  return {
    token,
    usuario: {
      id: usuario.id,
      nombre: usuario.nombre,
      email: usuario.email,
      rol: usuario.rol
    }
  };
}

module.exports = {
  registrarUsuario,
  autenticarUsuario
};
