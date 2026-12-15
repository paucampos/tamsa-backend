const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const pool = require("../../src/config/database");

async function crearUsuarioTest(rol = "cliente") {
  const password = "TamSaTest2026!";
  const passwordHash = await bcrypt.hash(password, 4);

  const email = `${rol}-${require("node:crypto").randomUUID()}@test.cl`;

  const result = await pool.query(
    `INSERT INTO usuarios (
      nombre, email, password_hash, rol
    )
    VALUES ($1, $2, $3, $4)
    RETURNING id, nombre, email, rol`,
    [`Usuario ${rol}`, email, passwordHash, rol]
  );

  const usuario = result.rows[0];

  const token = jwt.sign(
    {
      sub: String(usuario.id),
      rol: usuario.rol
    },
    process.env.JWT_SECRET,
    {
      algorithm: "HS256",
      expiresIn: "1h",
      issuer: "tamsa-backend",
      audience: "tamsa-app"
    }
  );

  return {
    usuario,
    password,
    token
  };
}

module.exports = { crearUsuarioTest };
