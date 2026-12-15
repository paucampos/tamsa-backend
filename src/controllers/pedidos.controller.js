const pool = require("../config/database");

const crearPedido = async (req, res) => {
  const { productos } = req.body;
  const usuarioId = req.usuario.id;

  if (!Array.isArray(productos) || productos.length === 0) {
    return res.status(400).json({
      message: "Debes seleccionar al menos un producto"
    });
  }

  const cantidades = new Map();

  for (const item of productos) {
    if (!Number.isSafeInteger(item.variante_id) || item.variante_id <= 0 || !Number.isSafeInteger(item.cantidad) || item.cantidad <= 0) {
      return res.status(400).json({
        message: "Los productos o cantidades no son válidos"
      });
    }

    const acumulada = (cantidades.get(item.variante_id) || 0) + item.cantidad;

    if (!Number.isSafeInteger(acumulada)) {
      return res.status(400).json({
        message: "Cantidad fuera de rango"
      });
    }

    cantidades.set(item.variante_id, acumulada);
  }

  const client = await pool.connect();

  try {
    /** La Api utiliza transacciones PostgreSQL y bloqueos de filas
     * para prevenir inconsistencias durante compras simultáneas */
    await client.query("BEGIN");

    const detalles = [];
    let total = 0;

    // Orden estable de bloqueos para evitar conflictos
    const ids = [...cantidades.keys()].sort((a, b) => a - b);

    for (const varianteId of ids) {
      const cantidad = cantidades.get(varianteId);

      const result = await client.query(
        `
        SELECT v.id, v.stock, p.nombre, p.precio
        FROM variantes v
        JOIN productos p ON p.id = v.producto_id
        WHERE v.id = $1 AND p.activo = TRUE
        FOR UPDATE OF v
      `,
        [varianteId]
      );

      if (!result.rows.length) {
        const error = new Error(`La variante ${varianteId} no existe`);
        error.status = 404;
        throw error;
      }

      const variante = result.rows[0];

      if (variante.stock < cantidad) {
        const error = new Error(`Stock insuficiente para ${variante.nombre}`);
        error.status = 409;
        throw error;
      }

      const subtotal = variante.precio * cantidad;

      if (!Number.isSafeInteger(subtotal) || !Number.isSafeInteger(total + subtotal)) {
        const error = new Error("Monto del pedido no válido");
        error.status = 400;
        throw error;
      }

      total += subtotal;

      detalles.push({
        variante_id: varianteId,
        cantidad,
        precio_unitario: variante.precio
      });

      // Reservar unidades disponibles
      await client.query(
        `
        UPDATE variantes
        SET stock = stock - $1
        WHERE id = $2
      `,
        [cantidad, varianteId]
      );
    }

    const pedidoResult = await client.query(
      `
      INSERT INTO pedidos (
        usuario_id,
        total,
        estado,
        stock_reservado,
        reserva_expira
      )
      VALUES (
        $1,
        $2,
        'pendiente',
        TRUE,
        NOW() + INTERVAL '15 minutes'
      )
      RETURNING *
    `,
      [usuarioId, total]
    );

    const pedido = pedidoResult.rows[0];

    for (const detalle of detalles) {
      await client.query(
        `
        INSERT INTO detalle_pedidos
          (pedido_id, variante_id, cantidad, precio_unitario)
        VALUES ($1, $2, $3, $4)
      `,
        [pedido.id, detalle.variante_id, detalle.cantidad, detalle.precio_unitario]
      );
    }

    await client.query("COMMIT");

    return res.status(201).json({
      message: "Pedido creado correctamente",
      pedido: {
        ...pedido,
        productos: detalles
      }
    });
  } catch (error) {
    await client.query("ROLLBACK");

    console.error("Error al crear pedido:", error.message);

    return res.status(error.status || 500).json({
      message: error.status ? error.message : "Error interno al crear el pedido"
    });
  } finally {
    client.release();
  }
};

const obtenerPedido = async (req, res) => {
  const id = Number(req.params.id);

  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({
      message: "ID de pedido no válido"
    });
  }

  const usuarioId = req.usuario.id;
  const esAdmin = req.usuario.rol === "admin";

  try {
    const result = await pool.query(
      `
      SELECT
        pe.id,
        pe.estado,
        pe.total,
        pe.fecha_creacion,
        COALESCE(
          json_agg(
            json_build_object(
              'variante_id', v.id,
              'producto', p.nombre,
              'talla', v.talla,
              'color', v.color,
              'cantidad', dp.cantidad,
              'precio_unitario', dp.precio_unitario
            )
          ) FILTER (WHERE dp.id IS NOT NULL),
          '[]'::json
        ) AS productos
      FROM pedidos pe
      LEFT JOIN detalle_pedidos dp
        ON dp.pedido_id = pe.id
      LEFT JOIN variantes v
        ON v.id = dp.variante_id
      LEFT JOIN productos p
        ON p.id = v.producto_id
      WHERE pe.id = $1
        AND (pe.usuario_id = $2 OR $3::boolean)
      GROUP BY pe.id
    `, [id, usuarioId, esAdmin]);
      

    if (result.rows.length === 0) {
      return res.status(404).json({
        message: "Pedido no encontrado"
      });
    }

    return res.json(result.rows[0]);
  } catch (error) {
    console.error("Error al consultar pedido:", error);

    return res.status(500).json({
      message: "Error al consultar el pedido"
    });
  }
};

module.exports = {
  crearPedido,
  obtenerPedido
};
