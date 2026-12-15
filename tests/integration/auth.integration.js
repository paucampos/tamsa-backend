const dotenv = require("dotenv");

const env = dotenv.config({
  path: ".env.test",
  override: true
});

if (env.error || process.env.NODE_ENV !== "test" || process.env.DB_NAME !== "tamsa_boutique_test") {
  throw new Error("Configuración de testing inválida");
}

const { test, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const bcrypt = require("bcrypt");
const fs = require("node:fs");
const path = require("node:path");

const app = require("../../src/app");
const pool = require("../../src/config/database");

const { crearUsuarioTest } = require("../helpers/auth.helper");

const seed = fs.readFileSync(path.join(__dirname, "../../database/seed.test.sql"), "utf8");

const datosRegistro = {
  nombre: "Cliente de prueba",
  email: "registro@test.cl",
  password: "TamSaTest2026!"
};

beforeEach(async () => {
  const client = await pool.connect();

  try {
    const result = await client.query("SELECT current_database() AS nombre");

    assert.equal(result.rows[0].nombre, "tamsa_boutique_test");

    await client.query(seed);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
});

after(async () => {
  await pool.end();
});

function registrarUsuario(datos = datosRegistro) {
  return request(app).post("/api/auth/registro").send(datos);
}

function iniciarSesion(email, password) {
  return request(app).post("/api/auth/login").send({ email, password });
}

function crearPedido(token, datosAdicionales = {}) {
  return request(app)
    .post("/api/pedidos")
    .set("Authorization", `Bearer ${token}`)
    .send({
      productos: [{ variante_id: 1, cantidad: 1 }],
      ...datosAdicionales
    });
}

// CP-37: Registro exitoso
test("Auth - registra un usuario correctamente", async () => {
  const response = await registrarUsuario();

  assert.equal(response.status, 201);
  assert.ok(response.body.usuario.id);
  assert.equal(response.body.usuario.email, datosRegistro.email);
  assert.equal(response.body.usuario.rol, "cliente");
  assert.equal(response.body.usuario.password_hash, undefined);
});

// CP-38: Almacenamiento seguro de contraseña
test("Auth - almacena la contraseña mediante bcrypt", async () => {
  const response = await registrarUsuario();

  assert.equal(response.status, 201);

  const result = await pool.query("SELECT password_hash FROM usuarios WHERE email = $1", [datosRegistro.email]);

  const hash = result.rows[0].password_hash;

  assert.notEqual(hash, datosRegistro.password);
  assert.equal(await bcrypt.compare(datosRegistro.password, hash), true);
  assert.equal(bcrypt.getRounds(hash), 12);
});

// CP-39: Email duplicado
test("Auth - rechaza emails duplicados", async () => {
  const primero = await registrarUsuario();
  assert.equal(primero.status, 201);

  const segundo = await registrarUsuario();
  assert.equal(segundo.status, 409);
});

// CP-40: Escalamiento de privilegios
test("Auth - impide registrarse como administrador", async () => {
  const response = await registrarUsuario({
    ...datosRegistro,
    rol: "admin"
  });

  assert.equal(response.status, 201);
  assert.equal(response.body.usuario.rol, "cliente");

  const result = await pool.query("SELECT rol FROM usuarios WHERE email = $1", [datosRegistro.email]);

  assert.equal(result.rows[0].rol, "cliente");
});

// CP-41: Login exitoso
test("Auth - permite iniciar sesión con credenciales válidas", async () => {
  const cliente = await crearUsuarioTest();

  const response = await iniciarSesion(cliente.usuario.email, cliente.password);

  assert.equal(response.status, 200);
  assert.ok(response.body.token);
  assert.equal(response.body.usuario.id, cliente.usuario.id);
  assert.equal(response.body.usuario.password_hash, undefined);
});

// CP-42: Contraseña incorrecta
test("Auth - rechaza una contraseña incorrecta", async () => {
  const cliente = await crearUsuarioTest();

  const response = await iniciarSesion(cliente.usuario.email, "PasswordIncorrecta123!");

  assert.equal(response.status, 401);
  assert.equal(response.body.token, undefined);
});

// CP-43: Perfil autenticado
test("Auth - recupera el perfil del usuario autenticado", async () => {
  const cliente = await crearUsuarioTest();

  const login = await iniciarSesion(cliente.usuario.email, cliente.password);

  assert.equal(login.status, 200);

  const response = await request(app).get("/api/auth/perfil").set("Authorization", `Bearer ${login.body.token}`);

  assert.equal(response.status, 200);
  assert.equal(response.body.usuario.id, cliente.usuario.id);
  assert.equal(response.body.usuario.rol, "cliente");
  assert.equal(response.body.usuario.password_hash, undefined);
});

// CP-44: Acceso a pedido propio
test("Autorización - permite consultar un pedido propio", async () => {
  const cliente = await crearUsuarioTest();

  const creacion = await crearPedido(cliente.token);
  assert.equal(creacion.status, 201);

  const response = await request(app).get(`/api/pedidos/${creacion.body.pedido.id}`).set("Authorization", `Bearer ${cliente.token}`);

  assert.equal(response.status, 200);
  assert.equal(response.body.id, creacion.body.pedido.id);
});

// CP-45: Acceso a pedido ajeno
test("Autorización - impide consultar pedidos ajenos", async () => {
  const cliente1 = await crearUsuarioTest();
  const cliente2 = await crearUsuarioTest();

  const creacion = await crearPedido(cliente1.token);
  assert.equal(creacion.status, 201);

  const response = await request(app).get(`/api/pedidos/${creacion.body.pedido.id}`).set("Authorization", `Bearer ${cliente2.token}`);

  assert.equal(response.status, 404);
});

// CP-46: Acceso administrativo
test("Autorización - permite al administrador consultar pedidos", async () => {
  const cliente = await crearUsuarioTest();
  const admin = await crearUsuarioTest("admin");

  const creacion = await crearPedido(cliente.token);
  assert.equal(creacion.status, 201);

  const response = await request(app).get(`/api/pedidos/${creacion.body.pedido.id}`).set("Authorization", `Bearer ${admin.token}`);

  assert.equal(response.status, 200);
});

// CP-47: Manipulación de usuario_id
test("Autorización - ignora el usuario_id enviado en el body", async () => {
  const cliente1 = await crearUsuarioTest();
  const cliente2 = await crearUsuarioTest();

  const response = await crearPedido(cliente1.token, {
    usuario_id: cliente2.usuario.id
  });

  assert.equal(response.status, 201);

  assert.equal(response.body.pedido.usuario_id, cliente1.usuario.id);

  const result = await pool.query("SELECT usuario_id FROM pedidos WHERE id = $1", [response.body.pedido.id]);

  assert.equal(result.rows[0].usuario_id, cliente1.usuario.id);
});

// CP-48: Inicio de pago ajeno
test("Autorización - impide iniciar pagos de pedidos ajenos", async () => {
  const cliente1 = await crearUsuarioTest();
  const cliente2 = await crearUsuarioTest();

  const creacion = await crearPedido(cliente1.token);
  assert.equal(creacion.status, 201);

  const pedidoId = creacion.body.pedido.id;

  const response = await request(app)
    .post("/api/pagos/iniciar")
    .set("Authorization", `Bearer ${cliente2.token}`)
    .send({ pedido_id: pedidoId });

  assert.equal(response.status, 404);

  const result = await pool.query(
    `SELECT COUNT(*)::integer AS total
       FROM transacciones_pago
       WHERE pedido_id = $1`,
    [pedidoId]
  );

  assert.equal(result.rows[0].total, 0);
});

// CP-49: Consulta de pago ajeno
test("Autorización - impide consultar pagos ajenos", async () => {
  const cliente1 = await crearUsuarioTest();
  const cliente2 = await crearUsuarioTest();

  const creacion = await crearPedido(cliente1.token);
  assert.equal(creacion.status, 201);

  const pedidoId = creacion.body.pedido.id;

  await pool.query(
    `INSERT INTO transacciones_pago (
        pedido_id,
        buy_order,
        monto,
        estado
      )
      VALUES ($1, $2, $3, $4)`,
    [pedidoId, `TEST-${pedidoId}`, creacion.body.pedido.total, "preparando"]
  );

  const response = await request(app).get(`/api/pagos/estado/${pedidoId}`).set("Authorization", `Bearer ${cliente2.token}`);

  assert.equal(response.status, 404);
});
