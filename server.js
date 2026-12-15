// Servidor del expediente clínico: API con sesiones, roles, firma de notas y bitácora.
require('dotenv').config({ quiet: true });
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const session = require('express-session');
const SqliteStore = require('better-sqlite3-session-store')(session);
const bcrypt = require('bcryptjs');
const helmet = require('helmet');
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const multer = require('multer');
const { authenticator } = require('otplib');
const QRCode = require('qrcode');
const { db, registrar, verificarBitacora, sha, DATA_DIR } = require('./db');

const PORT = Number(process.env.PORT || 3000);
const PROD = process.env.NODE_ENV === 'production';
const HOSPITAL = process.env.HOSPITAL_NOMBRE || 'Hospital de Especialidades Médicas Ahualulco';
const MIN_PASS = Math.max(1, Number(process.env.PASSWORD_MINIMO || 2));

// Secreto de sesión: del entorno o generado una vez y guardado en la carpeta de datos.
let SECRET = process.env.SESSION_SECRET;
if (!SECRET) {
  const f = path.join(DATA_DIR, '.secreto_sesion');
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(48).toString('hex'), { mode: 0o600 });
  SECRET = fs.readFileSync(f, 'utf8');
}

const app = express();
if (PROD) app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      'default-src': ["'self'"],
      'script-src': ["'self'"],
      'style-src': ["'self'", 'https://fonts.googleapis.com'],
      'font-src': ["'self'", 'https://fonts.gstatic.com'],
      'img-src': ["'self'", 'data:', 'blob:', 'https://images.unsplash.com'],
      'frame-ancestors': ["'none'"],
      'upgrade-insecure-requests': PROD ? [] : null,
    },
  },
  crossOriginEmbedderPolicy: false,
}));
app.use(express.json({ limit: '200kb' }));
app.use(session({
  name: 'exp.sid',
  secret: SECRET,
  store: new SqliteStore({ client: db, expired: { clear: true, intervalMs: 15 * 60 * 1000 } }),
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: { httpOnly: true, sameSite: 'strict', secure: PROD, maxAge: 30 * 60 * 1000 },
}));
// HTML, JS y CSS se revalidan siempre (así cada actualización se ve al instante); las imágenes se guardan un día.
app.use(express.static(path.join(__dirname, 'public'), {
  index: 'index.html',
  setHeaders: (res, f) => res.setHeader('Cache-Control', /\.(png|jpe?g|webp)$/.test(f) ? 'public, max-age=86400' : 'no-cache'),
}));

// ---------- utilidades ----------
const q = {
  usuarioPorId: db.prepare('SELECT * FROM usuarios WHERE id = ?'),
  usuarioPorNombre: db.prepare('SELECT * FROM usuarios WHERE usuario = ?'),
  paciente: db.prepare('SELECT * FROM pacientes WHERE id = ?'),
};
const ahora = () => new Date().toISOString();
const err = (res, code, msg) => res.status(code).json({ error: msg });
const txt = (v, max = 4000) => (v == null ? null : String(v).trim().slice(0, max) || null);
const ip = (req) => req.ip;
const PERFIL = ['profesion', 'universidad', 'cedula', 'cedula_esp', 'reg_ssa', 'telefono', 'domicilio', 'correo'];
const perfil = (u) => Object.fromEntries(['nombre', 'especialidad', ...PERFIL].map((k) => [k, u?.[k] ?? null]));
const publico = (u) => u && ({
  id: u.id, usuario: u.usuario, nombre: u.nombre, rol: u.rol, especialidad: u.especialidad, cedula: u.cedula,
  profesion: u.profesion, universidad: u.universidad, cedula_esp: u.cedula_esp, reg_ssa: u.reg_ssa, telefono: u.telefono, domicilio: u.domicilio, correo: u.correo,
  activo: !!u.activo, cambiar_password: !!u.cambiar_password, totp_activo: !!u.totp_activo,
  bloqueado: !!(u.bloqueado_hasta && u.bloqueado_hasta > Date.now()),
});
const log = (req, accion, paciente_id, detalle) => registrar({
  usuario_id: req.user?.id, usuario: req.user?.usuario, ip: ip(req), paciente_id, accion, detalle,
});

const CLINICO = ['medico', 'enfermeria'];
function auth(req, res, next) {
  const u = req.session.uid && q.usuarioPorId.get(req.session.uid);
  if (!u || !u.activo) { req.session.destroy?.(() => {}); return err(res, 401, 'Sesión expirada. Vuelve a iniciar sesión.'); }
  req.user = u;
  if (req.method !== 'GET' && req.get('x-csrf') !== req.session.csrf) return err(res, 403, 'Solicitud no válida. Recarga la página.');
  if (u.cambiar_password && !req.path.startsWith('/api/me') && req.path !== '/api/logout') return err(res, 403, 'Debes cambiar tu contraseña primero.');
  next();
}
const rol = (...roles) => (req, res, next) => (roles.includes(req.user.rol) ? next() : err(res, 403, 'Tu perfil no tiene permiso para esta acción.'));
function puedeEscribir(u, p) {
  if (!p || u.rol !== 'medico') return true;
  return !p.tratante_id || p.tratante_id === u.id;
}
function escritura(req, res, next) {
  if (!puedeEscribir(req.user, req.pac)) return err(res, 403, 'Este paciente es de otro médico: solo puedes consultarlo. Pide a recepción que te asigne como tratante.');
  next();
}
const pacienteDe = (id) => q.paciente.get(Number(id));
function pacienteOk(req, res, next) {
  const p = q.paciente.get(Number(req.params.id));
  if (!p) return err(res, 404, 'Paciente no encontrado');
  req.pac = p; next();
}
async function confirmaPassword(req, res) {
  const ok = req.body?.password && await bcrypt.compare(String(req.body.password), req.user.hash);
  if (!ok) { err(res, 401, 'Contraseña incorrecta. La firma requiere tu contraseña.'); return false; }
  return true;
}

// ---------- configuración pública ----------
app.get('/api/config', (req, res) => res.json({ hospital: HOSPITAL, min_password: MIN_PASS }));

