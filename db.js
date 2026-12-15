// Base de datos SQLite: esquema, reglas de inmutabilidad y bitácora encadenada.
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const Database = require('better-sqlite3');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, 'archivos'), { recursive: true });

const db = new Database(path.join(DATA_DIR, 'expediente.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS usuarios (
  id INTEGER PRIMARY KEY,
  usuario TEXT UNIQUE NOT NULL,
  nombre TEXT NOT NULL,
  rol TEXT NOT NULL CHECK (rol IN ('admin','medico','enfermeria','recepcion')),
  especialidad TEXT,
  cedula TEXT,
  hash TEXT NOT NULL,
  activo INTEGER NOT NULL DEFAULT 1,
  cambiar_password INTEGER NOT NULL DEFAULT 1,
  totp_secreto TEXT,
  totp_activo INTEGER NOT NULL DEFAULT 0,
  intentos INTEGER NOT NULL DEFAULT 0,
  bloqueado_hasta INTEGER,
  creado TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS pacientes (
  id INTEGER PRIMARY KEY,
  expediente TEXT UNIQUE NOT NULL,
  nombre TEXT NOT NULL,
  apellidos TEXT NOT NULL,
  nacimiento TEXT NOT NULL,
  sexo TEXT NOT NULL CHECK (sexo IN ('F','M','X')),
  curp TEXT,
  telefono TEXT,
  direccion TEXT,
  contacto_emergencia TEXT,
  sangre TEXT,
  area TEXT NOT NULL DEFAULT 'Consulta externa',
  cama TEXT,
  especialidad TEXT,
  tratante_id INTEGER REFERENCES usuarios(id),
  consentimiento_privacidad INTEGER NOT NULL DEFAULT 0,
  hc_heredofamiliares TEXT, hc_patologicos TEXT, hc_no_patologicos TEXT, hc_gineco TEXT, hc_padecimiento TEXT,
  creado TEXT NOT NULL DEFAULT (datetime('now')),
  actualizado TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS alergias (
  id INTEGER PRIMARY KEY,
  paciente_id INTEGER NOT NULL REFERENCES pacientes(id),
  sustancia TEXT NOT NULL,
  reaccion TEXT,
  activa INTEGER NOT NULL DEFAULT 1,
  registro_id INTEGER NOT NULL REFERENCES usuarios(id),
  fecha TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS diagnosticos (
  id INTEGER PRIMARY KEY,
  paciente_id INTEGER NOT NULL REFERENCES pacientes(id),
  cie10 TEXT NOT NULL,
  descripcion TEXT NOT NULL,
  activo INTEGER NOT NULL DEFAULT 1,
  registro_id INTEGER NOT NULL REFERENCES usuarios(id),
  fecha TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS notas (
  id INTEGER PRIMARY KEY,
  paciente_id INTEGER NOT NULL REFERENCES pacientes(id),
  tipo TEXT NOT NULL,
  autor_id INTEGER NOT NULL REFERENCES usuarios(id),
  especialidad TEXT,
  subjetivo TEXT, objetivo TEXT, diagnostico TEXT, plan TEXT, pronostico TEXT,
  estado TEXT NOT NULL DEFAULT 'borrador' CHECK (estado IN ('borrador','firmada')),
  creada TEXT NOT NULL DEFAULT (datetime('now')),
  firmada TEXT,
  sello TEXT
);

CREATE TABLE IF NOT EXISTS adendas (
  id INTEGER PRIMARY KEY,
  nota_id INTEGER NOT NULL REFERENCES notas(id),
  autor_id INTEGER NOT NULL REFERENCES usuarios(id),
  texto TEXT NOT NULL,
  fecha TEXT NOT NULL DEFAULT (datetime('now')),
  sello TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS signos (
  id INTEGER PRIMARY KEY,
  paciente_id INTEGER NOT NULL REFERENCES pacientes(id),
  registro_id INTEGER NOT NULL REFERENCES usuarios(id),
  fecha TEXT NOT NULL DEFAULT (datetime('now')),
  ta TEXT, fc INTEGER, fr INTEGER, temp REAL, sat INTEGER, glucosa INTEGER, peso REAL, talla REAL, dolor INTEGER,
  observaciones TEXT
);

CREATE TABLE IF NOT EXISTS estudios (
  id INTEGER PRIMARY KEY,
  paciente_id INTEGER NOT NULL REFERENCES pacientes(id),
  registro_id INTEGER NOT NULL REFERENCES usuarios(id),
  tipo TEXT NOT NULL CHECK (tipo IN ('Laboratorio','Imagen','Otro')),
  nombre TEXT NOT NULL,
  resultado TEXT,
  estado TEXT NOT NULL DEFAULT 'Pendiente',
  archivo TEXT, archivo_nombre TEXT, archivo_mime TEXT,
  fecha TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS recetas (
  id INTEGER PRIMARY KEY,
  paciente_id INTEGER NOT NULL REFERENCES pacientes(id),
  medico_id INTEGER NOT NULL REFERENCES usuarios(id),
  diagnostico TEXT,
  indicaciones TEXT,
  fecha TEXT NOT NULL DEFAULT (datetime('now')),
  sello TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS receta_items (
  id INTEGER PRIMARY KEY,
  receta_id INTEGER NOT NULL REFERENCES recetas(id),
  medicamento TEXT NOT NULL,
  dosis TEXT NOT NULL,
  duracion TEXT
);

CREATE TABLE IF NOT EXISTS bitacora (
  id INTEGER PRIMARY KEY,
  fecha TEXT NOT NULL DEFAULT (datetime('now')),
  usuario_id INTEGER,
  usuario TEXT,
  ip TEXT,
  paciente_id INTEGER,
  accion TEXT NOT NULL,
  detalle TEXT,
  hash_previo TEXT NOT NULL,
  hash TEXT NOT NULL
);

-- Una nota firmada no se modifica ni se borra: solo admite adendas.
CREATE TRIGGER IF NOT EXISTS nota_firmada_sin_cambios BEFORE UPDATE ON notas
WHEN OLD.estado = 'firmada' BEGIN SELECT RAISE(ABORT, 'La nota está firmada y no se puede modificar'); END;
CREATE TRIGGER IF NOT EXISTS nota_firmada_sin_borrar BEFORE DELETE ON notas
WHEN OLD.estado = 'firmada' BEGIN SELECT RAISE(ABORT, 'La nota está firmada y no se puede borrar'); END;

-- Registros clínicos que nunca se alteran ni se borran.
CREATE TRIGGER IF NOT EXISTS adenda_fija BEFORE UPDATE ON adendas BEGIN SELECT RAISE(ABORT, 'Adenda inalterable'); END;
CREATE TRIGGER IF NOT EXISTS adenda_sin_borrar BEFORE DELETE ON adendas BEGIN SELECT RAISE(ABORT, 'Adenda inalterable'); END;
CREATE TRIGGER IF NOT EXISTS receta_fija BEFORE UPDATE ON recetas BEGIN SELECT RAISE(ABORT, 'Receta inalterable'); END;
CREATE TRIGGER IF NOT EXISTS receta_sin_borrar BEFORE DELETE ON recetas BEGIN SELECT RAISE(ABORT, 'Receta inalterable'); END;
CREATE TRIGGER IF NOT EXISTS receta_item_fijo BEFORE UPDATE ON receta_items BEGIN SELECT RAISE(ABORT, 'Receta inalterable'); END;
CREATE TRIGGER IF NOT EXISTS receta_item_sin_borrar BEFORE DELETE ON receta_items BEGIN SELECT RAISE(ABORT, 'Receta inalterable'); END;
CREATE TRIGGER IF NOT EXISTS signos_fijos BEFORE UPDATE ON signos BEGIN SELECT RAISE(ABORT, 'Registro de signos inalterable'); END;
CREATE TRIGGER IF NOT EXISTS signos_sin_borrar BEFORE DELETE ON signos BEGIN SELECT RAISE(ABORT, 'Registro de signos inalterable'); END;
CREATE TRIGGER IF NOT EXISTS bitacora_fija BEFORE UPDATE ON bitacora BEGIN SELECT RAISE(ABORT, 'La bitácora no se puede modificar'); END;
CREATE TRIGGER IF NOT EXISTS bitacora_sin_borrar BEFORE DELETE ON bitacora BEGIN SELECT RAISE(ABORT, 'La bitácora no se puede borrar'); END;
CREATE TRIGGER IF NOT EXISTS paciente_sin_borrar BEFORE DELETE ON pacientes BEGIN SELECT RAISE(ABORT, 'Los expedientes no se borran'); END;

CREATE TABLE IF NOT EXISTS citas (
  id INTEGER PRIMARY KEY,
  paciente_id INTEGER NOT NULL REFERENCES pacientes(id),
  medico_id INTEGER NOT NULL REFERENCES usuarios(id),
  fecha_hora TEXT NOT NULL,
  duracion INTEGER NOT NULL DEFAULT 30,
  motivo TEXT,
  estado TEXT NOT NULL DEFAULT 'Programada' CHECK (estado IN ('Programada','Atendida','Cancelada','No asistió')),
  creada_por INTEGER REFERENCES usuarios(id),
  creada TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_citas_med ON citas(medico_id, fecha_hora);
CREATE TABLE IF NOT EXISTS atenciones (
  id INTEGER PRIMARY KEY,
  folio INTEGER UNIQUE NOT NULL,
  paciente_id INTEGER NOT NULL REFERENCES pacientes(id),
  medico_id INTEGER NOT NULL REFERENCES usuarios(id),
  tipo TEXT NOT NULL,
  diagnostico TEXT,
  cama TEXT,
  signos TEXT,
  fecha TEXT NOT NULL,
  sello TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS documentos (
  id INTEGER PRIMARY KEY,
  atencion_id INTEGER NOT NULL REFERENCES atenciones(id),
  tipo TEXT NOT NULL,
  medico_id INTEGER NOT NULL REFERENCES usuarios(id),
  datos TEXT NOT NULL,
  fecha TEXT NOT NULL,
  sello TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS atencion_fija BEFORE UPDATE ON atenciones BEGIN SELECT RAISE(ABORT, 'Atención inalterable'); END;
CREATE TRIGGER IF NOT EXISTS atencion_sin_borrar BEFORE DELETE ON atenciones BEGIN SELECT RAISE(ABORT, 'Atención inalterable'); END;
CREATE TRIGGER IF NOT EXISTS documento_fijo BEFORE UPDATE ON documentos BEGIN SELECT RAISE(ABORT, 'Documento firmado inalterable'); END;
CREATE TRIGGER IF NOT EXISTS documento_sin_borrar BEFORE DELETE ON documentos BEGIN SELECT RAISE(ABORT, 'Documento firmado inalterable'); END;
CREATE INDEX IF NOT EXISTS ix_aten_pac ON atenciones(paciente_id);
CREATE INDEX IF NOT EXISTS ix_aten_med ON atenciones(medico_id, fecha);
CREATE INDEX IF NOT EXISTS ix_doc_aten ON documentos(atencion_id);
CREATE TABLE IF NOT EXISTS solicitudes (
  id INTEGER PRIMARY KEY,
  paciente_id INTEGER NOT NULL REFERENCES pacientes(id),
  documento_id INTEGER NOT NULL REFERENCES documentos(id),
  de_id INTEGER NOT NULL REFERENCES usuarios(id),
  para_id INTEGER NOT NULL REFERENCES usuarios(id),
  mensaje TEXT,
  estado TEXT NOT NULL DEFAULT 'Pendiente' CHECK (estado IN ('Pendiente','Respondida')),
  creada TEXT NOT NULL,
  respuesta TEXT, respuesta_fecha TEXT, respuesta_sello TEXT, respuesta_firma TEXT
);
-- Una solicitud solo cambia una vez: cuando se responde. Después queda fija.
CREATE TRIGGER IF NOT EXISTS solicitud_fija BEFORE UPDATE ON solicitudes WHEN OLD.estado <> 'Pendiente' BEGIN SELECT RAISE(ABORT, 'La solicitud ya fue respondida y no se puede modificar'); END;
CREATE TRIGGER IF NOT EXISTS solicitud_sin_borrar BEFORE DELETE ON solicitudes BEGIN SELECT RAISE(ABORT, 'Las solicitudes no se borran'); END;
CREATE INDEX IF NOT EXISTS ix_sol_para ON solicitudes(para_id, estado);
-- Notas de seguimiento (antes «opiniones») de cualquier médico sobre el caso: cada una se firma con la contraseña de su autor, queda
-- encadenada a la anterior del mismo paciente (sello) y no se puede modificar ni borrar.
CREATE TABLE IF NOT EXISTS opiniones (
  id INTEGER PRIMARY KEY,
  paciente_id INTEGER NOT NULL REFERENCES pacientes(id),
  autor_id INTEGER NOT NULL REFERENCES usuarios(id),
  texto TEXT NOT NULL,
  fecha TEXT NOT NULL,
  perfil TEXT,
  sello TEXT NOT NULL
);
DROP TRIGGER IF EXISTS opinion_fija;
DROP TRIGGER IF EXISTS opinion_sin_borrar;
CREATE TRIGGER opinion_fija BEFORE UPDATE ON opiniones BEGIN SELECT RAISE(ABORT, 'Una nota de seguimiento firmada no se puede modificar'); END;
CREATE TRIGGER opinion_sin_borrar BEFORE DELETE ON opiniones BEGIN SELECT RAISE(ABORT, 'Las notas de seguimiento firmadas no se borran'); END;
CREATE INDEX IF NOT EXISTS ix_opi_pac ON opiniones(paciente_id, id);
-- Hojas del expediente (admisión, consentimientos, intervención quirúrgica): firmadas por quien las captura, sin cambios después.
CREATE TABLE IF NOT EXISTS formatos (
  id INTEGER PRIMARY KEY,
  paciente_id INTEGER NOT NULL REFERENCES pacientes(id),
  tipo TEXT NOT NULL,
  folio INTEGER NOT NULL,
  datos TEXT NOT NULL,
  autor_id INTEGER NOT NULL REFERENCES usuarios(id),
  perfil TEXT,
  fecha TEXT NOT NULL,
  sello TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS formato_fijo BEFORE UPDATE ON formatos BEGIN SELECT RAISE(ABORT, 'Un formato firmado no se puede modificar'); END;
CREATE TRIGGER IF NOT EXISTS formato_sin_borrar BEFORE DELETE ON formatos BEGIN SELECT RAISE(ABORT, 'Los formatos firmados no se borran'); END;
CREATE INDEX IF NOT EXISTS ix_fmt_pac ON formatos(paciente_id, tipo, id);
-- Borradores (sin firmar) de documentos largos como la historia clínica: uno por usuario, paciente y tipo.
CREATE TABLE IF NOT EXISTS borradores_doc (
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  paciente_id INTEGER NOT NULL REFERENCES pacientes(id),
  tipo TEXT NOT NULL,
  datos TEXT NOT NULL,
  actualizado TEXT NOT NULL,
  PRIMARY KEY (usuario_id, paciente_id, tipo)
);
CREATE INDEX IF NOT EXISTS ix_notas_pac ON notas(paciente_id);
CREATE INDEX IF NOT EXISTS ix_signos_pac ON signos(paciente_id);
CREATE INDEX IF NOT EXISTS ix_bit_pac ON bitacora(paciente_id);
`);

// Datos profesionales del médico que salen en los formatos impresos (se agregan también a bases ya creadas).
{
  const cols = db.prepare('PRAGMA table_info(usuarios)').all().map((c) => c.name);
  for (const c of ['profesion', 'universidad', 'reg_ssa', 'telefono', 'domicilio', 'correo', 'cedula_esp']) if (!cols.includes(c)) db.exec(`ALTER TABLE usuarios ADD COLUMN ${c} TEXT`);
  // Notas con los apartados de la NOM-004 (JSON por tipo de nota).
  if (!db.prepare('PRAGMA table_info(notas)').all().some((x) => x.name === 'campos')) db.exec('ALTER TABLE notas ADD COLUMN campos TEXT');
  // Hoja frontal del expediente (se llena en su propia pestaña).
  if (!db.prepare('PRAGMA table_info(pacientes)').all().some((x) => x.name === 'hoja_frontal')) db.exec('ALTER TABLE pacientes ADD COLUMN hoja_frontal TEXT');
}

// Número de registro del paciente: 00001, 00002… sin repetirse. Los expedientes con el formato anterior
// (HA-AAAA-NNNNN) se renumeran en el orden en que se crearon. La CURP no puede repetirse entre pacientes.
{
  const viejos = db.prepare("SELECT id FROM pacientes WHERE NOT (expediente GLOB '[0-9][0-9][0-9][0-9][0-9]*') ORDER BY id").all();
  if (viejos.length) {
    db.transaction(() => {
      let n = db.prepare("SELECT COALESCE(MAX(CAST(expediente AS INTEGER)), 0) AS n FROM pacientes WHERE expediente GLOB '[0-9][0-9][0-9][0-9][0-9]*'").get().n;
      const up = db.prepare('UPDATE pacientes SET expediente = ? WHERE id = ?');
      for (const v of viejos) up.run(String(++n).padStart(5, '0'), v.id);
    })();
  }
  db.prepare("UPDATE pacientes SET curp = NULL WHERE curp IS NOT NULL AND TRIM(curp) = ''").run();
  try { db.exec("CREATE UNIQUE INDEX IF NOT EXISTS ux_pac_curp ON pacientes(curp) WHERE curp IS NOT NULL"); }
  catch (e) { console.warn('Hay CURP repetidas en pacientes ya registrados; el servidor seguirá rechazando nuevas repeticiones.', e.message); }
}

// Bases creadas antes: la tabla de documentos tenía una lista fija de tipos. Se reconstruye sin esa restricción
// (los tipos válidos los controla el servidor). DROP TABLE no dispara los triggers, así que la copia es íntegra.
{
  const def = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='documentos'").get()?.sql || '';
  if (def.includes("CHECK (tipo IN")) {
    db.pragma('foreign_keys = OFF');
    db.transaction(() => {
      db.exec(`CREATE TABLE documentos_n (id INTEGER PRIMARY KEY, atencion_id INTEGER NOT NULL REFERENCES atenciones(id), tipo TEXT NOT NULL,
        medico_id INTEGER NOT NULL REFERENCES usuarios(id), datos TEXT NOT NULL, fecha TEXT NOT NULL, sello TEXT NOT NULL);
        INSERT INTO documentos_n SELECT id, atencion_id, tipo, medico_id, datos, fecha, sello FROM documentos;
        DROP TABLE documentos; ALTER TABLE documentos_n RENAME TO documentos;
        CREATE TRIGGER documento_fijo BEFORE UPDATE ON documentos BEGIN SELECT RAISE(ABORT, 'Documento firmado inalterable'); END;
        CREATE TRIGGER documento_sin_borrar BEFORE DELETE ON documentos BEGIN SELECT RAISE(ABORT, 'Documento firmado inalterable'); END;
        CREATE INDEX IF NOT EXISTS ix_doc_aten ON documentos(atencion_id);`);
    })();
    db.pragma('foreign_keys = ON');
  }
}

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

// Bitácora encadenada: cada registro guarda el hash del anterior, así cualquier alteración rompe la cadena.
const ultimoHash = db.prepare('SELECT hash FROM bitacora ORDER BY id DESC LIMIT 1');
const insertaBit = db.prepare(`INSERT INTO bitacora (fecha, usuario_id, usuario, ip, paciente_id, accion, detalle, hash_previo, hash)
  VALUES (@fecha, @usuario_id, @usuario, @ip, @paciente_id, @accion, @detalle, @hash_previo, @hash)`);
const registrar = db.transaction((r) => {
  const prev = ultimoHash.get()?.hash || 'GENESIS';
  const fila = {
    fecha: new Date().toISOString(),
    usuario_id: r.usuario_id ?? null,
    usuario: r.usuario ?? null,
    ip: r.ip ?? null,
    paciente_id: r.paciente_id ?? null,
    accion: r.accion,
    detalle: r.detalle ?? null,
    hash_previo: prev,
  };
  fila.hash = sha([prev, fila.fecha, fila.usuario_id, fila.usuario, fila.ip, fila.paciente_id, fila.accion, fila.detalle].join('|'));
  insertaBit.run(fila);
});

function verificarBitacora() {
  let prev = 'GENESIS', n = 0;
  for (const f of db.prepare('SELECT * FROM bitacora ORDER BY id').iterate()) {
    const h = sha([prev, f.fecha, f.usuario_id, f.usuario, f.ip, f.paciente_id, f.accion, f.detalle].join('|'));
    if (f.hash_previo !== prev || f.hash !== h) return { integra: false, registros: n, fallo_en: f.id };
    prev = f.hash; n++;
  }
  return { integra: true, registros: n };
}

// Borrado único de todos los pacientes de prueba (pedido por el responsable el 11/12/2026).
// Corre una sola vez: queda marcado en «mantenimiento». Conserva usuarios y bitácora; el registro vuelve a 00001.
{
  const CLAVE = 'purga-pacientes-2026-12-11';
  db.exec('CREATE TABLE IF NOT EXISTS mantenimiento (clave TEXT PRIMARY KEY, fecha TEXT NOT NULL, detalle TEXT)');
  if (!db.prepare('SELECT 1 FROM mantenimiento WHERE clave = ?').get(CLAVE)) {
    const clinicas = ['receta_items', 'recetas', 'adendas', 'notas', 'documentos', 'solicitudes', 'atenciones', 'signos', 'estudios', 'alergias', 'diagnosticos', 'citas', 'pacientes'];
    const n = db.prepare('SELECT COUNT(*) n FROM pacientes').get().n;
    const triggers = db.prepare(`SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name IN (${clinicas.map(() => '?').join(',')})`).all(...clinicas);
    db.pragma('foreign_keys = OFF');
    db.transaction(() => {
      for (const t of triggers) db.exec(`DROP TRIGGER "${t.name}"`);
      for (const t of clinicas) db.exec(`DELETE FROM ${t}`);
      if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'sqlite_sequence'").get()) db.prepare(`DELETE FROM sqlite_sequence WHERE name IN (${clinicas.map(() => '?').join(',')})`).run(...clinicas);
      for (const t of triggers) db.exec(t.sql);
      db.prepare('INSERT INTO mantenimiento (clave, fecha, detalle) VALUES (?, ?, ?)').run(CLAVE, new Date().toISOString(), `${n} pacientes eliminados`);
    })();
    db.pragma('foreign_keys = ON');
    registrar({ usuario: 'sistema', accion: 'Borrado de pacientes de prueba', detalle: `${n} pacientes y toda su información clínica, por instrucción del responsable` });
    console.log(`Mantenimiento ${CLAVE}: ${n} pacientes eliminados`);
  }
}

// Borrado único del paciente «Oshmar» (registro de prueba), pedido por el responsable el 11/12/2026.
// Solo borra pacientes cuyo nombre o apellidos contengan «Oshmar». Corre una sola vez.
{
  const CLAVE = 'purga-paciente-oshmar-2026-12-11';
  if (!db.prepare('SELECT 1 FROM mantenimiento WHERE clave = ?').get(CLAVE)) {
    const ids = db.prepare("SELECT id, expediente FROM pacientes WHERE lower(nombre || ' ' || apellidos) LIKE '%oshmar%'").all();
    const tablas = ['receta_items', 'recetas', 'adendas', 'notas', 'documentos', 'solicitudes', 'atenciones', 'signos', 'estudios', 'alergias', 'diagnosticos', 'citas', 'pacientes'];
    const triggers = db.prepare(`SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name IN (${tablas.map(() => '?').join(',')})`).all(...tablas);
    db.pragma('foreign_keys = OFF');
    db.transaction(() => {
      if (ids.length) {
        for (const t of triggers) db.exec(`DROP TRIGGER "${t.name}"`);
        const lista = ids.map((x) => x.id).join(',');
        db.exec(`DELETE FROM receta_items WHERE receta_id IN (SELECT id FROM recetas WHERE paciente_id IN (${lista}));
          DELETE FROM adendas WHERE nota_id IN (SELECT id FROM notas WHERE paciente_id IN (${lista}));
          DELETE FROM solicitudes WHERE paciente_id IN (${lista});
          DELETE FROM documentos WHERE atencion_id IN (SELECT id FROM atenciones WHERE paciente_id IN (${lista}));
          ${['recetas', 'notas', 'atenciones', 'signos', 'estudios', 'alergias', 'diagnosticos', 'citas'].map((t) => `DELETE FROM ${t} WHERE paciente_id IN (${lista});`).join('\n')}
          DELETE FROM pacientes WHERE id IN (${lista});`);
        for (const t of triggers) db.exec(t.sql);
      }
      db.prepare('INSERT INTO mantenimiento (clave, fecha, detalle) VALUES (?, ?, ?)').run(CLAVE, new Date().toISOString(), `${ids.length} paciente(s) eliminados: ${ids.map((x) => x.expediente).join(', ')}`);
    })();
    db.pragma('foreign_keys = ON');
    if (ids.length) {
      registrar({ usuario: 'sistema', accion: 'Borrado de paciente de prueba', detalle: `Registro(s) ${ids.map((x) => x.expediente).join(', ')} y toda su información clínica, por instrucción del responsable` });
      console.log(`Mantenimiento ${CLAVE}: ${ids.length} paciente(s) eliminados`);
    }
  }
}

module.exports = { db, registrar, verificarBitacora, sha, DATA_DIR };
