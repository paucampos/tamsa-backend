require("dotenv").config({
  path: ".env.test",
  override: true
});

if (process.env.NODE_ENV !== "test" || process.env.DB_NAME !== "tamsa_boutique_test") {
  throw new Error("Las pruebas deben utilizar la base de datos de testing");
}

const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");

const app = require("../../src/app");
const pool = require("../../src/config/database");

after(async () => {
  await pool.end();
});

// CP-19: Conectividad
test("GET /api/health - verifica conexión con PostgreSQL", async () => {
  const response = await request(app).get("/api/health");

  assert.equal(response.status, 200);
  assert.equal(response.body.status, "OK");
  assert.equal(response.body.database, "connected");
});

// CP-20: Consulta del catálogo
test("GET /api/productos - obtiene el catálogo", async () => {
  const response = await request(app).get("/api/productos");

  assert.equal(response.status, 200);
  assert.ok(Array.isArray(response.body));

  for (const producto of response.body) {
    assert.ok(producto.id);
    assert.ok(producto.nombre);
    assert.ok(Array.isArray(producto.variantes));
  }
});

// CP-25: Variante inexistente
test("POST /api/pedidos - rechaza una variante inexistente", async () => {
  const consulta = await pool.query("SELECT COALESCE(MAX(id), 0) + 1 AS id FROM variantes");

  const varianteId = Number(consulta.rows[0].id);

  const response = await request(app)
    .post("/api/pedidos")
    .send({
      productos: [
        {
          variante_id: varianteId,
          cantidad: 1
        }
      ]
    });

  assert.equal(response.status, 404);
});