// ---------- sesión ----------
const limiteLogin = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false, skipSuccessfulRequests: true,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip)}|${String(req.body?.usuario || '').toLowerCase()}`,
  message: { error: 'Demasiados intentos. Espera 15 minutos.' } });

app.post('/api/login', limiteLogin, async (req, res) => {
  const usuario = txt(req.body?.usuario, 60)?.toLowerCase();
  const password = String(req.body?.password || '');
  const u = usuario && q.usuarioPorNombre.get(usuario);
  const falla = (msg = 'Usuario o contraseña incorrectos') => {
    registrar({ usuario: usuario || '?', ip: ip(req), accion: 'Inicio de sesión fallido' });
    return err(res, 401, msg);
  };
  if (!u || !u.activo) { await bcrypt.compare(password, '$2a$12$abcdefghijklmnopqrstuuJ7I6zZbGx1J7cUbvWq0Ijdd7m9yWm'); return falla(); }
  if (u.bloqueado_hasta && u.bloqueado_hasta > Date.now()) return err(res, 423, 'Cuenta bloqueada temporalmente por intentos fallidos. Intenta en 15 minutos o pide al administrador que la desbloquee.');
  if (!(await bcrypt.compare(password, u.hash))) {
    const n = u.intentos + 1;
    db.prepare('UPDATE usuarios SET intentos = ?, bloqueado_hasta = ? WHERE id = ?').run(n >= 5 ? 0 : n, n >= 5 ? Date.now() + 15 * 60 * 1000 : null, u.id);
    return falla();
  }
  if (u.totp_activo) {
    const code = txt(req.body?.codigo, 10);
    if (!code) return res.json({ requiere_codigo: true });
    if (!authenticator.check(code, u.totp_secreto)) return falla('Código de verificación incorrecto');
  }
  db.prepare('UPDATE usuarios SET intentos = 0, bloqueado_hasta = NULL WHERE id = ?').run(u.id);
  req.session.regenerate((e) => {
    if (e) return err(res, 500, 'No se pudo iniciar sesión');
    req.session.uid = u.id;
    req.session.csrf = crypto.randomBytes(24).toString('hex');
    registrar({ usuario_id: u.id, usuario: u.usuario, ip: ip(req), accion: 'Inicio de sesión' });
    res.json({ ok: true });
  });
});

app.post('/api/logout', auth, (req, res) => {
  log(req, 'Cierre de sesión');
  req.session.destroy(() => res.clearCookie('exp.sid').json({ ok: true }));
});

app.get('/api/me', auth, (req, res) => res.json({ ...publico(req.user), csrf: req.session.csrf, hospital: HOSPITAL }));

app.post('/api/me/password', auth, async (req, res) => {
  const { actual, nueva } = req.body || {};
  if (!(await bcrypt.compare(String(actual || ''), req.user.hash))) return err(res, 401, 'La contraseña actual no es correcta');
  if (!nueva || String(nueva).length < MIN_PASS) return err(res, 400, `La contraseña nueva debe tener al menos ${MIN_PASS} caracteres`);
  if (String(nueva) === String(actual)) return err(res, 400, 'La contraseña nueva debe ser distinta');
  db.prepare('UPDATE usuarios SET hash = ?, cambiar_password = 0 WHERE id = ?').run(await bcrypt.hash(String(nueva), 12), req.user.id);
  log(req, 'Cambió su contraseña');
  res.json({ ok: true });
});

app.put('/api/me/nombre', auth, (req, res) => {
  const n = txt(req.body?.nombre, 120);
  if (!n || n.length < 3) return err(res, 400, 'Escribe tu nombre completo');
  db.prepare('UPDATE usuarios SET nombre = ? WHERE id = ?').run(n, req.user.id);
  log(req, 'Cambió su nombre', null, `${req.user.nombre} → ${n}`);
  res.json({ ok: true });
});

// Cambiar el nombre de usuario con el que se entra. Pide la contraseña actual.
app.put('/api/me/usuario', auth, async (req, res) => {
  const nuevo = String(req.body?.usuario || '').trim().toLowerCase();
  if (!/^[a-z0-9ñ._-]{2,30}$/.test(nuevo)) return err(res, 400, 'Usa de 2 a 30 caracteres: letras, números, punto, guion o guion bajo, sin espacios');
  if (!(await bcrypt.compare(String(req.body?.password || ''), req.user.hash))) return err(res, 401, 'La contraseña no es correcta');
  if (nuevo === req.user.usuario) return res.json({ ok: true, usuario: nuevo });
  const otro = q.usuarioPorNombre.get(nuevo);
  if (otro) return err(res, 409, 'Ese nombre de usuario ya lo tiene otra persona');
  db.prepare('UPDATE usuarios SET usuario = ? WHERE id = ?').run(nuevo, req.user.id);
  log(req, 'Cambió su nombre de usuario', null, `${req.user.usuario} → ${nuevo}`);
  res.json({ ok: true, usuario: nuevo });
});

app.put('/api/me/perfil', auth, rol('medico'), (req, res) => {
  const b = req.body || {};
  db.prepare('UPDATE usuarios SET profesion=?, universidad=?, cedula=?, cedula_esp=?, reg_ssa=?, telefono=?, domicilio=?, correo=? WHERE id=?')
    .run(txt(b.profesion, 80), txt(b.universidad, 160), txt(b.cedula, 20), txt(b.cedula_esp, 20), txt(b.reg_ssa, 30), txt(b.telefono, 30), txt(b.domicilio, 200), txt(b.correo, 120), req.user.id);
  log(req, 'Actualizó sus datos profesionales');
  res.json({ ok: true });
});

app.post('/api/me/totp/preparar', auth, async (req, res) => {
  const secreto = authenticator.generateSecret();
  db.prepare('UPDATE usuarios SET totp_secreto = ?, totp_activo = 0 WHERE id = ?').run(secreto, req.user.id);
  const qr = await QRCode.toDataURL(authenticator.keyuri(req.user.usuario, HOSPITAL, secreto));
  res.json({ qr, secreto });
});
app.post('/api/me/totp/activar', auth, (req, res) => {
  const u = q.usuarioPorId.get(req.user.id);
  if (!u.totp_secreto || !authenticator.check(String(req.body?.codigo || ''), u.totp_secreto)) return err(res, 400, 'Código incorrecto');
  db.prepare('UPDATE usuarios SET totp_activo = 1 WHERE id = ?').run(u.id);
  log(req, 'Activó verificación en dos pasos');
  res.json({ ok: true });
});
app.post('/api/me/totp/desactivar', auth, async (req, res) => {
  if (!(await confirmaPassword(req, res))) return;
  db.prepare('UPDATE usuarios SET totp_activo = 0, totp_secreto = NULL WHERE id = ?').run(req.user.id);
  log(req, 'Desactivó verificación en dos pasos');
  res.json({ ok: true });
});

// ---------- catálogos ----------
app.get('/api/medicos', auth, (req, res) => {
  res.json(db.prepare("SELECT id, nombre, especialidad FROM usuarios WHERE rol = 'medico' AND activo = 1 ORDER BY nombre").all());
});

// ---------- pacientes ----------
const AREAS = ['Urgencias', 'Hospitalización', 'Terapia intensiva', 'Quirófano', 'Consulta externa', 'Alta'];

app.get('/api/pacientes', auth, (req, res) => {
  const busca = `%${txt(req.query.q, 80) || ''}%`;
  const area = txt(req.query.area, 40);
  const filas = db.prepare(`
    SELECT p.id, p.expediente, p.nombre, p.apellidos, p.nacimiento, p.sexo, p.area, p.cama, p.especialidad, p.tratante_id,
           u.nombre AS tratante,
           (SELECT COUNT(*) FROM alergias a WHERE a.paciente_id = p.id AND a.activa = 1) AS n_alergias,
           (SELECT group_concat(d.cie10 || ' ' || d.descripcion, ' · ') FROM diagnosticos d WHERE d.paciente_id = p.id AND d.activo = 1) AS dx,
           (SELECT MAX(n.creada) FROM notas n WHERE n.paciente_id = p.id AND n.estado = 'firmada') AS ultima_nota
    FROM pacientes p LEFT JOIN usuarios u ON u.id = p.tratante_id
    WHERE (p.nombre || ' ' || p.apellidos || ' ' || p.expediente || ' ' || IFNULL(p.curp,'')) LIKE ?
      AND (? IS NULL OR p.area = ?)
      AND (? IS NULL OR p.tratante_id = ?)
    ORDER BY CASE p.area WHEN 'Urgencias' THEN 0 WHEN 'Terapia intensiva' THEN 1 WHEN 'Quirófano' THEN 2 WHEN 'Hospitalización' THEN 3 WHEN 'Consulta externa' THEN 4 ELSE 5 END, p.apellidos
    LIMIT 300`).all(busca, area, area, ...(req.query.mios === '1' ? [req.user.id, req.user.id] : [null, null]));
  if (req.user.rol === 'admin') return err(res, 403, 'El administrador no tiene acceso a expedientes.');
  res.json(filas);
});

const CURP_RE = /^[A-Z][AEIOUX][A-Z]{2}\d{6}[HMX][A-Z]{2}[B-DF-HJ-NP-TV-ZÑ]{3}[A-Z\d]\d$/;
// Otro paciente con la misma CURP (no se permiten duplicados).
function curpRepetida(curp, id = 0) {
  return curp ? db.prepare('SELECT expediente, nombre, apellidos FROM pacientes WHERE curp = ? AND id <> ?').get(curp, id) : null;
}
const msgCurp = (o) => `Ya existe un paciente con esa CURP: registro ${o.expediente} (${o.nombre} ${o.apellidos}). Búscalo por su número de registro.`;
function datosPaciente(b, parcial) {
  const d = {
    nombre: txt(b.nombre, 80), apellidos: txt(b.apellidos, 120), nacimiento: txt(b.nacimiento, 10), sexo: txt(b.sexo, 1),
    curp: txt(b.curp, 18)?.toUpperCase() ?? null, telefono: txt(b.telefono, 30), direccion: txt(b.direccion, 300),
    contacto_emergencia: txt(b.contacto_emergencia, 200), sangre: txt(b.sangre, 12),
    area: txt(b.area, 40) || 'Consulta externa', cama: txt(b.cama, 20), especialidad: txt(b.especialidad, 80),
    tratante_id: b.tratante_id ? Number(b.tratante_id) : null,
    consentimiento_privacidad: b.consentimiento_privacidad ? 1 : 0,
  };
  if (!parcial) {
    if (!d.nombre || !d.apellidos || !d.nacimiento || !['F', 'M', 'X'].includes(d.sexo)) return { error: 'Nombre, apellidos, fecha de nacimiento y sexo son obligatorios' };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.nacimiento)) return { error: 'Fecha de nacimiento no válida' };
    // Sin CURP solo si se marca explícitamente (urgencia, paciente inconsciente o sin documentos); queda pendiente.
    const sinCurp = b.sin_curp === true || b.sin_curp === 'on' || b.sin_curp === 'true';
    if (sinCurp) d.curp = null;
    else if (!d.curp) return { error: 'La CURP es obligatoria: identifica a cada paciente. Si no la tiene por ahora, marca «Sin CURP por ahora».' };
    else if (!CURP_RE.test(d.curp)) return { error: 'La CURP no es válida: deben ser 18 caracteres (ej. PEGL850101HSPRRS09)' };
  }
  if (!AREAS.includes(d.area)) return { error: 'Área no válida' };
  if (!d.consentimiento_privacidad) return { error: 'Falta registrar que el paciente aceptó el aviso de privacidad' };
  return { d };
}

app.post('/api/pacientes', auth, rol('medico', 'recepcion', 'enfermeria'), (req, res) => {
  const { d, error } = datosPaciente(req.body || {});
  if (error) return err(res, 400, error);
  if (req.user.rol === 'medico' && !d.tratante_id) d.tratante_id = req.user.id;
  const rep = curpRepetida(d.curp);
  if (rep) return err(res, 409, msgCurp(rep));
  const crear = db.transaction(() => {
    const n = db.prepare("SELECT COALESCE(MAX(CAST(expediente AS INTEGER)), 0) + 1 AS n FROM pacientes WHERE expediente GLOB '[0-9][0-9][0-9][0-9][0-9]*'").get().n;
    const exp = String(n).padStart(5, '0');
    const r = db.prepare(`INSERT INTO pacientes (expediente, nombre, apellidos, nacimiento, sexo, curp, telefono, direccion, contacto_emergencia, sangre, area, cama, especialidad, tratante_id, consentimiento_privacidad)
      VALUES (@exp, @nombre, @apellidos, @nacimiento, @sexo, @curp, @telefono, @direccion, @contacto_emergencia, @sangre, @area, @cama, @especialidad, @tratante_id, @consentimiento_privacidad)`)
      .run({ ...d, exp });
    return { id: Number(r.lastInsertRowid), expediente: exp };
  });
  const p = crear();
  log(req, 'Creó expediente', p.id, 'Registro ' + p.expediente);
  res.json(p);
});

// Borrador de la historia clínica (sin firma): se guarda y se recupera; al firmar se descarta.
app.put('/api/pacientes/:id/borradores/:tipo', auth, rol('medico'), pacienteOk, escritura, (req, res) => {
  if (req.params.tipo !== 'historia') return err(res, 400, 'Tipo de borrador no válido');
  const datos = JSON.stringify(req.body?.datos ?? {});
  if (datos.length > 200000) return err(res, 400, 'El borrador es demasiado grande');
  db.prepare(`INSERT INTO borradores_doc (usuario_id, paciente_id, tipo, datos, actualizado) VALUES (?,?,?,?,?)
    ON CONFLICT(usuario_id, paciente_id, tipo) DO UPDATE SET datos = excluded.datos, actualizado = excluded.actualizado`).run(req.user.id, req.pac.id, 'historia', datos, ahora());
  log(req, 'Guardó borrador de historia clínica', req.pac.id);
  res.json({ ok: true });
});
app.delete('/api/pacientes/:id/borradores/:tipo', auth, rol('medico'), pacienteOk, (req, res) => {
  db.prepare('DELETE FROM borradores_doc WHERE usuario_id = ? AND paciente_id = ? AND tipo = ?').run(req.user.id, req.pac.id, String(req.params.tipo));
  res.json({ ok: true });
});

// ---------- hojas del expediente: admisión, consentimientos e intervención quirúrgica ----------
const FORMATOS_EXP = { admision: ['medico', 'enfermeria', 'recepcion'], consentimiento: ['medico'], transfusion: ['medico'], quirurgica: ['medico'] };
app.post('/api/pacientes/:id/formatos', auth, pacienteOk, async (req, res) => {
  const tipo = String(req.body?.tipo || ''), roles = FORMATOS_EXP[tipo];
  if (!roles) return err(res, 400, 'Formato no válido');
  if (!roles.includes(req.user.rol)) return err(res, 403, 'Tu perfil no puede llenar este formato');
  if (req.user.rol === 'medico' && !puedeEscribir(req.user, req.pac)) return err(res, 403, 'Este paciente es de otro médico: solo puedes consultarlo');
  const d = req.body?.datos;
  if (!d || typeof d !== 'object') return err(res, 400, 'Faltan los datos del formato');
  // Solo texto: cada valor se recorta; las tablas no se usan en estos formatos.
  const datos = Object.fromEntries(Object.entries(d).slice(0, 80).map(([k, v]) => [String(k).slice(0, 40), Array.isArray(v) ? v.slice(0, 10).map((x) => txt(x, 200) || '') : txt(v, 4000) || '']));
  if (!(await confirmaPassword(req, res))) return;
  const folio = db.prepare('SELECT COALESCE(MAX(folio), 0) + 1 AS n FROM formatos WHERE tipo = ?').get(tipo).n;
  const fecha = ahora(), pf = JSON.stringify(perfil(req.user)), js = JSON.stringify(datos);
  const sello = sha([req.pac.id, tipo, folio, js, req.user.id, fecha, pf].join('|'));
  const r = db.prepare('INSERT INTO formatos (paciente_id, tipo, folio, datos, autor_id, perfil, fecha, sello) VALUES (?,?,?,?,?,?,?,?)').run(req.pac.id, tipo, folio, js, req.user.id, pf, fecha, sello);
  log(req, 'Firmó formato', req.pac.id, `${tipo} folio ${folio}`);
  res.json({ ok: true, id: Number(r.lastInsertRowid), folio });
});

// Hoja frontal: datos de ingreso, médicos, diagnósticos comprobados y procedimientos. Cada cambio queda en la bitácora.
app.put('/api/pacientes/:id/hoja-frontal', auth, rol('medico', 'enfermeria'), pacienteOk, escritura, (req, res) => {
  const b = req.body || {}, t = (v, n = 200) => txt(v, n) || '';
  const lista = (arr, ks, max) => (Array.isArray(arr) ? arr : []).slice(0, max).map((o) => Object.fromEntries(ks.map((k) => [k, t(o?.[k])]))).filter((o) => Object.values(o).some(Boolean));
  const fecha = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? v : '');
  const hf = { ingreso: fecha(b.ingreso), egreso: fecha(b.egreso), causa: t(b.causa, 300), resp: t(b.resp), clave: t(b.clave, 40), tipo: t(b.tipo, 40), via: t(b.via, 60), staff: t(b.staff, 20), local: t(b.local, 20), legal: t(b.legal, 5),
    consultantes: lista(b.consultantes, ['n', 'c'], 4), dx: lista(b.dx, ['d', 'c'], 8), proc: lista(b.proc, ['d', 'c'], 8) };
  db.prepare('UPDATE pacientes SET hoja_frontal = ?, actualizado = ? WHERE id = ?').run(JSON.stringify(hf), ahora(), req.pac.id);
  log(req, 'Actualizó la hoja frontal', req.pac.id);
  res.json({ ok: true });
});

app.put('/api/pacientes/:id', auth, rol('medico', 'recepcion', 'enfermeria'), pacienteOk, escritura, (req, res) => {
  const { d, error } = datosPaciente({ ...req.pac, ...req.body, consentimiento_privacidad: req.body?.consentimiento_privacidad ?? req.pac.consentimiento_privacidad }, false);
  if (error) return err(res, 400, error);
  const rep = curpRepetida(d.curp, req.pac.id);
  if (rep) return err(res, 409, msgCurp(rep));
  db.prepare(`UPDATE pacientes SET nombre=@nombre, apellidos=@apellidos, nacimiento=@nacimiento, sexo=@sexo, curp=@curp, telefono=@telefono,
    direccion=@direccion, contacto_emergencia=@contacto_emergencia, sangre=@sangre, area=@area, cama=@cama, especialidad=@especialidad,
    tratante_id=@tratante_id, consentimiento_privacidad=@consentimiento_privacidad, actualizado=@act WHERE id=@id`)
    .run({ ...d, act: ahora(), id: req.pac.id });
  const cambios = Object.keys(d).filter((k) => String(d[k] ?? '') !== String(req.pac[k] ?? '')).join(', ');
  log(req, 'Actualizó datos del paciente', req.pac.id, cambios || 'sin cambios');
  res.json({ ok: true });
});

app.get('/api/pacientes/:id', auth, pacienteOk, (req, res) => {
  const p = req.pac, r = req.user.rol;
  if (r === 'admin') return err(res, 403, 'El administrador no tiene acceso a expedientes.');
  const tratante = p.tratante_id ? q.usuarioPorId.get(p.tratante_id) : null;
  const base = {
    tratante_cedula: tratante?.cedula || null,
    id: p.id, expediente: p.expediente, creado: p.creado, nombre: p.nombre, apellidos: p.apellidos, nacimiento: p.nacimiento, sexo: p.sexo,
    curp: p.curp, telefono: p.telefono, direccion: p.direccion, contacto_emergencia: p.contacto_emergencia, sangre: p.sangre,
    area: p.area, cama: p.cama, especialidad: p.especialidad, tratante_id: p.tratante_id, tratante: tratante?.nombre || null,
    consentimiento_privacidad: !!p.consentimiento_privacidad, puede_editar: puedeEscribir(req.user, p),
  };
  if (req.query.refresco !== '1') log(req, 'Abrió el expediente', p.id);
  const formatos = db.prepare(`SELECT f.id, f.tipo, f.folio, f.datos, f.fecha, f.sello, f.perfil, f.autor_id, u.nombre AS autor FROM formatos f JOIN usuarios u ON u.id = f.autor_id WHERE f.paciente_id = ? ORDER BY f.id`).all(p.id)
    .map((f) => ({ ...f, datos: JSON.parse(f.datos), perfil: f.perfil ? JSON.parse(f.perfil) : null }));
  if (r === 'recepcion') return res.json({ ...base, clinico: false, formatos: formatos.filter((f) => f.tipo === 'admision') });
  const notas = db.prepare(`SELECT n.*, u.nombre AS autor, u.cedula, u.universidad, u.profesion, u.cedula_esp, u.reg_ssa, u.telefono, u.domicilio, u.correo, u.especialidad AS esp_autor FROM notas n JOIN usuarios u ON u.id = n.autor_id
    WHERE n.paciente_id = ? AND (n.estado = 'firmada' OR n.autor_id = ?) ORDER BY COALESCE(n.firmada, n.creada) DESC`).all(p.id, req.user.id);
  const adendas = db.prepare(`SELECT a.*, u.nombre AS autor FROM adendas a JOIN usuarios u ON u.id = a.autor_id
    WHERE a.nota_id IN (SELECT id FROM notas WHERE paciente_id = ?) ORDER BY a.fecha`).all(p.id);
  for (const n of notas) n.adendas = adendas.filter((a) => a.nota_id === n.id);
  const recetas = db.prepare(`SELECT r.*, u.nombre AS medico, u.cedula, u.especialidad FROM recetas r JOIN usuarios u ON u.id = r.medico_id
    WHERE r.paciente_id = ? ORDER BY r.fecha DESC`).all(p.id);
  const items = db.prepare('SELECT * FROM receta_items WHERE receta_id = ?');
  for (const x of recetas) x.items = items.all(x.id);
  res.json({
    ...base, clinico: true,
    hoja_frontal: p.hoja_frontal ? JSON.parse(p.hoja_frontal) : null,
    borradores: Object.fromEntries(db.prepare('SELECT tipo, datos, actualizado FROM borradores_doc WHERE usuario_id = ? AND paciente_id = ?').all(req.user.id, p.id).map((b) => [b.tipo, { datos: JSON.parse(b.datos), actualizado: b.actualizado }])),
    formatos,
    historia: { heredofamiliares: p.hc_heredofamiliares, patologicos: p.hc_patologicos, no_patologicos: p.hc_no_patologicos, gineco: p.hc_gineco, padecimiento: p.hc_padecimiento },
    alergias: db.prepare(`SELECT a.*, u.nombre AS registro FROM alergias a JOIN usuarios u ON u.id = a.registro_id WHERE paciente_id = ? AND activa = 1 ORDER BY fecha`).all(p.id),
    diagnosticos: db.prepare(`SELECT d.*, u.nombre AS registro FROM diagnosticos d JOIN usuarios u ON u.id = d.registro_id WHERE paciente_id = ? ORDER BY activo DESC, fecha DESC`).all(p.id),
    signos: db.prepare(`SELECT s.*, u.nombre AS registro FROM signos s JOIN usuarios u ON u.id = s.registro_id WHERE paciente_id = ? ORDER BY fecha DESC LIMIT 100`).all(p.id),
    estudios: db.prepare(`SELECT e.id, e.tipo, e.nombre, e.resultado, e.estado, e.fecha, e.archivo_nombre, (e.archivo IS NOT NULL) AS tiene_archivo, u.nombre AS registro
      FROM estudios e JOIN usuarios u ON u.id = e.registro_id WHERE paciente_id = ? ORDER BY fecha DESC`).all(p.id),
    notas, recetas,
    opiniones: db.prepare(`SELECT o.id, o.texto, o.fecha, o.perfil, o.sello, o.autor_id, u.nombre AS autor, u.especialidad FROM opiniones o JOIN usuarios u ON u.id = o.autor_id WHERE o.paciente_id = ? ORDER BY o.id`).all(p.id)
      .map((o) => ({ ...o, perfil: o.perfil ? JSON.parse(o.perfil) : null })),
    solicitudes: db.prepare(`SELECT s.*, d.nombre AS de_nombre, para.nombre AS para_nombre, para.cedula AS para_cedula, para.universidad AS para_universidad, para.profesion AS para_profesion
      FROM solicitudes s JOIN usuarios d ON d.id = s.de_id JOIN usuarios para ON para.id = s.para_id WHERE s.paciente_id = ? ORDER BY s.id DESC`).all(p.id),
    atenciones: (() => {
      const at = db.prepare(`SELECT a.*, u.nombre AS medico FROM atenciones a JOIN usuarios u ON u.id = a.medico_id WHERE a.paciente_id = ? ORDER BY a.folio DESC`).all(p.id);
      const docs = db.prepare('SELECT id, tipo, datos, fecha FROM documentos WHERE atencion_id = ? ORDER BY id');
      for (const a of at) { a.signos = JSON.parse(a.signos || '{}'); a.documentos = docs.all(a.id).map((d) => ({ ...d, datos: JSON.parse(d.datos) })); }
      return at;
    })(),
  });
});

app.post('/api/pacientes/:id/consulta-completa', auth, rol(...CLINICO), pacienteOk, (req, res) => {
  log(req, 'Consultó el expediente completo', req.pac.id);
  res.json({ ok: true });
});

app.put('/api/pacientes/:id/historia', auth, rol('medico'), pacienteOk, (req, res) => {
  return err(res, 410, 'La historia clínica ahora se firma. Usa "Firmar historia clínica".');
  const b = req.body || {};
  db.prepare(`UPDATE pacientes SET hc_heredofamiliares=?, hc_patologicos=?, hc_no_patologicos=?, hc_gineco=?, hc_padecimiento=?, actualizado=? WHERE id=?`)
    .run(txt(b.heredofamiliares), txt(b.patologicos), txt(b.no_patologicos), txt(b.gineco), txt(b.padecimiento), ahora(), req.pac.id);
  log(req, 'Actualizó historia clínica', req.pac.id);
  res.json({ ok: true });
});

app.post('/api/pacientes/:id/alergias', auth, rol(...CLINICO), pacienteOk, escritura, (req, res) => {
  const s = txt(req.body?.sustancia, 120);
  if (!s) return err(res, 400, 'Indica la sustancia');
  db.prepare('INSERT INTO alergias (paciente_id, sustancia, reaccion, registro_id) VALUES (?,?,?,?)').run(req.pac.id, s, txt(req.body?.reaccion, 200), req.user.id);
  log(req, 'Registró alergia', req.pac.id, s);
  res.json({ ok: true });
});
app.post('/api/alergias/:aid/descartar', auth, rol('medico'), (req, res) => {
  const a = db.prepare('SELECT * FROM alergias WHERE id = ?').get(Number(req.params.aid));
  if (!a) return err(res, 404, 'No encontrada');
  if (!puedeEscribir(req.user, pacienteDe(a.paciente_id))) return err(res, 403, 'Este paciente es de otro médico: solo puedes consultarlo.');
  db.prepare('UPDATE alergias SET activa = 0 WHERE id = ?').run(a.id);
  log(req, 'Descartó alergia', a.paciente_id, `${a.sustancia}: ${txt(req.body?.motivo, 200) || 'sin motivo'}`);
  res.json({ ok: true });
});

app.post('/api/pacientes/:id/diagnosticos', auth, rol('medico'), pacienteOk, escritura, (req, res) => {
  const c = txt(req.body?.cie10, 10)?.toUpperCase(), d = txt(req.body?.descripcion, 200);
  if (!c || !d) return err(res, 400, 'Código CIE-10 y descripción son obligatorios');
  db.prepare('INSERT INTO diagnosticos (paciente_id, cie10, descripcion, registro_id) VALUES (?,?,?,?)').run(req.pac.id, c, d, req.user.id);
  log(req, 'Agregó diagnóstico', req.pac.id, `${c} ${d}`);
  res.json({ ok: true });
});
app.post('/api/diagnosticos/:did/resolver', auth, rol('medico'), (req, res) => {
  const d = db.prepare('SELECT * FROM diagnosticos WHERE id = ?').get(Number(req.params.did));
  if (!d) return err(res, 404, 'No encontrado');
  if (!puedeEscribir(req.user, pacienteDe(d.paciente_id))) return err(res, 403, 'Este paciente es de otro médico: solo puedes consultarlo.');
  db.prepare('UPDATE diagnosticos SET activo = 0 WHERE id = ?').run(d.id);
  log(req, 'Marcó diagnóstico como resuelto', d.paciente_id, `${d.cie10} ${d.descripcion}`);
  res.json({ ok: true });
});

// ---------- notas médicas (NOM-004) ----------
const TIPOS_NOTA = ['Historia clínica', 'Nota de seguimiento', 'Nota de urgencias', 'Nota de ingreso', 'Nota de evolución', 'Nota de interconsulta', 'Nota de referencia/traslado',
  'Nota preoperatoria', 'Nota preanestésica', 'Nota postanestésica', 'Nota postoperatoria', 'Nota de egreso', 'Nota de consulta externa'];
const NOM004 = require('./public/nom004.js');
// El sello incluye los apartados NOM-004 cuando existen (las notas anteriores conservan su sello original).
const selloNota = (n) => sha([n.id, n.paciente_id, n.autor_id, n.tipo, n.subjetivo, n.objetivo, n.diagnostico, n.plan, n.pronostico, n.firmada].concat(n.campos ? [n.campos] : []).join('|'));

function camposNota(b) {
  const n = { tipo: txt(b.tipo, 60), subjetivo: txt(b.subjetivo), objetivo: txt(b.objetivo), diagnostico: txt(b.diagnostico, 1000), plan: txt(b.plan), pronostico: txt(b.pronostico, 300), campos: null };
  if (!TIPOS_NOTA.includes(n.tipo)) return { error: 'Tipo de nota no válido' };
  const def = NOM004.NOTAS[n.tipo];
  if (def && b.campos && typeof b.campos === 'object') {
    const c = {};
    for (const [k, , t] of def.campos) {
      if (t === 'signos') { const s = b.campos.signos || {}; c.signos = Object.fromEntries(NOM004.SIGNOS.map(([x]) => [x, txt(s[x], 20) || ''])); }
      else if (t === 'meds') {
        const l = (Array.isArray(b.campos[k + '_meds']) ? b.campos[k + '_meds'] : []).slice(0, 15).map((x) => ({ m: txt(x?.m, 200) || '', d: txt(x?.d, 200) || '', du: txt(x?.du, 80) || '' })).filter((x) => x.m);
        c[k + '_meds'] = l; c[k] = NOM004.medsTexto(l) || txt(b.campos[k], 6000) || '';
      } else c[k] = txt(b.campos[k], 6000) || '';
    }
    const sv = c.signos ? NOM004.SIGNOS.filter(([x]) => c.signos[x]).map(([x, l]) => `${l} ${c.signos[x]}`).join(', ') : '';
    // Columnas generales (resúmenes, búsquedas): se derivan de los apartados.
    n.subjetivo = c.seguimiento || c.interrogatorio || c.evolucion || c.motivo || c.resumen || c.valoracion || c.dx_preop || c.estado_egreso || '';
    n.objetivo = [c.exploracion, sv].filter(Boolean).join('\n');
    n.diagnostico = c.diagnostico || '';
    n.plan = c.tratamiento || c.plan || c.plan_qx || c.plan_anestesico || c.terapeutica || c.sugerencias || '';
    n.pronostico = c.pronostico || '';
    n.campos = JSON.stringify(c);
  }
  return { n };
}
// Requisitos para firmar: los apartados obligatorios de la NOM-004 para ese tipo de nota.
function faltaParaFirmar(n) {
  if (n.campos) { const f = NOM004.faltantes(n.tipo, JSON.parse(n.campos)); return f.length ? 'Para firmar (NOM-004) falta: ' + f.join('; ') : ''; }
  return !n.diagnostico || !n.plan ? 'Para firmar, la nota necesita al menos diagnóstico y plan' : '';
}

// ---------- opiniones de otros médicos sobre el caso ----------
// Cualquier médico puede opinar sobre cualquier paciente (aunque no sea el tratante). Se firma con su
// contraseña al guardar y queda fija; el sello encadena cada opinión con la anterior del mismo paciente.
app.post('/api/pacientes/:id/opiniones', auth, rol('medico'), pacienteOk, async (req, res) => {
  const texto = txt(req.body?.texto, 8000);
  if (!texto || texto.length < 3) return err(res, 400, 'Escribe tu nota de seguimiento');
  if (!(await confirmaPassword(req, res))) return;
  const fecha = ahora(), pf = JSON.stringify(perfil(req.user));
  const previo = db.prepare('SELECT sello FROM opiniones WHERE paciente_id = ? ORDER BY id DESC LIMIT 1').get(req.pac.id)?.sello || '';
  const sello = sha([previo, req.pac.id, req.user.id, texto, fecha, pf].join('|'));
  const r = db.prepare('INSERT INTO opiniones (paciente_id, autor_id, texto, fecha, perfil, sello) VALUES (?,?,?,?,?,?)').run(req.pac.id, req.user.id, texto, fecha, pf, sello);
  log(req, 'Firmó nota de seguimiento', req.pac.id, `Nota de seguimiento #${r.lastInsertRowid}`);
  res.json({ ok: true, id: Number(r.lastInsertRowid), sello });
});
// Verifica que ninguna opinión del paciente se haya alterado (recalcula la cadena completa).
app.get('/api/pacientes/:id/opiniones/verificar', auth, pacienteOk, (req, res) => {
  let previo = '', ok = true;
  for (const o of db.prepare('SELECT * FROM opiniones WHERE paciente_id = ? ORDER BY id').all(req.pac.id)) {
    if (sha([previo, o.paciente_id, o.autor_id, o.texto, o.fecha, o.perfil].join('|')) !== o.sello) { ok = false; break; }
    previo = o.sello;
  }
  res.json({ ok });
});

