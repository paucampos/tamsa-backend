
const express = require('express');
const pool = require('../config/database');

const router = express.Router();

router.get('/', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        p.id,
        p.nombre,
        p.descripcion,
        p.precio,
        p.imagen_url,
        c.nombre AS categoria,
        COALESCE(
          json_agg(
            json_build_object(
              'id', v.id,
              'talla', v.talla,
              'color', v.color,
              'stock', v.stock
            )
            ORDER BY v.id
          ) FILTER (WHERE v.id IS NOT NULL),
          '[]'::json
        ) AS variantes
      FROM productos p
      LEFT JOIN categorias c ON c.id = p.categoria_id
      LEFT JOIN variantes v ON v.producto_id = p.id
      WHERE p.activo = TRUE
      GROUP BY p.id, c.nombre
      ORDER BY p.id
    `);

    res.json(result.rows);
  } catch (error) {
    console.error('Error al consultar productos:', error);
    res.status(500).json({
      message: 'Error al obtener el catálogo'
    });
  }
});

module.exports = router;
