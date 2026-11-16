const express = require('express');
const router = express.Router();

const {
  consultarConciliacion
} = require('../controllers/conciliacion.controller');

router.get('/', consultarConciliacion);

module.exports = router;