// Cualquier médico del hospital puede escribir y firmar notas en cualquier paciente (no solo el tratante).
app.post('/api/pacientes/:id/notas', auth, rol('medico'), pacienteOk, async (req, res) => {
  const { n, error } = camposNota(req.body || {});
  if (error) return err(res, 400, error);
  const firmarYa = !!req.body?.firmar;
  if (firmarYa) {
    const falta = faltaParaFirmar(n);
    if (falta) return err(res, 400, falta);
    if (!(await confirmaPassword(req, res))) return;
  }
  const r = db.prepare(`INSERT INTO notas (paciente_id, tipo, autor_id, especialidad, subjetivo, objetivo, diagnostico, plan, pronostico, campos)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(req.pac.id, n.tipo, req.user.id, req.user.especialidad, n.subjetivo, n.objetivo, n.diagnostico, n.plan, n.pronostico, n.campos);
  const id = Number(r.lastInsertRowid);
  if (firmarYa) sellar(id);
  log(req, firmarYa ? 'Firmó nota' : 'Guardó borrador de nota', req.pac.id, `${n.tipo} #${id}`);
  res.json({ id });
});

function sellar(id) {
  const tx = db.transaction(() => {
    const f = ahora();
    const n = db.prepare('SELECT * FROM notas WHERE id = ?').get(id);
    const s = selloNota({ ...n, firmada: f });
    db.prepare("UPDATE notas SET estado = 'firmada', firmada = ?, sello = ? WHERE id = ? AND estado = 'borrador'").run(f, s, id);
  });
  tx();
}

app.put('/api/notas/:nid', auth, rol('medico'), (req, res) => {
  const nota = db.prepare('SELECT * FROM notas WHERE id = ?').get(Number(req.params.nid));
  if (!nota) return err(res, 404, 'Nota no encontrada');
  if (nota.autor_id !== req.user.id) return err(res, 403, 'Solo el autor puede editar su borrador');
  if (nota.estado === 'firmada') return err(res, 409, 'La nota ya está firmada. Solo puedes agregar una adenda.');
  const { n, error } = camposNota(req.body || {});
  if (error) return err(res, 400, error);
  db.prepare('UPDATE notas SET tipo=?, subjetivo=?, objetivo=?, diagnostico=?, plan=?, pronostico=?, campos=? WHERE id=?')
    .run(n.tipo, n.subjetivo, n.objetivo, n.diagnostico, n.plan, n.pronostico, n.campos, nota.id);
  log(req, 'Editó borrador de nota', nota.paciente_id, `#${nota.id}`);
  res.json({ ok: true });
});

app.post('/api/notas/:nid/firmar', auth, rol('medico'), async (req, res) => {
  const nota = db.prepare('SELECT * FROM notas WHERE id = ?').get(Number(req.params.nid));
  if (!nota) return err(res, 404, 'Nota no encontrada');
  if (nota.autor_id !== req.user.id) return err(res, 403, 'Solo el autor puede firmar su nota');
  if (nota.estado === 'firmada') return err(res, 409, 'La nota ya está firmada');
  const falta = faltaParaFirmar(nota);
  if (falta) return err(res, 400, falta);
  if (!(await confirmaPassword(req, res))) return;
  sellar(nota.id);
  log(req, 'Firmó nota', nota.paciente_id, `${nota.tipo} #${nota.id}`);
  res.json({ ok: true });
});

app.delete('/api/notas/:nid', auth, rol('medico'), (req, res) => {
  const nota = db.prepare('SELECT * FROM notas WHERE id = ?').get(Number(req.params.nid));
  if (!nota) return err(res, 404, 'Nota no encontrada');
  if (nota.autor_id !== req.user.id || nota.estado !== 'borrador') return err(res, 403, 'Solo puedes descartar tus borradores sin firmar');
  db.prepare('DELETE FROM notas WHERE id = ?').run(nota.id);
  log(req, 'Descartó borrador de nota', nota.paciente_id, `#${nota.id}`);
  res.json({ ok: true });
});

app.post('/api/notas/:nid/adendas', auth, rol('medico'), async (req, res) => {
  const nota = db.prepare('SELECT * FROM notas WHERE id = ?').get(Number(req.params.nid));
  if (!nota || nota.estado !== 'firmada') return err(res, 400, 'Solo las notas firmadas admiten adenda');
  if (!puedeEscribir(req.user, pacienteDe(nota.paciente_id))) return err(res, 403, 'Este paciente es de otro médico: solo puedes consultarlo.');
  const t = txt(req.body?.texto);
  if (!t) return err(res, 400, 'Escribe el texto de la adenda');
  if (!(await confirmaPassword(req, res))) return;
  const f = ahora();
  db.prepare('INSERT INTO adendas (nota_id, autor_id, texto, fecha, sello) VALUES (?,?,?,?,?)').run(nota.id, req.user.id, t, f, sha([nota.sello, req.user.id, t, f].join('|')));
  log(req, 'Agregó adenda', nota.paciente_id, `nota #${nota.id}`);
  res.json({ ok: true });
});

// Verifica que el contenido de una nota firmada no cambió desde la firma.
app.get('/api/notas/:nid/verificar', auth, rol(...CLINICO), (req, res) => {
  const n = db.prepare('SELECT * FROM notas WHERE id = ?').get(Number(req.params.nid));
  if (!n || n.estado !== 'firmada') return err(res, 404, 'Nota firmada no encontrada');
  res.json({ integra: selloNota(n) === n.sello, sello: n.sello });
});

// ---------- signos vitales ----------
const num = (v, min, max) => { if (v === '' || v == null) return null; const x = Number(v); return Number.isFinite(x) && x >= min && x <= max ? x : NaN; };
app.post('/api/pacientes/:id/signos', auth, rol(...CLINICO), pacienteOk, escritura, (req, res) => {
  const b = req.body || {};
  const s = { ta: txt(b.ta, 9), fc: num(b.fc, 20, 250), fr: num(b.fr, 4, 80), temp: num(b.temp, 30, 45), sat: num(b.sat, 40, 100),
    glucosa: num(b.glucosa, 10, 1500), peso: num(b.peso, 0.3, 400), talla: num(b.talla, 20, 250), dolor: num(b.dolor, 0, 10), observaciones: txt(b.observaciones, 500) };
  if (s.ta && !/^\d{2,3}\/\d{2,3}$/.test(s.ta)) return err(res, 400, 'Tensión arterial en formato 120/80');
  for (const k of ['fc', 'fr', 'temp', 'sat', 'glucosa', 'peso', 'talla', 'dolor']) if (Number.isNaN(s[k])) return err(res, 400, `Valor fuera de rango: ${k}`);
  if (!s.ta && s.fc == null && s.temp == null && s.sat == null) return err(res, 400, 'Registra al menos un signo vital');
  db.prepare(`INSERT INTO signos (paciente_id, registro_id, fecha, ta, fc, fr, temp, sat, glucosa, peso, talla, dolor, observaciones)
    VALUES (@p, @u, @f, @ta, @fc, @fr, @temp, @sat, @glucosa, @peso, @talla, @dolor, @observaciones)`).run({ ...s, p: req.pac.id, u: req.user.id, f: ahora() });
  log(req, 'Registró signos vitales', req.pac.id);
  res.json({ ok: true });
});

// ---------- estudios y archivos ----------
const TIPOS_ARCHIVO = { 'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
const subir = multer({
  storage: multer.diskStorage({
    destination: path.join(DATA_DIR, 'archivos'),
    filename: (req, f, cb) => cb(null, crypto.randomUUID() + (TIPOS_ARCHIVO[f.mimetype] || '')),
  }),
  limits: { fileSize: 15 * 1024 * 1024, files: 1 },
  fileFilter: (req, f, cb) => cb(null, !!TIPOS_ARCHIVO[f.mimetype]),
});

app.post('/api/pacientes/:id/estudios', auth, rol(...CLINICO), pacienteOk, escritura, (req, res) => {
  subir.single('archivo')(req, res, (e) => {
    if (e) return err(res, 400, e.code === 'LIMIT_FILE_SIZE' ? 'El archivo pasa de 15 MB' : 'No se pudo subir el archivo');
    const b = req.body || {};
    const tipo = ['Laboratorio', 'Imagen', 'Otro'].includes(b.tipo) ? b.tipo : 'Otro';
    const nombre = txt(b.nombre, 160);
    if (!nombre) { if (req.file) fs.unlinkSync(req.file.path); return err(res, 400, 'Indica el nombre del estudio'); }
    const estado = ['Pendiente', 'Normal', 'Alterado', 'Revisado'].includes(b.estado) ? b.estado : 'Pendiente';
    db.prepare(`INSERT INTO estudios (paciente_id, registro_id, tipo, nombre, resultado, estado, archivo, archivo_nombre, archivo_mime) VALUES (?,?,?,?,?,?,?,?,?)`)
      .run(req.pac.id, req.user.id, tipo, nombre, txt(b.resultado), estado, req.file?.filename || null, txt(req.file?.originalname, 200), req.file?.mimetype || null);
    log(req, 'Registró estudio', req.pac.id, `${tipo}: ${nombre}${req.file ? ' (con archivo)' : ''}`);
    res.json({ ok: true });
  });
});

app.get('/api/estudios/:eid/archivo', auth, rol(...CLINICO), (req, res) => {
  const e = db.prepare('SELECT * FROM estudios WHERE id = ?').get(Number(req.params.eid));
  if (!e || !e.archivo) return err(res, 404, 'Archivo no encontrado');
  log(req, 'Abrió archivo de estudio', e.paciente_id, e.nombre);
  res.setHeader('Content-Type', e.archivo_mime);
  res.setHeader('Content-Disposition', `inline; filename="estudio-${e.id}${TIPOS_ARCHIVO[e.archivo_mime] || ''}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(DATA_DIR, 'archivos', path.basename(e.archivo)));
});

// ---------- recetas ----------
app.post('/api/pacientes/:id/recetas', auth, rol('medico'), pacienteOk, escritura, async (req, res) => {
  const items = Array.isArray(req.body?.items) ? req.body.items.map((i) => ({ medicamento: txt(i.medicamento, 160), dosis: txt(i.dosis, 300), duracion: txt(i.duracion, 80) })).filter((i) => i.medicamento && i.dosis) : [];
  if (!items.length) return err(res, 400, 'Agrega al menos un medicamento con su dosis');
  if (!(await confirmaPassword(req, res))) return;
  const f = ahora(), dx = txt(req.body?.diagnostico, 300), ind = txt(req.body?.indicaciones, 2000);
  const id = db.transaction(() => {
    const r = db.prepare('INSERT INTO recetas (paciente_id, medico_id, diagnostico, indicaciones, fecha, sello) VALUES (?,?,?,?,?,?)')
      .run(req.pac.id, req.user.id, dx, ind, f, sha([req.pac.id, req.user.id, dx, ind, f, JSON.stringify(items)].join('|')));
    const ins = db.prepare('INSERT INTO receta_items (receta_id, medicamento, dosis, duracion) VALUES (?,?,?,?)');
    for (const i of items) ins.run(r.lastInsertRowid, i.medicamento, i.dosis, i.duracion);
    return Number(r.lastInsertRowid);
  })();
  log(req, 'Emitió receta', req.pac.id, `#${id}: ${items.map((i) => i.medicamento).join(', ')}`);
  res.json({ id });
});



// ---------- atenciones con folio y formatos firmados ----------
const TIPOS_ATENCION = ['Consulta', 'Revisión', 'Certificado médico', 'Curación', 'Ingreso', 'Urgencia', 'Interconsulta', 'Asesoría presupuesto', 'Otro'];
const TIPOS_DOC = ['receta', 'indicaciones', 'evolucion', 'laboratorio', 'imagen', 'interconsulta', 'historia', 'egreso'];
const FOLIO_INICIAL = Math.max(1, Number(process.env.FOLIO_INICIAL || 1));

app.post('/api/pacientes/:id/atenciones', auth, rol('medico'), pacienteOk, escritura, (req, res) => {
  const b = req.body || {};
  const tipo = TIPOS_ATENCION.includes(b.tipo) ? b.tipo : null;
  if (!tipo) return err(res, 400, 'Elige el tipo de atención');
  const sv = b.signos || {};
  const signos = { ta: txt(sv.ta, 9), fc: txt(sv.fc, 4), fr: txt(sv.fr, 4), temp: txt(sv.temp, 5), sat: txt(sv.sat, 4), peso: txt(sv.peso, 6), talla: txt(sv.talla, 6) };
  if (signos.ta && !/^\d{2,3}\/\d{2,3}$/.test(signos.ta)) return err(res, 400, 'Tensión arterial en formato 120/80');
  const r = db.transaction(() => {
    const folio = Math.max(FOLIO_INICIAL - 1, db.prepare('SELECT MAX(folio) m FROM atenciones').get().m || 0) + 1;
    const f = ahora(), dx = txt(b.diagnostico, 300), cama = txt(b.cama, 20) ?? req.pac.cama;
    const sello = sha([folio, req.pac.id, req.user.id, tipo, dx, cama, JSON.stringify(signos), f].join('|'));
    const id = Number(db.prepare('INSERT INTO atenciones (folio, paciente_id, medico_id, tipo, diagnostico, cama, signos, fecha, sello) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(folio, req.pac.id, req.user.id, tipo, dx, cama, JSON.stringify(signos), f, sello).lastInsertRowid);
    // Los signos capturados también quedan en el historial de signos vitales.
    const n = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
    if (signos.ta || signos.fc || signos.temp || signos.sat)
      db.prepare('INSERT INTO signos (paciente_id, registro_id, fecha, ta, fc, fr, temp, sat, peso, talla, observaciones) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
        .run(req.pac.id, req.user.id, f, signos.ta, n(signos.fc), n(signos.fr), n(signos.temp), n(signos.sat), n(signos.peso), n(signos.talla), `Folio ${folio}`);
    return { id, folio };
  })();
  log(req, 'Abrió atención', req.pac.id, `Folio ${r.folio} · ${tipo}`);
  res.json(r);
});

app.post('/api/atenciones/:aid/documentos', auth, rol('medico'), async (req, res) => {
  const a = db.prepare('SELECT * FROM atenciones WHERE id = ?').get(Number(req.params.aid));
  if (!a) return err(res, 404, 'Atención no encontrada');
  if (!puedeEscribir(req.user, pacienteDe(a.paciente_id))) return err(res, 403, 'Este paciente es de otro médico: solo puedes consultarlo.');
  if (a.medico_id !== req.user.id) return err(res, 403, 'Solo el médico de la atención puede emitir sus formatos');
  const tipo = req.body?.tipo;
  if (!TIPOS_DOC.includes(tipo)) return err(res, 400, 'Tipo de formato no válido');
  const datos = req.body?.datos;
  if (!datos || typeof datos !== 'object' || Array.isArray(datos)) return err(res, 400, 'Formato vacío');
  const json = JSON.stringify({ ...datos, medico: perfil(req.user) });
  if (json.length > 60000) return err(res, 400, 'El formato es demasiado largo');
  if (!(await confirmaPassword(req, res))) return;
  const f = ahora();
  const id = Number(db.prepare('INSERT INTO documentos (atencion_id, tipo, medico_id, datos, fecha, sello) VALUES (?,?,?,?,?,?)')
    .run(a.id, tipo, req.user.id, json, f, sha([a.sello, tipo, req.user.id, json, f].join('|'))).lastInsertRowid);
  log(req, 'Emitió formato', a.paciente_id, `${tipo} · folio ${a.folio}`);
  res.json({ id });
});


// ---------- documentos firmados sin folio previo (receta, historia, solicitudes) ----------
// Si el médico ya tiene una atención hoy con el paciente, el documento se agrega a ese folio; si no, se abre una.
function atencionDelDia(req, p, datos) {
  const hoy = ahora().slice(0, 10);
  const ya = db.prepare("SELECT * FROM atenciones WHERE paciente_id = ? AND medico_id = ? AND substr(fecha,1,10) = ? ORDER BY folio DESC LIMIT 1").get(p.id, req.user.id, hoy);
  if (ya) return ya;
  const sv = datos.signos || {};
  const signos = { ta: txt(sv.ta, 9), fc: txt(sv.fc, 4), fr: txt(sv.fr, 4), temp: txt(sv.temp, 5), sat: txt(sv.sat, 4), peso: txt(sv.peso || datos.peso, 6), talla: txt(sv.talla, 6) };
  const folio = Math.max(FOLIO_INICIAL - 1, db.prepare('SELECT MAX(folio) m FROM atenciones').get().m || 0) + 1;
  const f = ahora(), dx = txt(datos.diagnostico, 300);
  const sello = sha([folio, p.id, req.user.id, 'Consulta', dx, p.cama, JSON.stringify(signos), f].join('|'));
  const id = Number(db.prepare('INSERT INTO atenciones (folio, paciente_id, medico_id, tipo, diagnostico, cama, signos, fecha, sello) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(folio, p.id, req.user.id, 'Consulta', dx, p.cama, JSON.stringify(signos), f, sello).lastInsertRowid);
  registrar({ usuario_id: req.user.id, usuario: req.user.usuario, ip: ip(req), paciente_id: p.id, accion: 'Abrió atención', detalle: `Folio ${folio} · Consulta` });
  return db.prepare('SELECT * FROM atenciones WHERE id = ?').get(id);
}
function guardarDocumento(req, p, tipo, datos) {
  const a = atencionDelDia(req, p, datos);
  const json = JSON.stringify({ ...datos, medico: perfil(req.user) });
  const f = ahora();
  const id = Number(db.prepare('INSERT INTO documentos (atencion_id, tipo, medico_id, datos, fecha, sello) VALUES (?,?,?,?,?,?)')
    .run(a.id, tipo, req.user.id, json, f, sha([a.sello, tipo, req.user.id, json, f].join('|'))).lastInsertRowid);
  // Los signos vitales de la historia clínica (reverso) pasan también al historial de signos vitales.
  if (tipo === 'historia' && datos.signos && typeof datos.signos === 'object') {
    const sv = datos.signos, n = (v, min, max) => { const x = Number(String(v ?? '').replace(',', '.')); return String(v ?? '').trim() !== '' && Number.isFinite(x) && x >= min && x <= max ? x : null; };
    const ta = /^\d{2,3}\/\d{2,3}$/.test(String(sv.ta || '').trim()) ? String(sv.ta).trim() : null;
    const r = { ta, fc: n(sv.fc, 20, 250), fr: n(sv.fr, 4, 80), temp: n(sv.temp, 30, 45), sat: n(sv.sat, 40, 100), glucosa: n(sv.glucosa, 10, 1500), peso: n(sv.peso, 0.3, 400), talla: n(sv.talla, 20, 250) };
    if (Object.values(r).some((v) => v != null))
      db.prepare('INSERT INTO signos (paciente_id, registro_id, fecha, ta, fc, fr, temp, sat, glucosa, peso, talla, observaciones) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(p.id, req.user.id, f, r.ta, r.fc, r.fr, r.temp, r.sat, r.glucosa, r.peso, r.talla, 'Tomados en la historia clínica');
  }
  if (tipo === 'historia') {
    // La pestaña de historia clínica se alimenta de la última historia firmada.
    const v = datos, lista = (pre, n) => Array.from({ length: n }, (_, i) => v[pre + i]).filter((x) => x && !/^no$/i.test(String(x).trim()));
    const H = ['Diabetes', 'Hipertensión arterial', 'Cardiopatías', 'Cáncer', 'Enfermedad renal', 'Epilepsia', 'Asma / EPOC', 'Enfermedad tiroidea', 'Enfermedad psiquiátrica', 'Tuberculosis'];
    const P = ['Diabetes', 'Hipertensión arterial', 'Cardiopatías', 'Cáncer', 'Enfermedad renal', 'Epilepsia', 'Asma / EPOC', 'Enfermedad tiroidea', 'Hepatitis', 'VIH'];
    if (v.hc_tipo === 'pediatrica') {
      H.splice(0, H.length, 'Cardiopatías', 'Enfermedades respiratorias', 'Convulsiones', 'Tumores', 'Alergias', 'Diabetes', 'Obesidad', 'Hipertensión arterial');
      P.splice(0, P.length, 'Enfermedades respiratorias y cardiacas', 'Enfermedades gastrointestinales', 'Enfermedades genitourinarias', 'Enfermedades exantemáticas', 'Enfermedades neurológicas', 'Enfermedades dermatológicas y alérgicas', 'Traumatismos y cirugías', 'Transfusiones', 'Secuelas y otros problemas');
    }
    const resumen = (pre, nombres) => nombres.map((n, i) => (v[pre + i] && !/^no$/i.test(String(v[pre + i]).trim()) ? `${n}: ${v[pre + i]}` : null)).filter(Boolean).join('; ') || 'Negados';
    db.prepare('UPDATE pacientes SET hc_padecimiento=?, hc_heredofamiliares=?, hc_patologicos=?, hc_no_patologicos=?, actualizado=? WHERE id=?')
      .run(txt(v.padecimiento), resumen('h', H), [resumen('pp', P), v.quirurgicos && !/^no$/i.test(v.quirurgicos) ? 'Quirúrgicos: ' + v.quirurgicos : null, v.traumaticos && !/^no$/i.test(v.traumaticos) ? 'Traumáticos: ' + v.traumaticos : null].filter(Boolean).join('; '),
        [v.tabaquismo && 'Tabaquismo: ' + v.tabaquismo, v.alcoholismo && 'Alcoholismo: ' + v.alcoholismo, v.actividad && 'Actividad física: ' + v.actividad, v.ocupacion && 'Ocupación: ' + v.ocupacion].filter(Boolean).join('; '), ahora(), p.id);
    void lista;
  }
  registrar({ usuario_id: req.user.id, usuario: req.user.usuario, ip: ip(req), paciente_id: p.id, accion: 'Firmó formato', detalle: `${tipo} · folio ${a.folio}` });
  return { id, atencion_id: a.id, folio: a.folio };
}

app.post('/api/pacientes/:id/documentos', auth, rol('medico'), pacienteOk, escritura, async (req, res) => {
  const tipo = req.body?.tipo, datos = req.body?.datos;
  if (!TIPOS_DOC.includes(tipo)) return err(res, 400, 'Tipo de formato no válido');
  if (!datos || typeof datos !== 'object' || Array.isArray(datos)) return err(res, 400, 'Formato vacío');
  if (JSON.stringify(datos).length > 60000) return err(res, 400, 'El formato es demasiado largo');
  if (!(await confirmaPassword(req, res))) return;
  res.json(guardarDocumento(req, req.pac, tipo, datos));
});

// ---------- solicitudes firmadas entre médicos (laboratorio, imagen) ----------
app.post('/api/pacientes/:id/solicitudes', auth, rol('medico'), pacienteOk, escritura, async (req, res) => {
  const b = req.body || {};
  if (!['laboratorio', 'imagen'].includes(b.tipo)) return err(res, 400, 'Tipo de solicitud no válido');
  const para = q.usuarioPorId.get(Number(b.para_id));
  if (!para || para.rol !== 'medico' || !para.activo) return err(res, 400, 'Elige al médico que recibirá la solicitud');
  if (para.id === req.user.id) return err(res, 400, 'Elige a otro médico');
  if (!b.datos || typeof b.datos !== 'object') return err(res, 400, 'Solicitud vacía');
  if (!(await confirmaPassword(req, res))) return;
  const doc = guardarDocumento(req, req.pac, b.tipo, b.datos);
  const sid = Number(db.prepare('INSERT INTO solicitudes (paciente_id, documento_id, de_id, para_id, mensaje, creada) VALUES (?,?,?,?,?,?)')
    .run(req.pac.id, doc.id, req.user.id, para.id, txt(b.mensaje, 1000), ahora()).lastInsertRowid);
  log(req, 'Envió solicitud', req.pac.id, `${b.tipo} a ${para.nombre}`);
  res.json({ id: sid, ...doc });
});

app.get('/api/solicitudes', auth, rol('medico'), (req, res) => {
  const filas = db.prepare(`SELECT s.*, p.nombre, p.apellidos, p.expediente, d.nombre AS de_nombre, para.nombre AS para_nombre, doc.tipo, doc.datos
    FROM solicitudes s JOIN pacientes p ON p.id = s.paciente_id JOIN usuarios d ON d.id = s.de_id JOIN usuarios para ON para.id = s.para_id JOIN documentos doc ON doc.id = s.documento_id
    WHERE s.para_id = ? OR s.de_id = ? ORDER BY s.estado = 'Pendiente' DESC, s.id DESC LIMIT 100`).all(req.user.id, req.user.id);
  res.json(filas.map((f) => ({ ...f, datos: JSON.parse(f.datos) })));
});

app.post('/api/solicitudes/:sid/responder', auth, rol('medico'), async (req, res) => {
  const s = db.prepare('SELECT * FROM solicitudes WHERE id = ?').get(Number(req.params.sid));
  if (!s) return err(res, 404, 'Solicitud no encontrada');
  if (s.para_id !== req.user.id) return err(res, 403, 'Solo el médico que recibió la solicitud puede responderla');
  if (s.estado !== 'Pendiente') return err(res, 409, 'La solicitud ya fue respondida');
  const t = txt(req.body?.texto, 6000);
  if (!t) return err(res, 400, 'Escribe la respuesta');
  if (!(await confirmaPassword(req, res))) return;
  const f = ahora(), firma = JSON.stringify(perfil(req.user));
  db.prepare("UPDATE solicitudes SET estado = 'Respondida', respuesta = ?, respuesta_fecha = ?, respuesta_sello = ?, respuesta_firma = ? WHERE id = ?")
    .run(t, f, sha([s.id, s.documento_id, req.user.id, t, f].join('|')), firma, s.id);
  log(req, 'Respondió solicitud', s.paciente_id, `#${s.id}`);
  res.json({ ok: true });
});

// ---------- inicio del médico y citas ----------
const FH = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
app.get('/api/inicio', auth, rol('medico'), (req, res) => {
  const desde = FH.test(req.query.desde || '') ? req.query.desde : new Date().toISOString().slice(0, 16);
  const hoy = desde.slice(0, 10), me = req.user.id;
  const mis = db.prepare(`SELECT p.id, p.expediente, p.nombre, p.apellidos, p.nacimiento, p.sexo, p.area, p.cama, p.especialidad,
      (SELECT COUNT(*) FROM alergias a WHERE a.paciente_id = p.id AND a.activa = 1) AS n_alergias,
      (SELECT MAX(COALESCE(firmada, creada)) FROM notas n WHERE n.paciente_id = p.id AND n.estado = 'firmada') AS ultima_nota
    FROM pacientes p WHERE p.tratante_id = ? AND p.area <> 'Alta'
    ORDER BY CASE p.area WHEN 'Urgencias' THEN 0 WHEN 'Terapia intensiva' THEN 1 WHEN 'Quirófano' THEN 2 WHEN 'Hospitalización' THEN 3 ELSE 4 END, p.apellidos`).all(me);
  const borradores = db.prepare(`SELECT n.id, n.tipo, n.creada, n.paciente_id, p.nombre, p.apellidos FROM notas n JOIN pacientes p ON p.id = n.paciente_id
    WHERE n.autor_id = ? AND n.estado = 'borrador' ORDER BY n.creada DESC`).all(me);
  const citas = db.prepare(`SELECT c.id, c.fecha_hora, c.duracion, c.motivo, c.estado, c.paciente_id, p.nombre, p.apellidos, p.expediente, p.nacimiento
    FROM citas c JOIN pacientes p ON p.id = c.paciente_id
    WHERE c.medico_id = ? AND c.estado = 'Programada' AND c.fecha_hora >= ? ORDER BY c.fecha_hora LIMIT 60`).all(me, `${hoy}T00:00`);
  const urgencias = db.prepare("SELECT COUNT(*) n FROM pacientes WHERE area = 'Urgencias'").get().n;
  const por_tipo = db.prepare('SELECT tipo, COUNT(*) n FROM atenciones WHERE medico_id = ? GROUP BY tipo ORDER BY n DESC').all(me);
  const ultimas = db.prepare(`SELECT a.folio, a.tipo, a.fecha, a.paciente_id, p.nombre, p.apellidos FROM atenciones a JOIN pacientes p ON p.id = a.paciente_id
    WHERE a.medico_id = ? ORDER BY a.folio DESC LIMIT 10`).all(me);
  // Resumen del consultorio: las fechas se cuentan en la hora local del médico (desde) para no partir el día en UTC.
  const offsetMin = Number.isFinite(Number(req.query.tz)) ? Number(req.query.tz) : 360;
  const local = `datetime(a.fecha, '-${Math.round(offsetMin)} minutes')`;
  const r1 = db.prepare(`SELECT
      SUM(CASE WHEN date(${local}) = ? THEN 1 ELSE 0 END) hoy,
      SUM(CASE WHEN strftime('%Y-%m', ${local}) = ? THEN 1 ELSE 0 END) mes,
      COUNT(*) total,
      SUM(CASE WHEN a.diagnostico IS NULL OR trim(a.diagnostico) = '' THEN 1 ELSE 0 END) sin_dx
    FROM atenciones a WHERE a.medico_id = ?`).get(hoy, hoy.slice(0, 7), me);
  const sexo = db.prepare(`SELECT p.sexo, COUNT(DISTINCT p.id) n FROM atenciones a JOIN pacientes p ON p.id = a.paciente_id WHERE a.medico_id = ? GROUP BY p.sexo`).all(me);
  const fin7 = new Date(new Date(hoy + 'T00:00:00Z').getTime() + 8 * 864e5).toISOString().slice(0, 10);
  const citas7 = db.prepare("SELECT COUNT(*) n FROM citas WHERE medico_id = ? AND estado = 'Programada' AND fecha_hora >= ? AND fecha_hora < ?").get(me, desde, fin7 + 'T00:00').n;
  const resumen = { hoy: r1.hoy || 0, mes: r1.mes || 0, total: r1.total || 0, sin_dx: r1.sin_dx || 0, citas7,
    mujeres: sexo.find((x) => x.sexo === 'F')?.n || 0, hombres: sexo.find((x) => x.sexo === 'M')?.n || 0 };
  const solicitudes = db.prepare(`SELECT s.id, s.creada, s.mensaje, s.paciente_id, p.nombre, p.apellidos, d.nombre AS de_nombre, doc.tipo FROM solicitudes s
    JOIN pacientes p ON p.id = s.paciente_id JOIN usuarios d ON d.id = s.de_id JOIN documentos doc ON doc.id = s.documento_id WHERE s.para_id = ? AND s.estado = 'Pendiente' ORDER BY s.id`).all(me);
  res.json({ solicitudes, mis_pacientes: mis, borradores, citas, urgencias, citas_hoy: citas.filter((c) => c.fecha_hora.startsWith(hoy)).length, por_tipo, ultimas, resumen });
});

app.post('/api/citas', auth, rol('medico', 'recepcion'), (req, res) => {
  const b = req.body || {};
  const p = q.paciente.get(Number(b.paciente_id));
  if (!p) return err(res, 400, 'Elige un paciente de la lista');
  if (!puedeEscribir(req.user, p)) return err(res, 403, 'Este paciente es de otro médico: no puedes agendarle citas.');
  const fh = txt(b.fecha_hora, 16);
  if (!fh || !FH.test(fh)) return err(res, 400, 'Indica fecha y hora');
  const medico = req.user.rol === 'medico' && !b.medico_id ? req.user.id : Number(b.medico_id);
  const m = q.usuarioPorId.get(medico);
  if (!m || m.rol !== 'medico' || !m.activo) return err(res, 400, 'Elige un médico válido');
  const dur = [15, 20, 30, 45, 60, 90].includes(Number(b.duracion)) ? Number(b.duracion) : 30;
  const choque = db.prepare("SELECT p.nombre, p.apellidos FROM citas c JOIN pacientes p ON p.id = c.paciente_id WHERE c.medico_id = ? AND c.fecha_hora = ? AND c.estado = 'Programada'").get(medico, fh);
  if (choque) return err(res, 409, `Ya hay una cita a esa hora con ${choque.nombre} ${choque.apellidos}`);
  const r = db.prepare('INSERT INTO citas (paciente_id, medico_id, fecha_hora, duracion, motivo, creada_por) VALUES (?,?,?,?,?,?)').run(p.id, medico, fh, dur, txt(b.motivo, 300), req.user.id);
  log(req, 'Agendó cita', p.id, `${fh.replace('T', ' ')} con ${m.nombre}`);
  res.json({ id: Number(r.lastInsertRowid) });
});

app.post('/api/citas/:cid/estado', auth, rol('medico', 'recepcion'), (req, res) => {
  const c = db.prepare('SELECT * FROM citas WHERE id = ?').get(Number(req.params.cid));
  if (!c) return err(res, 404, 'Cita no encontrada');
  if (req.user.rol === 'medico' && c.medico_id !== req.user.id) return err(res, 403, 'Solo puedes cambiar tus citas');
  const e = req.body?.estado;
  if (!['Atendida', 'Cancelada', 'No asistió'].includes(e)) return err(res, 400, 'Estado no válido');
  db.prepare('UPDATE citas SET estado = ? WHERE id = ?').run(e, c.id);
  log(req, `Cita: ${e.toLowerCase()}`, c.paciente_id, c.fecha_hora.replace('T', ' '));
  res.json({ ok: true });
});

// ---------- bitácora ----------
app.get('/api/pacientes/:id/bitacora', auth, rol('medico'), pacienteOk, (req, res) => {
  res.json(db.prepare('SELECT fecha, usuario, accion, detalle FROM bitacora WHERE paciente_id = ? ORDER BY id DESC LIMIT 500').all(req.pac.id));
});
app.get('/api/bitacora', auth, rol('admin'), (req, res) => {
  res.json({
    verificacion: verificarBitacora(),
    registros: db.prepare(`SELECT b.fecha, b.usuario, b.ip, b.accion, b.detalle, p.expediente FROM bitacora b LEFT JOIN pacientes p ON p.id = b.paciente_id ORDER BY b.id DESC LIMIT 1000`).all(),
  });
});

// ---------- administración de usuarios ----------
app.get('/api/usuarios', auth, rol('admin'), (req, res) => res.json(db.prepare('SELECT * FROM usuarios ORDER BY activo DESC, nombre').all().map(publico)));

app.post('/api/usuarios', auth, rol('admin'), async (req, res) => {
  const b = req.body || {};
  const usuario = txt(b.usuario, 40)?.toLowerCase();
  if (!usuario || !/^[a-z0-9ñ._-]{3,40}$/.test(usuario)) return err(res, 400, 'Usuario: 3 a 40 caracteres, solo letras, números, punto, guion');
  if (!txt(b.nombre) || !['admin', 'medico', 'enfermeria', 'recepcion'].includes(b.rol)) return err(res, 400, 'Nombre y rol son obligatorios');
  if (!b.password || String(b.password).length < MIN_PASS) return err(res, 400, `Contraseña temporal de al menos ${MIN_PASS} caracteres`);
  if (q.usuarioPorNombre.get(usuario)) return err(res, 409, 'Ese usuario ya existe');
  db.prepare('INSERT INTO usuarios (usuario, nombre, rol, especialidad, cedula, hash) VALUES (?,?,?,?,?,?)')
    .run(usuario, txt(b.nombre, 120), b.rol, txt(b.especialidad, 60), txt(b.cedula, 20), await bcrypt.hash(String(b.password), 12));
  log(req, 'Creó usuario', null, `${usuario} (${b.rol})`);
  res.json({ ok: true });
});

app.put('/api/usuarios/:uid', auth, rol('admin'), async (req, res) => {
  const u = q.usuarioPorId.get(Number(req.params.uid));
  if (!u) return err(res, 404, 'Usuario no encontrado');
  const b = req.body || {};
  if (u.id === req.user.id && (b.activo === false || (b.rol && b.rol !== 'admin'))) return err(res, 400, 'No puedes desactivarte ni quitarte el rol de administrador');
  const nuevoRol = ['admin', 'medico', 'enfermeria', 'recepcion'].includes(b.rol) ? b.rol : u.rol;
  db.prepare('UPDATE usuarios SET nombre=?, rol=?, especialidad=?, cedula=?, activo=? WHERE id=?')
    .run(txt(b.nombre, 120) || u.nombre, nuevoRol, b.especialidad !== undefined ? txt(b.especialidad, 60) : u.especialidad,
      b.cedula !== undefined ? txt(b.cedula, 20) : u.cedula, b.activo === undefined ? u.activo : (b.activo ? 1 : 0), u.id);
  if (b.password) {
    if (String(b.password).length < MIN_PASS) return err(res, 400, `Contraseña temporal de al menos ${MIN_PASS} caracteres`);
    db.prepare('UPDATE usuarios SET hash=?, cambiar_password=1, intentos=0, bloqueado_hasta=NULL, totp_activo=0, totp_secreto=NULL WHERE id=?').run(await bcrypt.hash(String(b.password), 12), u.id);
    db.prepare("DELETE FROM sessions WHERE sess LIKE ?").run(`%"uid":${u.id},%`);
  }
  if (b.desbloquear) db.prepare('UPDATE usuarios SET intentos=0, bloqueado_hasta=NULL WHERE id=?').run(u.id);
  log(req, 'Modificó usuario', null, `${u.usuario}${b.password ? ' (restableció contraseña)' : ''}${b.activo === false ? ' (desactivado)' : ''}`);
  res.json({ ok: true });
});

app.use('/api', (req, res) => err(res, 404, 'Ruta no encontrada'));
app.use((e, req, res, next) => {
  console.error(e);
  err(res, 500, /inalterable|firmada|no se puede|no se borran/.test(e.message) ? e.message : 'Error interno');
});

// Primera vez: si no hay usuarios, crea la cuenta admin (la contraseña temporal sale en los registros del servidor).
// Los datos ficticios de demostración solo se cargan a mano en una computadora de pruebas: npm run seed -- --demo
if (!db.prepare('SELECT COUNT(*) n FROM usuarios').get().n) {
  require('child_process').execFileSync(process.execPath, [path.join(__dirname, 'seed.js')], { stdio: 'inherit', env: process.env });
}

// Usuarios iniciales del hospital: se crean una sola vez si todavía no existen. El archivo guarda solo hashes, nunca contraseñas.
const archUsuarios = path.join(__dirname, 'usuarios-iniciales.json');
if (fs.existsSync(archUsuarios)) {
  const ins = db.prepare('INSERT INTO usuarios (usuario, nombre, rol, especialidad, cedula, hash, cambiar_password) VALUES (?,?,?,?,?,?,0)');
  let n = 0;
  // Datos profesionales iniciales: van en la variable PERFILES_INICIALES (JSON {usuario:{...}}), nunca en el repositorio.
  let perfiles = {};
  try { perfiles = JSON.parse(process.env.PERFILES_INICIALES || '{}'); } catch { console.warn('PERFILES_INICIALES no es JSON válido'); }
  // Cada cuenta inicial se da de alta una sola vez y se recuerda por su id: si el médico cambia su
  // nombre de usuario, la cuenta con el nombre original no se vuelve a crear.
  db.exec('CREATE TABLE IF NOT EXISTS altas_iniciales (usuario TEXT PRIMARY KEY, usuario_id INTEGER NOT NULL)');
  const alta = db.prepare('SELECT usuario_id FROM altas_iniciales WHERE usuario = ?');
  const marca = db.prepare('INSERT OR IGNORE INTO altas_iniciales (usuario, usuario_id) VALUES (?, ?)');
  for (const u of JSON.parse(fs.readFileSync(archUsuarios, 'utf8'))) {
    u.perfil = perfiles[u.usuario];
    let uid = alta.get(u.usuario)?.usuario_id;
    if (!uid) {
      const ya = q.usuarioPorNombre.get(u.usuario);
      if (ya) uid = ya.id; else { uid = Number(ins.run(u.usuario, u.nombre, u.rol, u.especialidad || null, u.cedula || null, u.hash).lastInsertRowid); n++; }
      marca.run(u.usuario, uid);
    }
    const act = q.usuarioPorId.get(uid);
    if (u.perfil && act) {
      // Completa solo los campos vacíos: nunca pisa lo que el médico ya capturó en Mi cuenta.
      const cambios = {};
      for (const [k, v] of Object.entries(u.perfil)) {
        if (k === 'nombre') { if (act.nombre === u.nombre) cambios.nombre = v; } else if (!act[k]) cambios[k] = v;
      }
      const ks = Object.keys(cambios);
      if (ks.length) { db.prepare(`UPDATE usuarios SET ${ks.map((k) => k + '=?').join(',')} WHERE id=?`).run(...ks.map((k) => cambios[k]), act.id); registrar({ usuario: 'sistema', accion: 'Datos profesionales iniciales', detalle: u.usuario }); }
    }
  }
  if (n) { registrar({ usuario: 'sistema', accion: 'Alta de usuarios iniciales', detalle: `${n} usuarios` }); console.log(`Usuarios iniciales creados: ${n}`); }
}

app.listen(PORT, () => console.log(`Expediente clínico en http://localhost:${PORT}`));
