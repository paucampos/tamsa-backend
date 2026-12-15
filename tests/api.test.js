const { test } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");

const app = require("../src/app");

test("POST /api/pedidos - rechaza un carrito vacío", async () => {
  const response = await request(app).post("/api/pedidos").send({ productos: [] });

  assert.equal(response.status, 400);
  assert.equal(response.body.message, "Debes seleccionar al menos un producto");
});

test("POST /api/pedidos - rechaza cantidades negativas", async () => {
  const response = await request(app)
    .post("/api/pedidos")
    .send({
      productos: [{ variante_id: 1, cantidad: -2 }]
    });

  assert.equal(response.status, 400);
});

test("POST /api/pedidos - rechaza cantidades decimales", async () => {
  const response = await request(app)
    .post("/api/pedidos")
    .send({
      productos: [{ variante_id: 1, cantidad: 1.5 }]
    });

  assert.equal(response.status, 400);
});

test("GET /api/pedidos/:id - rechaza identificadores inválidos", async () => {
  const response = await request(app).get("/api/pedidos/abc");

  assert.equal(response.status, 400);
});

test("POST /api/pagos/iniciar - rechaza un pedido inválido", async () => {
  const response = await request(app).post("/api/pagos/iniciar").send({ pedido_id: -1 });

  assert.equal(response.status, 400);
});

test("POST /api/pagos/retorno - rechaza solicitudes sin token", async () => {
  const response = await request(app).post("/api/pagos/retorno").send({});

  assert.equal(response.status, 400);
});

test("GET /api/pagos/estado/:id - rechaza un ID inválido", async () => {
  const response = await request(app).get("/api/pagos/estado/abc");

  assert.equal(response.status, 400);
});

test("POST /api/conciliacion - rechaza acceso sin clave administrativa", async () => {
  const response = await request(app).post("/api/conciliacion");

  assert.equal(response.status, 403);
});


// CP-29: Divulgación de información del servidor
test("Seguridad - no expone la cabecera X-Powered-By", async () => {
  const response = await request(app)
    .get("/api/pedidos/abc");

  assert.equal(response.status, 400);
  assert.equal(
    response.headers["x-powered-by"],
    undefined
  );
});

// CP-30: Protección contra MIME sniffing
test("Seguridad - incorpora X-Content-Type-Options", async () => {
  const response = await request(app)
    .get("/api/pedidos/abc");

  assert.equal(response.status, 400);
  assert.equal(
    response.headers["x-content-type-options"],
    "nosniff"
  );
});
