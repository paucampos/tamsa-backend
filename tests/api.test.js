const { test, beforeEach, afterEach, mock } = require("node:test");

const assert = require("node:assert/strict");
const request = require("supertest");
const jwt = require("jsonwebtoken");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "clave-exclusiva-para-pruebas-unitarias-2026";

const app = require("../src/app");
const pool = require("../src/config/database");

const usuarioTest = {
  id: 1,
  nombre: "Cliente de prueba",
  email: "cliente@test.cl",
  rol: "cliente"
};

const token = jwt.sign(
  {
    sub: String(usuarioTest.id),
    rol: usuarioTest.rol
  },
  process.env.JWT_SECRET,
  {
    algorithm: "HS256",
    expiresIn: "1h",
    issuer: "tamsa-backend",
    audience: "tamsa-app"
  }
);

beforeEach(() => {
  mock.method(pool, "query", async (sql) => {
    if (sql.includes("FROM usuarios")) {
      return {
        rows: [usuarioTest]
      };
    }

    throw new Error("Consulta no esperada en prueba unitaria");
  });
});

afterEach(() => {
  mock.restoreAll();
});

test("POST /api/pedidos - rechaza un carrito vacío", async () => {
  const response = await request(app).post("/api/pedidos").send({ productos: [] }).set("Authorization", `Bearer ${token}`);

  assert.equal(response.status, 400);
  assert.equal(response.body.message, "Debes seleccionar al menos un producto");
});

test("POST /api/pedidos - rechaza cantidades negativas", async () => {
  const response = await request(app)
    .post("/api/pedidos")
    .set("Authorization", `Bearer ${token}`)
    .send({
      productos: [{ variante_id: 1, cantidad: -2 }]
    });

  assert.equal(response.status, 400);
});

test("POST /api/pedidos - rechaza cantidades decimales", async () => {
  const response = await request(app)
    .post("/api/pedidos")
    .set("Authorization", `Bearer ${token}`)
    .send({
      productos: [{ variante_id: 1, cantidad: 1.5 }]
    });

  assert.equal(response.status, 400);
});

test("GET /api/pedidos/:id - rechaza identificadores inválidos", async () => {
  const response = await request(app).get("/api/pedidos/abc").set("Authorization", `Bearer ${token}`);

  assert.equal(response.status, 400);
});

test("POST /api/pagos/iniciar - rechaza un pedido inválido", async () => {
  const response = await request(app).post("/api/pagos/iniciar").send({ pedido_id: -1 }).set("Authorization", `Bearer ${token}`);

  assert.equal(response.status, 400);
});

test("POST /api/pagos/retorno - rechaza solicitudes sin token", async () => {
  const response = await request(app).post("/api/pagos/retorno").send({}).set("Authorization", `Bearer ${token}`);

  assert.equal(response.status, 400);
});

test("GET /api/pagos/estado/:id - rechaza un ID inválido", async () => {
  const response = await request(app).get("/api/pagos/estado/abc").set("Authorization", `Bearer ${token}`);

  assert.equal(response.status, 400);
});

test("POST /api/conciliacion - rechaza acceso sin autenticación", async () => {
  const response = await request(app).post("/api/conciliacion");

  assert.equal(response.status, 401);
});

// CP-29: Divulgación de información del servidor
test("Seguridad - no expone la cabecera X-Powered-By", async () => {
  const response = await request(app).get("/api/pedidos/abc").set("Authorization", `Bearer ${token}`);

  assert.equal(response.status, 400);
  assert.equal(response.headers["x-powered-by"], undefined);
});

// CP-30: Protección contra MIME sniffing
test("Seguridad - incorpora X-Content-Type-Options", async () => {
  const response = await request(app).get("/api/pedidos/abc").set("Authorization", `Bearer ${token}`);

  assert.equal(response.status, 400);
  assert.equal(response.headers["x-content-type-options"], "nosniff");
});

// CP-31
test("POST /api/pedidos - rechaza solicitudes sin JWT", async () => {
  const response = await request(app)
    .post("/api/pedidos")
    .send({
      productos: [{ variante_id: 1, cantidad: 1 }]
    });

  assert.equal(response.status, 401);
});

// CP-32
test("GET /api/pedidos - rechaza tokens inválidos", async () => {
  const response = await request(app).get("/api/pedidos/1").set("Authorization", "Bearer token-invalido");

  assert.equal(response.status, 401);
});

// CP-33
test("GET /api/auth/perfil - rechaza tokens expirados", async () => {
  const tokenExpirado = jwt.sign(
    {
      sub: "1",
      rol: "cliente"
    },
    process.env.JWT_SECRET,
    {
      algorithm: "HS256",
      expiresIn: -60,
      issuer: "tamsa-backend",
      audience: "tamsa-app"
    }
  );

  const response = await request(app).get("/api/auth/perfil").set("Authorization", `Bearer ${tokenExpirado}`);

  assert.equal(response.status, 401);
});

// CP-34
test("POST /api/conciliacion - rechaza usuarios con rol cliente", async () => {
  const response = await request(app).post("/api/conciliacion").set("Authorization", `Bearer ${token}`);

  assert.equal(response.status, 403);
});

// CP-35
test("POST /api/pagos/iniciar - rechaza solicitudes sin JWT", async () => {
  const response = await request(app).post("/api/pagos/iniciar").send({ pedido_id: 1 });

  assert.equal(response.status, 401);
});

// CP-36
test("GET /api/pagos/estado - rechaza solicitudes sin JWT", async () => {
  const response = await request(app).get("/api/pagos/estado/1");

  assert.equal(response.status, 401);
});
