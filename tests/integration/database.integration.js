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
const fs = require("node:fs");
const path = require("node:path");

const app = require("../../src/app");
const pool = require("../../src/config/database");
const { crearUsuarioTest } = require("../helpers/auth.helper");

let cliente;

const seed = fs.readFileSync(path.join(__dirname, "../../database/seed.test.sql"), "utf8");

beforeEach(async () => {
  const client = await pool.connect();

  try {
    const result = await client.query("SELECT current_database() AS nombre");

    assert.equal(result.rows[0].nombre, "tamsa_boutique_test");

    await client.query(seed);
    await client.query(seed);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  cliente = await crearUsuarioTest();
});

after(async () => {
  await pool.end();
});

function crearPedido(productos) {
  return request(app).post("/api/pedidos").set("Authorization", `Bearer ${cliente.token}`).send({ productos });
}

async function obtenerStock(varianteId) {
  const result = await pool.query("SELECT stock FROM variantes WHERE id = $1", [varianteId]);

  return result.rows[0].stock;
}

async function contarPedidos() {
  const result = await pool.query("SELECT COUNT(*)::integer AS total FROM pedidos");

  return result.rows[0].total;
}

// CP-19: Conectividad
test("GET /api/health - conexión con PostgreSQL", async () => {
  const response = await request(app).get("/api/health");

  assert.equal(response.status, 200);
  assert.equal(response.body.database, "connected");
});

// CP-20: Catálogo
test("GET /api/productos - obtiene productos y variantes", async () => {
  const response = await request(app).get("/api/productos");

  assert.equal(response.status, 200);
  assert.equal(response.body.length, 2);

  const producto = response.body.find((p) => p.nombre === "Polera de prueba");

  assert.ok(producto);
  assert.equal(producto.precio, 15000);
  assert.equal(producto.variantes.length, 2);
});

// CP-21: Creación de pedido
test("POST /api/pedidos - crea un pedido válido", async () => {
  const response = await crearPedido([{ variante_id: 1, cantidad: 2 }]);

  assert.equal(response.status, 201);

  const pedido = response.body.pedido;

  assert.equal(pedido.usuario_id, cliente.usuario.id);
  assert.ok(pedido.id);
  assert.equal(pedido.total, 30000);
  assert.equal(pedido.estado, "pendiente");
  assert.equal(pedido.stock_reservado, true);
  assert.ok(pedido.reserva_expira);

  assert.equal(await contarPedidos(), 1);
});

// CP-22: Reserva de inventario
test("POST /api/pedidos - descuenta el stock correctamente", async () => {
  const stockInicial = await obtenerStock(1);

  const response = await crearPedido([{ variante_id: 1, cantidad: 3 }]);

  assert.equal(response.status, 201);

  const stockFinal = await obtenerStock(1);

  assert.equal(stockInicial, 10);
  assert.equal(stockFinal, 7);
});

// CP-23: Consulta de pedido
test("GET /api/pedidos/:id - recupera el pedido creado", async () => {
  const creacion = await crearPedido([{ variante_id: 1, cantidad: 2 }]);

  assert.equal(creacion.status, 201);

  const pedidoId = creacion.body.pedido.id;

  const response = await request(app).get(`/api/pedidos/${pedidoId}`).set("Authorization", `Bearer ${cliente.token}`);

  assert.equal(response.status, 200);
  assert.equal(response.body.id, pedidoId);
  assert.equal(response.body.total, 30000);
  assert.equal(response.body.productos.length, 1);
  assert.equal(response.body.productos[0].cantidad, 2);
  assert.equal(response.body.productos[0].precio_unitario, 15000);
});

// CP-24: Stock insuficiente
test("POST /api/pedidos - rechaza stock insuficiente", async () => {
  const response = await crearPedido([{ variante_id: 3, cantidad: 1 }]);

  assert.equal(response.status, 409);
  assert.equal(await obtenerStock(3), 0);
  assert.equal(await contarPedidos(), 0);
});

// CP-25: Variante inexistente
test("POST /api/pedidos - rechaza variante inexistente", async () => {
  const response = await crearPedido([{ variante_id: 999999, cantidad: 1 }]);

  assert.equal(response.status, 404);
  assert.equal(await contarPedidos(), 0);
});

// CP-26: Rollback
test("POST /api/pedidos - revierte el stock ante un fallo", async () => {
  const response = await crearPedido([
    { variante_id: 1, cantidad: 2 },
    { variante_id: 3, cantidad: 1 }
  ]);

  assert.equal(response.status, 409);

  // La primera variante debe recuperar su stock.
  assert.equal(await obtenerStock(1), 10);
  assert.equal(await obtenerStock(3), 0);
  assert.equal(await contarPedidos(), 0);

  const detalles = await pool.query("SELECT COUNT(*)::integer AS total FROM detalle_pedidos");

  assert.equal(detalles.rows[0].total, 0);
});

// CP-27: Concurrencia
test("POST /api/pedidos - evita sobreventa concurrente", async () => {
  const resultados = await Promise.all([crearPedido([{ variante_id: 2, cantidad: 1 }]), crearPedido([{ variante_id: 2, cantidad: 1 }])]);

  const estados = resultados.map((r) => r.status).sort((a, b) => a - b);

  assert.deepEqual(estados, [201, 409]);

  assert.equal(await obtenerStock(2), 0);
  assert.equal(await contarPedidos(), 1);
});

// CP-28: Manipulación del precio
test("POST /api/pedidos - utiliza el precio de PostgreSQL", async () => {
  const response = await crearPedido([
    {
      variante_id: 1,
      cantidad: 2,
      precio: 1,
      precio_unitario: 1
    }
  ]);

  assert.equal(response.status, 201);
  assert.equal(response.body.pedido.total, 30000);

  assert.equal(response.body.pedido.productos[0].precio_unitario, 15000);
});
