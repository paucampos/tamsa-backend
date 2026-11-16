const express = require('express');

const {
  crearPedido,
  obtenerPedido
} = require('../controllers/pedidos.controller');

const router = express.Router();

router.post('/', crearPedido);
router.get('/:id', obtenerPedido);

module.exports = router;
