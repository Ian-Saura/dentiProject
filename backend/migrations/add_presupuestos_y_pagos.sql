-- Presupuestos, ítems y pagos parciales

CREATE TABLE IF NOT EXISTS presupuestos (
    id SERIAL PRIMARY KEY,
    usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    paciente_id INTEGER NOT NULL REFERENCES pacientes(id) ON DELETE RESTRICT,
    consulta_id INTEGER REFERENCES consultas(id) ON DELETE SET NULL,
    titulo VARCHAR(200) NOT NULL,
    dias_validez INTEGER NOT NULL DEFAULT 15,
    fecha_emision DATE NOT NULL,
    fecha_vencimiento DATE NOT NULL,
    estado VARCHAR(20) NOT NULL DEFAULT 'vigente',
    observaciones TEXT,
    nombre_profesional VARCHAR(200),
    matricula_profesional VARCHAR(80),
    fecha_creacion TIMESTAMP DEFAULT NOW(),
    fecha_actualizacion TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_presupuestos_usuario ON presupuestos(usuario_id);
CREATE INDEX IF NOT EXISTS idx_presupuestos_paciente ON presupuestos(paciente_id);
CREATE INDEX IF NOT EXISTS idx_presupuestos_estado ON presupuestos(estado);

CREATE TABLE IF NOT EXISTS presupuesto_items (
    id SERIAL PRIMARY KEY,
    presupuesto_id INTEGER NOT NULL REFERENCES presupuestos(id) ON DELETE CASCADE,
    categoria VARCHAR(30) NOT NULL DEFAULT 'otro',
    descripcion VARCHAR(250) NOT NULL,
    cantidad NUMERIC(10, 2) NOT NULL DEFAULT 1,
    precio_unitario NUMERIC(12, 2) NOT NULL DEFAULT 0,
    subtotal NUMERIC(12, 2) NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_presupuesto_items_presupuesto ON presupuesto_items(presupuesto_id);

CREATE TABLE IF NOT EXISTS pagos (
    id SERIAL PRIMARY KEY,
    usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    paciente_id INTEGER NOT NULL REFERENCES pacientes(id) ON DELETE RESTRICT,
    consulta_id INTEGER REFERENCES consultas(id) ON DELETE SET NULL,
    presupuesto_id INTEGER REFERENCES presupuestos(id) ON DELETE SET NULL,
    monto NUMERIC(12, 2) NOT NULL,
    medio_pago VARCHAR(30) NOT NULL,
    fecha DATE NOT NULL,
    notas VARCHAR(500),
    fecha_creacion TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pagos_usuario ON pagos(usuario_id);
CREATE INDEX IF NOT EXISTS idx_pagos_paciente ON pagos(paciente_id);
CREATE INDEX IF NOT EXISTS idx_pagos_consulta ON pagos(consulta_id);

ALTER TABLE consultas
    ADD COLUMN IF NOT EXISTS presupuesto_id INTEGER REFERENCES presupuestos(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_consultas_presupuesto ON consultas(presupuesto_id);

COMMENT ON TABLE presupuestos IS 'Presupuestos de tratamiento vinculados al paciente';
COMMENT ON TABLE presupuesto_items IS 'Líneas de costo (material, mano de obra, etc.)';
COMMENT ON TABLE pagos IS 'Pagos parciales contra una prestación o presupuesto';
