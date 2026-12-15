
BEGIN;

DO $$
BEGIN
    IF current_database() <> 'tamsa_boutique_test' THEN
        RAISE EXCEPTION 'Base de datos de pruebas requerida';
    END IF;
END $$;

TRUNCATE TABLE
    transacciones_pago,
    detalle_pedidos,
    pedidos,
    variantes,
    productos,
    categorias,
    usuarios
RESTART IDENTITY CASCADE;

INSERT INTO categorias (nombre)
VALUES ('Vestuario');

INSERT INTO productos (
    categoria_id,
    nombre,
    descripcion,
    precio,
    activo
)
VALUES
    (1, 'Polera de prueba', 'Producto testing', 15000, true),
    (1, 'Chaqueta de prueba', 'Producto testing', 25000, true);

INSERT INTO variantes (
    producto_id,
    talla,
    color,
    stock
)
VALUES
    (1, 'M', 'Negro', 10),
    (1, 'L', 'Blanco', 1),
    (2, 'M', 'Azul', 0);

COMMIT;
