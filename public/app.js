// Interfaz del expediente clínico. Todo dato que viene del servidor se escapa antes de mostrarse.
(() => {
'use strict';
const $ = (s, r = document) => r.querySelector(s);
// Si una imagen externa de la portada no carga, se usa la copia local.
document.querySelectorAll('img[data-respaldo]').forEach((i) => {
  const usarLocal = () => { if (i.src.endsWith(i.dataset.respaldo)) return; i.removeAttribute('srcset'); i.src = i.dataset.respaldo; };
  if (i.complete && !i.naturalWidth) usarLocal(); else i.addEventListener('error', usarLocal, { once: true });
});
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ESPECIALIDADES = ['Medicina General', 'Urgencias', 'Medicina Interna', 'Ginecología', 'Pediatría', 'Cirugía General', 'Cirugía Vascular', 'Traumatología y Ortopedia', 'Urología', 'Gastroenterología'];
const AREAS = ['Urgencias', 'Hospitalización', 'Terapia intensiva', 'Quirófano', 'Consulta externa', 'Alta'];
const TIPOS_NOTA = ['Nota de evolución', 'Nota de seguimiento', 'Nota de ingreso', 'Nota de urgencias', 'Nota de consulta externa', 'Nota de interconsulta', 'Nota de referencia/traslado', 'Nota preoperatoria', 'Nota preanestésica', 'Nota postanestésica', 'Nota postoperatoria', 'Nota de egreso', 'Historia clínica'];
const ROLES = { admin: 'Administrador', medico: 'Médico', enfermeria: 'Enfermería', recepcion: 'Recepción' };

let vistaLista = 'mios';
let notaTipo = 'Nota de evolución';
let me = null, csrf = '', lista = [], cur = null, ch = null, tab = 'res', medicos = [], editNota = null, hospital = 'Hospital de Especialidades Médicas Ahualulco', minPass = 2, todos = [];
function ponerHospital(n) {
  hospital = n || hospital;
  document.querySelectorAll('.hosp-nombre').forEach((x) => { x.textContent = hospital; });
  const t = $('#pTitulo'), i = hospital.lastIndexOf(' ');
  if (t) { const pre = document.createElement('span'); pre.className = 'pre'; pre.textContent = i > 0 ? hospital.slice(0, i) : ''; t.replaceChildren(pre, document.createTextNode(i > 0 ? hospital.slice(i + 1) : hospital)); }
  document.title = 'Expediente clínico · ' + hospital;
}

// ---------- utilidades ----------
const fecha = (s) => {
  if (!s) return '';
  const d = new Date(/T/.test(s) ? s : s.replace(' ', 'T') + 'Z');
  return d.toLocaleString('es-MX', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};
const edad = (n) => {
  if (!n) return '';
  const [y, m, d] = n.split('-').map(Number), h = new Date();
  let a = h.getFullYear() - y; if (h.getMonth() + 1 < m || (h.getMonth() + 1 === m && h.getDate() < d)) a--;
  if (a >= 2) return { v: a, u: 'años' };
  const meses = (h.getFullYear() - y) * 12 + (h.getMonth() + 1 - m) - (h.getDate() < d ? 1 : 0);
  return { v: Math.max(meses, 0), u: 'meses' };
};
const opts = (arr, sel) => arr.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}"${String(v) === String(sel ?? '') ? ' selected' : ''}>${esc(l)}</option>`; }).join('');
function toast(m, bad) { const t = $('#toast'); t.textContent = m; t.classList.toggle('bad', !!bad); t.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('on'), 2800); }

async function api(url, { method = 'GET', body, form } = {}) {
  const o = { method, headers: { 'x-csrf': csrf }, credentials: 'same-origin' };
  if (form) o.body = form; else if (body !== undefined) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(body); }
  const r = await fetch(url, o);
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && url !== '/api/login' && url !== '/api/me' && !url.startsWith('/api/me/') && !(body && 'password' in body)) {
    me = null; showPortada(); toast('Tu sesión terminó. Vuelve a iniciar sesión.', true); throw new Error('sesion');
  }
  if (!r.ok) throw new Error(data.error || 'Error inesperado');
  return data;
}

// ---------- diálogo ----------
const dlg = $('#dlg'), dlgForm = $('#dlgForm');
let dlgHandler = null, dlgForced = false;
function openDlg(html, onSubmit, { forced = false, ok = 'Guardar', cancel = 'Cancelar', danger = false } = {}) {
  dlgForced = forced; dlgHandler = onSubmit;
  dlgForm.innerHTML = html + `<p class="lerr" data-derr role="alert"></p><div class="row">${onSubmit ? `<button class="btn${danger ? ' danger' : ''}" value="ok">${esc(ok)}</button>` : ''}${forced ? '' : `<button type="button" data-close>${esc(cancel)}</button>`}</div>`;
  if (!dlg.open) dlg.showModal();
  dlgForm.querySelector('input:not([type=hidden]),textarea,select')?.focus();
}
const closeDlg = () => { dlgForced = false; dlg.close(); };
dlg.addEventListener('cancel', (e) => { if (dlgForced) e.preventDefault(); });
dlgForm.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) closeDlg(); });
dlgForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!dlgHandler) return closeDlg();
  const b = dlgForm.querySelector('button.btn'); b.disabled = true;
  try { if ((await dlgHandler(new FormData(dlgForm), dlgForm)) !== false) closeDlg(); }
  catch (x) { if (x.message !== 'sesion') dlgForm.querySelector('[data-derr]').textContent = x.message; }
  finally { b.disabled = false; }
});
const pedirPassword = (titulo, extra = '') => new Promise((res) => {
  let dado = false;
  openDlg(`<h3>${esc(titulo)}</h3>${extra}<p class="mut">Tu contraseña funciona como firma. Queda registrado quién firmó y cuándo.</p>
    <label>Contraseña<input name="password" type="password" autocomplete="current-password" required></label>`,
  async (f) => { dado = true; res({ password: f.get('password'), datos: f }); }, { ok: 'Firmar' });
  dlg.addEventListener('close', () => { if (!dado) res(null); }, { once: true });
});
const confirmar = (titulo, texto, ok = 'Confirmar') => new Promise((res) => {
  let dado = false;
  // Resuelve hasta que el diálogo se cerró, para poder abrir otro (por ejemplo, la contraseña) justo después.
  openDlg(`<h3>${esc(titulo)}</h3><p>${esc(texto)}</p>`, async () => { dado = true; }, { ok, danger: true });
  dlg.addEventListener('close', () => setTimeout(() => res(dado), 0), { once: true });
});

// ---------- portada e inicio de sesión ----------
function showPortada() {
  $('#portada').hidden = false;
  $('#fLogin').hidden = !!me; $('#pEntrar').hidden = !me;
  if (!me) { $('#barCitas').hidden = true; document.body.className = ''; $('#app').hidden = true; $('#fLogin').reset(); $('#lCodigo').hidden = true; setTimeout(() => $('#fLogin [name=usuario]').focus(), 50); }
}
$('#fLogin').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target), b = e.target.querySelector('button');
  $('#lErr').textContent = ''; b.disabled = true;
  try {
    const r = await api('/api/login', { method: 'POST', body: Object.fromEntries(f) });
    if (r.requiere_codigo) { $('#lCodigo').hidden = false; $('#fLogin [name=codigo]').focus(); $('#lErr').textContent = 'Escribe el código de tu aplicación de verificación.'; return; }
    await cargarMe(); entrar($('#area').value);
  } catch (x) { $('#lErr').textContent = x.message; } finally { b.disabled = false; }
});
$('#portada').addEventListener('click', (e) => {
  const a = e.target.closest('[data-area]');
  if (a) { if (me) entrar(a.dataset.area); else { $('#area').value = a.dataset.area; $('#fLogin [name=usuario]').focus(); } return; }
  if (e.target.closest('#pPlay')) { if (me) entrar(''); else $('#fLogin [name=usuario]').focus(); }
  if (e.target.closest('#pEntrar')) entrar('');
});

async function cargarMe() {
  me = await api('/api/me'); csrf = me.csrf; ponerHospital(me.hospital);
  document.body.className = 'rol-' + me.rol;
  $('#quien').textContent = `${me.nombre} · ${ROLES[me.rol]}${me.especialidad && me.rol !== 'recepcion' ? ' · ' + me.especialidad : ''}`;
}

function entrar(area) {
  $('#portada').hidden = true; $('#app').hidden = false;
  if (me.cambiar_password) return cambiarPassword(true);
  const admin = me.rol === 'admin';
  $('#side').hidden = admin; $('#wrap').classList.toggle('solo', admin); $('#bAdmin').hidden = true;
  $('#bNuevo').hidden = admin;
  $('#segVista').hidden = me.rol !== 'medico';
  if (admin) return vistaAdmin();
  $('#area').value = area ?? '';
  if (!medicos.length) api('/api/medicos').then((m) => { medicos = m; }).catch(() => {});
  $('#bInicio').hidden = me.rol !== 'medico';
  if (me.rol === 'medico') { cur = null; cargarLista(false); return vistaInicio(); }
  cargarLista(true);
}

// ---------- encabezado ----------
document.querySelectorAll('.top .home').forEach((el) => {
  el.addEventListener('click', showPortada);
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); showPortada(); } });
});
$('#bPortada').addEventListener('click', showPortada);
$('#bInicio').addEventListener('click', () => { cur = null; pintarLista(); vistaInicio(); });
$('#bSalir').addEventListener('click', async () => { try { await api('/api/logout', { method: 'POST' }); } catch {} me = null; cur = null; ch = null; showPortada(); });
$('#bCuenta').addEventListener('click', () => miCuenta());

// ---------- lista de pacientes ----------
let tBusca;
$('#q').addEventListener('input', () => { clearTimeout(tBusca); tBusca = setTimeout(() => cargarLista(), 250); });
$('#area').addEventListener('change', () => cargarLista(true));
$('#bNuevo').addEventListener('click', () => formPaciente());
$('#segVista').addEventListener('click', (e) => {
  const b = e.target.closest('[data-vista]'); if (!b) return;
  vistaLista = b.dataset.vista;
  document.querySelectorAll('#segVista [data-vista]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  $('#segNota').hidden = $('#bGrande').hidden = vistaLista !== 'todos';
  cargarLista();
});

async function cargarLista(abrirPrimero) {
  const qs = new URLSearchParams({ q: $('#q').value.trim() }); if ($('#area').value) qs.set('area', $('#area').value);
  if (me?.rol === 'medico' && vistaLista === 'mios') qs.set('mios', '1');
  try { lista = await api('/api/pacientes?' + qs); } catch (x) { if (x.message !== 'sesion') toast(x.message, true); return; }
  pintarLista();
  if (abrirPrimero && (!cur || !lista.some((p) => p.id === cur))) { if (lista[0]) abrir(lista[0].id); else { cur = null; $('#view').innerHTML = '<div class="pane"><p class="empty">No hay pacientes en esta área.</p></div>'; } }
}
function pintarLista() {
  $('#pl').innerHTML = lista.length ? lista.map((p, i) => {
    const e = edad(p.nacimiento), crit = p.area === 'Urgencias' || p.area === 'Terapia intensiva';
    return `<li><button data-pid="${p.id}" aria-current="${p.id === cur}"><span class="tn">${String(i + 1).padStart(2, '0')}</span>
      <b>${esc(p.nombre)} ${esc(p.apellidos)}</b><small>${e.v} ${e.u} · Reg. ${esc(p.expediente)}</small>
      <span><span class="tag ${crit ? 'u' : ''}">${esc(p.area)}${p.cama ? ' · ' + esc(p.cama) : ''}</span>${p.n_alergias ? ' <span class="tag alg-dot">· Alergias</span>' : ''}</span>
      ${me.rol === 'medico' && vistaLista === 'todos' ? `<small class="${p.tratante_id && p.tratante_id !== me.id ? 'ajeno' : ''}">${p.tratante_id === me.id ? 'Mi paciente' : p.tratante ? esc(p.tratante) + ' · solo consulta' : 'Sin tratante'}</small>` : ''}</button></li>`;
  }).join('') : ($('#q').value || $('#area').value ? '<li class="empty">Sin resultados.</li>' : me?.rol === 'medico' && vistaLista === 'mios' ? '<li class="empty">No tienes pacientes asignados. Registra uno con + Paciente o revisa Todos los pacientes.</li>' : '<li class="empty">Aún no hay pacientes. Regístralos con + Paciente.</li>');
}
// ---------- todos los pacientes en pantalla completa (solo consulta) ----------
let fullQ = '';
function pintarFull() {
  const t = fullQ.toLowerCase();
  const filas = lista.filter((p) => !t || [p.nombre, p.apellidos, p.expediente, p.tratante, p.area, p.especialidad, p.dx].join(' ').toLowerCase().includes(t));
  $('#tfBody').innerHTML = filas.length ? filas.map((p, i) => {
    const e = edad(p.nacimiento), mio = p.tratante_id === me.id;
    return `<tr data-pid="${p.id}" tabindex="0"><td class="n">${i + 1}</td><td><b>${esc(p.apellidos)} ${esc(p.nombre)}</b><small>Reg. ${esc(p.expediente)}</small></td>
      <td>${e.v} ${e.u}${p.sexo ? ' · ' + esc(p.sexo) : ''}</td><td><span class="tag ${p.area === 'Urgencias' || p.area === 'Terapia intensiva' ? 'u' : ''}">${esc(p.area)}</span>${p.cama ? `<small>Cama ${esc(p.cama)}</small>` : ''}</td>
      <td>${esc(p.especialidad || '—')}</td><td class="${mio ? 'mio' : ''}">${mio ? 'Mi paciente' : esc(p.tratante || 'Sin tratante')}</td>
      <td class="dx">${esc(p.dx || '—')}</td><td>${p.n_alergias ? '<span class="tag alg-dot">Sí</span>' : '—'}</td><td>${p.ultima_nota ? fecha(p.ultima_nota) : '—'}</td></tr>`;
  }).join('') : '<tr><td colspan="9" class="empty">Sin resultados.</td></tr>';
  $('#tfCuenta').textContent = `${filas.length} de ${lista.length} pacientes`;
}
async function abrirFull() {
  if (vistaLista !== 'todos') return;
  await cargarLista();
  const f = $('#todosFull');
  f.innerHTML = `<div class="tfhead"><div><h2>Todos los pacientes</h2><p class="mut"><span id="tfCuenta"></span> · solo consulta: los de otros médicos no se pueden editar.</p></div>
    <input id="tfQ" placeholder="Buscar por registro, nombre, médico, área o diagnóstico" value="${esc(fullQ)}"><button type="button" class="btn" data-tfcerrar>Cerrar ✕</button></div>
    <div class="tfwrap"><table class="tftabla"><thead><tr><th>#</th><th>Paciente · registro</th><th>Edad</th><th>Área</th><th>Especialidad</th><th>Médico tratante</th><th>Diagnósticos activos</th><th>Alergias</th><th>Última nota</th></tr></thead><tbody id="tfBody"></tbody></table></div>`;
  f.hidden = false; document.body.classList.add('sinscroll'); pintarFull(); $('#tfQ').focus();
}
function cerrarFull() { $('#todosFull').hidden = true; document.body.classList.remove('sinscroll'); }
$('#bGrande').addEventListener('click', abrirFull);
$('#todosFull').addEventListener('input', (e) => { if (e.target.id === 'tfQ') { fullQ = e.target.value; pintarFull(); } });
$('#todosFull').addEventListener('click', (e) => {
  if (e.target.closest('[data-tfcerrar]')) return cerrarFull();
  const r = e.target.closest('tr[data-pid]'); if (r) { cerrarFull(); tab = 'res'; editNota = null; docForm = null; abrir(Number(r.dataset.pid)); }
});
$('#todosFull').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('tr[data-pid]')) e.target.click(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#todosFull').hidden && !dlg.open) cerrarFull(); });

$('#pl').addEventListener('click', (e) => { const b = e.target.closest('[data-pid]'); if (b) { tab = 'res'; editNota = null; docForm = null; abrir(Number(b.dataset.pid)); } });

// ---------- expediente ----------
function tabsRol() {
  const t = [['hx', 'Hojas del expediente'], ['res', 'Resumen'], ['hf', 'Hoja frontal'], ['hc', 'Historia clínica'], ['not', 'Notas médicas'], ['sv', 'Signos vitales'], ['est', 'Laboratorio e imagen'], ['rx', 'Recetas'], ['ind', 'Indicaciones'], ['dat', 'Datos del paciente'], ['bit', 'Bitácora']];
  if (me.rol === 'recepcion') return [t.find(([k]) => k === 'dat'), t.find(([k]) => k === 'hx')];
  if (me.rol === 'enfermeria') return t.filter(([k]) => k !== 'bit');
  return t;
}
async function abrir(id, mantenerTab) {
  cur = id; pintarLista();
  try { ch = await api('/api/pacientes/' + id); } catch (x) { if (x.message !== 'sesion') toast(x.message, true); return; }
  const t = tabsRol(); if (!mantenerTab || !(t.some(([k]) => k === tab) || (tab === 'completo' && ch.clinico))) tab = t[0][0];
  render();
}
const recargar = () => abrir(cur, true);
// Trae los datos más recientes sin registrar otra apertura en la bitácora (por ejemplo, la respuesta de otro médico).
async function refrescar() {
  const id = cur; if (!id) return;
  try { const nuevo = await api('/api/pacientes/' + id + '?refresco=1'); if (cur === id && JSON.stringify(nuevo) !== JSON.stringify(ch)) { ch = nuevo; render(); } } catch {}
}

function render() {
  const p = ch, e = edad(p.nacimiento);
  const alg = !p.clinico ? '<div class="alg none">Información clínica restringida para tu perfil</div>'
    : p.alergias.length ? `<div class="alg">Alergias: ${p.alergias.map((a) => `<span>${esc(a.sustancia)}${a.reaccion ? ' (' + esc(a.reaccion) + ')' : ''}</span>`).join('')}</div>`
    : '<div class="alg none">Sin alergias registradas</div>';
  // Junto al nombre: el tratante agrega una nota médica; cualquier otro médico, una nota de opinión firmada.
  const bNota = edMed() ? '<button type="button" class="btn sm addnota" data-qa="not">+ Agregar nota</button>'
    : esMed() ? '<button type="button" class="btn sm addnota" data-qa="not" title="El paciente es de otro médico: puedes escribir y firmar cualquier tipo de nota">+ Agregar nota</button>' : '';
  $('#view').innerHTML = `<section class="ph"><div class="phn"><h2>${esc(p.nombre)} ${esc(p.apellidos)}</h2>${bNota}</div>
    <div class="meta"><span><b>${e.v} ${e.u}</b></span><span>Registro <b>${esc(p.expediente)}</b></span>${p.curp ? '' : '<span class="tag u" title="Complétala en Datos del paciente">CURP pendiente</span>'}<span>${p.sexo === 'F' ? 'Femenino' : p.sexo === 'M' ? 'Masculino' : 'Otro'}</span>
    <span>Sangre <b>${esc(p.sangre || '—')}</b></span><span>${esc(p.area)}${p.cama ? ' · cama <b>' + esc(p.cama) + '</b>' : ''}</span>
    <span>Tratante <b>${esc(p.tratante || 'sin asignar')}</b>${p.especialidad ? ' (' + esc(p.especialidad) + ')' : ''}</span></div>${alg}
    ${esMed() && !p.puede_editar ? `<div class="ro">Solo consulta · paciente de ${esc(p.tratante || 'otro médico')}. Puedes consultar y escribir <button type="button" class="lnk" data-qa="not">cualquier tipo de nota médica</button> y firmarla; los demás apartados son solo de lectura. Para atenderlo por completo, pide a recepción que te asigne como tratante.</div>` : ''}
    ${edMed() ? `<div class="qa"><button data-qa="inicio">‹ Mi inicio</button><button class="btn" data-qa="not">✎ Nueva nota</button><button data-qa="rx">Recetas</button><button data-qa="ind">Indicaciones</button><button data-qa="hc">Historia clínica</button><button data-qa="sv">Signos vitales</button><button data-qa="cita">Agendar cita</button><button class="completo" data-qa="completo">▤ Ver expediente completo</button></div>`
      : esMed() ? `<div class="qa"><button data-qa="inicio">‹ Mi inicio</button><button class="completo" data-qa="completo">▤ Ver expediente completo</button></div>`
      : p.clinico ? `<div class="qa"><button class="completo" data-qa="completo">▤ Ver expediente completo</button></div>` : ''}</section>
    <nav class="tabs" role="tablist">${tabsRol().map(([k, l], i) => `<button role="tab" data-tab="${k}" aria-selected="${k === tab}"><span class="tn">${i + 1}</span>${l}</button>`).join('')}</nav>
    <section class="pane" id="pane">${fichaPantalla(p)}${(VISTAS[tab] || VISTAS.dat)(p)}</section>`;
  if (tab === 'hc') setTimeout(recuperarBorradorHc, 0);
}
$('#view').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]'); if (b) { tab = b.dataset.tab; docForm = null; solForm = null; render(); refrescar(); return; }
  const qa = e.target.closest('[data-qa]')?.dataset.qa; if (!qa) return;
  if (qa === 'inicio') { cur = null; pintarLista(); return vistaInicio(); }
  if (qa === 'cita') return dlgCita(ch);
  if (qa === 'imprimirExp') return imprimirExpediente();
  if (qa === 'completo') { tab = 'completo'; docForm = null; render(); window.scrollTo(0, 0); api(`/api/pacientes/${cur}/consulta-completa`, { method: 'POST' }).catch(() => {}); return; }
  tab = qa; editNota = null; render(); $('#pane').scrollIntoView({ behavior: 'smooth', block: 'start' });
});

const esMed = () => me.rol === 'medico', esClin = () => me.rol === 'medico' || me.rol === 'enfermeria';
// Un médico solo modifica a sus pacientes (o a los que no tienen tratante); los demás los ve en solo consulta.
const edMed = () => esMed() && ch?.puede_editar !== false;
const edClin = () => me.rol === 'enfermeria' || edMed();
const ultimosSignos = (s) => s ? `<dl><dt>Fecha</dt><dd>${fecha(s.fecha)}</dd>${s.ta ? `<dt>TA</dt><dd>${esc(s.ta)} mmHg</dd>` : ''}${s.fc != null ? `<dt>FC</dt><dd>${s.fc} lpm</dd>` : ''}${s.fr != null ? `<dt>FR</dt><dd>${s.fr} rpm</dd>` : ''}${s.temp != null ? `<dt>Temp</dt><dd>${s.temp} °C</dd>` : ''}${s.sat != null ? `<dt>SatO₂</dt><dd>${s.sat} %</dd>` : ''}${s.glucosa != null ? `<dt>Glucosa</dt><dd>${s.glucosa} mg/dL</dd>` : ''}<dt>Registró</dt><dd>${esc(s.registro)}</dd></dl>` : '<p class="empty">Sin registros.</p>';

// Notas que el usuario dejó abiertas (las demás se muestran contraídas en una barra con su resumen).
const notasAbiertas = new Set();
function resumenNota(n) {
  let c = {}; try { c = n.campos ? JSON.parse(n.campos) : {}; } catch {}
  const t = c.diagnostico || n.diagnostico || c.seguimiento || c.interrogatorio || c.motivo || n.subjetivo || '';
  return String(t).replace(/\s+/g, ' ').slice(0, 140);
}
// Ficha de identificación que encabeza todas las pestañas del paciente.
function fichaPantalla(p) {
  const e = edad(p.nacimiento), sexo = p.sexo === 'F' ? 'Femenino' : p.sexo === 'M' ? 'Masculino' : 'Otro';
  const alg = (p.alergias || []).filter((a) => a.activa !== 0).map((a) => a.sustancia || a.nombre || a.alergeno).filter(Boolean);
  const c = (l, v, cls = '') => `<div class="${cls}"><span>${l}</span><b>${v || '—'}</b></div>`;
  return `<div class="ficha" aria-label="Ficha de identificación"><h4>Ficha de identificación</h4><div class="fichag">
    ${c('Nombre', esc(p.nombre + ' ' + p.apellidos), 'w2')}${c('Registro', esc(p.expediente))}${c('Edad', `${e.v} ${esc(e.u)}`)}${c('Sexo', sexo)}${c('Nacimiento', p.nacimiento ? p.nacimiento.split('-').reverse().join('/') : '')}
    ${c('CURP', esc(p.curp || 'Pendiente'))}${c('Grupo sanguíneo', esc(p.sangre || ''))}${c('Área / cama', esc((p.area || '') + (p.cama ? ' · ' + p.cama : '')))}${c('Médico tratante', esc(p.tratante || 'Sin asignar'))}
    ${p.clinico !== false ? c('Alergias', alg.length ? `<span class="alg">${esc(alg.join(', '))}</span>` : 'Ninguna registrada', 'w2') : ''}</div></div>`;
}
function notaHtml(n, acciones = true) {
  const draft = n.estado === 'borrador', mia = n.autor_id === me.id;
  const abierta = !acciones || notasAbiertas.has('n' + n.id) || (draft && mia);
  return `<details class="note nota-c${draft ? ' draft' : ''}" id="nota-${n.id}" data-nid="n${n.id}"${abierta ? ' open' : ''}><summary><span class="flecha" aria-hidden="true">▸</span><b>${esc(n.tipo)}</b><span class="mut">${fecha(n.firmada || n.creada)}</span>
    <span>${esc(n.autor)}${n.especialidad ? ' · ' + esc(n.especialidad) : ''}</span>
    ${draft ? '<span class="borr">Borrador sin firmar</span>' : '<span class="firma">✓ Firmada</span>'}<span class="res">${esc(resumenNota(n))}</span></summary>
    ${seccionesNota(n) ? seccionesNota(n).map(([, l, , v]) => `<p><span class="k">${esc(l)}</span>${esc(v).replace(/\n/g, '<br>')}</p>`).join('') : `
    ${n.subjetivo ? `<p><span class="k">Subjetivo / padecimiento</span>${esc(n.subjetivo)}</p>` : ''}
    ${n.objetivo ? `<p><span class="k">Exploración física</span>${esc(n.objetivo)}</p>` : ''}
    ${n.diagnostico ? `<p><span class="k">Diagnóstico</span>${esc(n.diagnostico)}</p>` : ''}
    ${n.plan ? `<p><span class="k">Plan y tratamiento</span>${esc(n.plan)}</p>` : ''}
    ${n.pronostico ? `<p><span class="k">Pronóstico</span>${esc(n.pronostico)}</p>` : ''}`}
    ${(n.adendas || []).map((a) => `<div class="adenda"><span class="k">Adenda · ${fecha(a.fecha)} · ${esc(a.autor)}</span>${esc(a.texto)}</div>`).join('')}
    ${!draft ? firmaPantalla({ nombre: n.autor, profesion: n.profesion, universidad: n.universidad, cedula: n.cedula, cedula_esp: n.cedula_esp, especialidad: n.esp_autor || n.especialidad }, n.firmada, n.sello) : ''}
    ${!draft && acciones ? `<div class="row"><button data-prev="nota" data-id="${n.id}">Vista previa</button><button data-imp="nota" data-id="${n.id}">Imprimir</button></div>` : ''}
    ${acciones && esMed() && (draft ? mia : mia || edMed()) ? `<div class="row">${draft ? `<button data-act="editNota" data-id="${n.id}">Editar</button><button class="btn" data-act="firmarNota" data-id="${n.id}">Firmar</button><button class="danger" data-act="borrarNota" data-id="${n.id}">Descartar</button>`
      : `<button data-act="adenda" data-id="${n.id}">Agregar adenda</button><button data-act="verificar" data-id="${n.id}">Verificar integridad</button>`}</div>` : ''}
    ${acciones && !draft && (me.rol === 'enfermeria' || (esMed() && !mia && !edMed())) ? `<div class="row"><button data-act="verificar" data-id="${n.id}">Verificar integridad</button></div>` : ''}</details>`;
}
// Notas de seguimiento firmadas antes (tabla de opiniones) se muestran junto a las notas médicas.
function opinionHtml(o, i) {
  const abierta = notasAbiertas.has('o' + o.id);
  return `<details class="note nota-c opinion" id="opi-${o.id}" data-nid="o${o.id}"${abierta ? ' open' : ''}><summary><span class="flecha" aria-hidden="true">▸</span><b>Nota de seguimiento</b><span class="mut">${fecha(o.fecha)}</span><span>${esc(o.autor)}${o.especialidad ? ' · ' + esc(o.especialidad) : ''}</span><span class="firma">✓ Firmada</span><span class="res">${esc(String(o.texto).replace(/\s+/g, ' ').slice(0, 140))}</span></summary>
    <p>${esc(o.texto).replace(/\n/g, '<br>')}</p>${firmaPantalla(o.perfil || { nombre: o.autor }, o.fecha, o.sello)}
    <div class="row"><button data-prev="opinion" data-id="${o.id}">Vista previa</button><button data-imp="opinion" data-id="${o.id}">Imprimir</button></div></details>`;
}
document.addEventListener('toggle', (e) => { const d = e.target; if (d.matches?.('details.nota-c')) { if (d.open) notasAbiertas.add(d.dataset.nid); else notasAbiertas.delete(d.dataset.nid); } }, true);
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-notastodas]'); if (!b) return;
  const abrir = b.dataset.notastodas === 'abrir';
  document.querySelectorAll('details.nota-c').forEach((d) => { d.open = abrir; });
});

// ---------- notas médicas conforme a la NOM-004-SSA3-2012 ----------
const TIPOS_NOTA_NUEVA = TIPOS_NOTA.filter((t) => NOM004.NOTAS[t]);
const svTexto = (s = {}) => NOM004.SIGNOS.filter(([k]) => s[k]).map(([k, l]) => `${l}: ${s[k]}`).join(' · ');
function formNota(p, n) {
  const tipo = n ? n.tipo : notaTipo, def = NOM004.NOTAS[tipo] || NOM004.NOTAS['Nota de evolución'];
  let c = {};
  try { c = n?.campos ? JSON.parse(n.campos) : {}; } catch {}
  if (n && !n.campos) c = { interrogatorio: n.subjetivo, exploracion: n.objetivo, resumen: n.subjetivo, diagnostico: n.diagnostico, tratamiento: n.plan, plan: n.plan, pronostico: n.pronostico };
  const hoy = p.signos[0] && p.signos[0].fecha.slice(0, 10) === new Date().toISOString().slice(0, 10) ? p.signos[0] : null;
  if (c.evolucion && c.interrogatorio === undefined) c.interrogatorio = c.evolucion;
  const sv = c.signos || (hoy ? { ta: hoy.ta, fc: hoy.fc, fr: hoy.fr, temp: hoy.temp, sat: hoy.sat, peso: hoy.peso, talla: hoy.talla } : {});
  const ob = (x) => x ? ' <span class="ob" title="Obligatorio para firmar">*</span>' : '';
  const campos = def.campos.map(([k, l, t, req, ayuda = '', ini = '']) => {
    const v = c[k] ?? ini;
    if (t === 'signos') return `<fieldset class="svnota"><legend>${esc(l)}${ob(req)}${hoy && !c.signos ? ' <span class="mut">· tomados de la toma de hoy</span>' : ''}</legend><div class="fgrid">${NOM004.SIGNOS.map(([x, lx]) => `<label>${esc(lx)}<input name="sv_${x}" value="${esc(sv[x] ?? '')}"></label>`).join('')}</div></fieldset>`;
    if (t === 'meds') { const lm = Array.isArray(c[k + '_meds']) ? c[k + '_meds'] : (c[k] ? [{ m: c[k], d: '', du: '' }] : []); return `<div class="full medsnota"><span class="lbl">${esc(l)}${ob(req)}</span>${filasMeds(lm)}</div>`; }
    if (t === 'area') return `<label class="full"><span>${esc(l)}${ob(req)}</span><textarea name="c_${k}" placeholder="${esc(ayuda)}">${esc(v)}</textarea></label>`;
    if (t === 'fecha') return `<label><span>${esc(l)}${ob(req)}</span><input type="date" name="c_${k}" value="${esc(v)}"></label>`;
    return `<label class="full"><span>${esc(l)}${ob(req)}</span><input name="c_${k}" value="${esc(v)}" placeholder="${esc(ayuda)}"></label>`;
  }).join('');
  return `<form class="card" data-form="nota"><h3>${n ? 'Editar borrador' : 'Nueva nota'}</h3>
    <label>Tipo de nota<select name="tipo" data-notatipo ${n ? 'disabled' : ''}>${opts(TIPOS_NOTA_NUEVA, tipo)}</select></label>
    <p class="nomref">Apartados de la ${esc(def.ref)}. <span class="ob">*</span> obligatorio para firmar. Escribe sin abreviaturas (NOM-004 5.11). La fecha, la hora, tu nombre completo y tu firma se agregan al firmar.</p>
    <div class="nomcampos">${campos}</div>
    <div class="row"><button class="btn" name="accion" value="firmar">Firmar nota</button><button name="accion" value="borrador">Guardar borrador</button>${n ? '<button type="button" data-act="cancelEdit">Cancelar edición</button>' : ''}
    <span class="mut">Una nota firmada no se puede cambiar. Solo admite adendas.</span></div></form>`;
}
function leerNota(f) {
  const tipo = f.querySelector('[name=tipo]').value, def = NOM004.NOTAS[tipo], c = {};
  for (const [k, , t] of def.campos) {
    if (t === 'signos') c.signos = Object.fromEntries(NOM004.SIGNOS.map(([x]) => [x, (f.querySelector(`[name=sv_${x}]`)?.value || '').trim()]));
    else if (t === 'meds') { const v = (n) => [...f.querySelectorAll(`[name=${n}]`)].map((i) => i.value.trim()); const m = v('med_m'), d = v('med_d'), du = v('med_du'); c[k + '_meds'] = m.map((x, i) => ({ m: x, d: d[i] || '', du: du[i] || '' })).filter((x) => x.m); c[k] = NOM004.medsTexto(c[k + '_meds']); }
    else c[k] = (f.querySelector(`[name=c_${k}]`)?.value || '').trim();
  }
  return { tipo, campos: c };
}
document.addEventListener('change', (e) => {
  if (!e.target.matches('[data-notatipo]')) return;
  // Conserva lo ya escrito en los apartados que se llaman igual en el nuevo tipo de nota.
  const f = e.target.form, previo = leerNota(Object.assign(f, {})); notaTipo = e.target.value;
  f.outerHTML = formNota(ch, null);
  const nf = $('[data-form=nota]');
  for (const [k, v] of Object.entries(previo.campos)) {
    if (k.endsWith('_meds')) continue;
    if (k === 'signos') { for (const [x, y] of Object.entries(v)) { const i = nf.querySelector(`[name=sv_${x}]`); if (i && y) i.value = y; } continue; }
    const i = nf.querySelector(`[name=c_${k}]`); if (i && v) i.value = v;
  }
});
// Apartados de una nota para pantalla e impresión.
function seccionesNota(n) {
  let c = null; try { c = n.campos ? JSON.parse(n.campos) : null; } catch {}
  const def = NOM004.NOTAS[n.tipo];
  if (!c || !def) return null;
  // Notas firmadas antes de separar interrogatorio y exploración conservan su apartado de evolución.
  const viejo = c.evolucion && !def.campos.some(([k]) => k === 'evolucion') ? [['evolucion', 'Evolución y actualización del cuadro clínico', 'area', c.evolucion]] : [];
  return viejo.concat(def.campos.map(([k, l, t]) => [k, l, t, t === 'signos' ? svTexto(c.signos) : (t === 'fecha' && c[k] ? c[k].split('-').reverse().join('/') : c[k])])).filter((x) => x[3]);
}

// ---------- hojas del expediente: admisión, consentimientos e intervención quirúrgica ----------
// Se llenan en el sistema, se firman con la contraseña de quien las captura y se imprimen con el diseño
// de las hojas del hospital para recabar las firmas autógrafas (paciente, familiar, testigos).
let fxForm = null;
const FX = {
  admision: { titulo: 'Admisión hospitalaria', roles: ['medico', 'enfermeria', 'recepcion'], campos: (p) => [
    ['ingreso', 'Fecha de ingreso', 'f', localISO().slice(0, 10)], ['hora', 'Hora de ingreso', 'h', localISO().slice(11, 16)], ['egreso', 'Fecha de egreso', 'f', ''],
    ['ocupacion', 'Ocupación', 'c', ''], ['telefono', 'Teléfono', 'c', p.telefono || ''], ['domicilio', 'Domicilio', 'c', p.direccion || ''],
    ['acompana', 'Persona que lo acompaña', 'c', ''], ['parentesco', 'Parentesco con el paciente', 'c', ''], ['responsable', 'Persona responsable del paciente', 'c', ''],
    ['refiere', 'Médico que lo refiere', 'c', ''], ['servicio', 'Servicio a través del cual ingresa', 'c', p.area || ''], ['dx_ingreso', 'Diagnóstico de ingreso', 'a', dxActivo(p)],
    ['presupuesto_total', 'Presupuesto aproximado por gastos totales', 'c', ''], ['presupuesto_diario', 'Presupuesto aproximado por gastos diarios', 'c', ''],
    ['tratante', 'Médico tratante', 'c', p.tratante || ''], ['aportacion', 'Aportación inicial $', 'c', ''], ['dx_egreso', 'Diagnóstico de egreso', 'a', ''],
    ['familiar', 'Nombre del familiar responsable (quien firma el compromiso de pago)', 'c', ''], ['testigo', 'Nombre del testigo', 'c', '']] },
  consentimiento: { titulo: 'Carta de consentimiento de atención médica', roles: ['medico'], campos: (p) => [
    ['diagnostico', 'Diagnóstico', 'a', dxActivo(p)], ['procedimiento', 'Procedimiento(s) propuesto(s)', 'a', ''], ['medico', 'Médico cirujano autorizado (Dr./Dra.)', 'c', me.nombre],
    ['paciente_firma', 'Nombre de quien firma (paciente o responsable legal)', 'c', `${p.nombre} ${p.apellidos}`], ['testigo1', 'Nombre del testigo 1', 'c', ''], ['testigo2', 'Nombre del testigo 2', 'c', ''],
    ['cirujano', 'Nombre del cirujano', 'c', me.nombre], ['anestesiologo', 'Nombre del anestesiólogo', 'c', ''], ['fecha_hora', 'Fecha y hora', 'dt', localISO()]] },
  transfusion: { titulo: 'Consentimiento informado para la transfusión sanguínea', roles: ['medico'], campos: (p) => [
    ['quien', 'Nombre de quien otorga el consentimiento', 'c', `${p.nombre} ${p.apellidos}`], ['edad', 'Edad (años)', 'c', String(edad(p.nacimiento).v)], ['ine', 'Número de INE', 'c', ''], ['domicilio', 'Domicilio', 'c', p.direccion || ''],
    ['medico', 'Atendido por el (la) Dr. (Dra.)', 'c', me.nombre], ['dia', 'El día', 'f', localISO().slice(0, 10)], ['elementos', 'Elementos sanguíneos a transfundir', 'a', ''],
    ['laboratorio', 'Resultados de laboratorio', 'a', ''], ['diagnostico', 'Diagnóstico clínico', 'a', dxActivo(p)], ['decision', 'Decisión del paciente', ['Acepto el procedimiento', 'Rechazo el procedimiento', 'Pendiente (se marca a mano)'], 'Pendiente (se marca a mano)'],
    ['testigo', 'Nombre del testigo', 'c', '']] },
  quirurgica: { titulo: 'Autorización, solicitud y registro de intervención quirúrgica', roles: ['medico'], campos: (p) => [
    ['@', 'Datos de la solicitud'], ['servicio', 'Servicio', 'c', p.especialidad || ''], ['cama', 'Cama número', 'c', p.cama || ''], ['fecha_solicitud', 'Fecha de solicitud', 'f', localISO().slice(0, 10)], ['fecha_solicitada', 'Fecha solicitada', 'f', ''], ['hora_deseada', 'Hora deseada', 'h', ''],
    ['@', 'Solicitud de operación'], ['dx_preop', 'Diagnóstico preoperatorio', 'a', dxActivo(p)], ['op_proyectada', 'Operación proyectada', 'a', ''], ['caracter', 'Carácter', ['Efectiva', 'Urgencia'], 'Efectiva'],
    ['ayudante1', 'Ayudante 1°', 'c', ''], ['ayudante2', 'Ayudante 2°', 'c', ''], ['ayudante3', 'Ayudante 3°', 'c', ''], ['sangre_tipo', 'Sangre tipo', 'c', p.sangre || ''], ['sangre_grupo', 'Grupo', 'c', ''],
    ['sangre_quirofano', 'En quirófano (ml)', 'c', ''], ['sangre_reserva', 'En reserva (ml)', 'c', ''], ['anestesia_sugerida', 'Anestesia sugerida', ['', 'Local', 'Regional', 'General'], ''],
    ['@', 'Programación del quirófano'], ['prog_dia', 'Día', 'f', ''], ['prog_hora', 'Hora', 'h', ''], ['prog_sala', 'Sala', 'c', ''],
    ['@', 'Registro de operación (se puede llenar después, en una nueva hoja)'], ['dx_postop', 'Diagnóstico postoperatorio', 'a', ''], ['op_efectuada', 'Operación efectuada', 'a', ''], ['histopatologico', 'Examen histopatológico transoperatorio solicitado e informe', 'a', ''],
    ['anestesia_admin', 'Anestesia administrada', 'c', ''], ['anestesiologo', 'Anestesiólogo', 'c', ''], ['gasas', 'Cuenta de gasas y canalizaciones realizada por', 'c', ''],
    ['@', 'Reverso: descripción de la operación'], ['tecnica', '(1) Descripción de la técnica', 'a', ''], ['hallazgos', '(2) Hallazgos operatorios', 'a', ''], ['complicaciones', '(3) Complicaciones transoperatorias', 'a', ''], ['observaciones', '(4) Observaciones', 'a', ''],
    ['comentario', 'Comentario final', 'a', ''], ['dicto', 'Dictó la operación', 'c', '']] },
};
function dxActivo(p) { return (p.diagnosticos || []).filter((x) => x.activo !== 0).map((x) => `${x.cie10 ? x.cie10 + ' ' : ''}${x.descripcion}`).join('; '); }
const fxDe = (p, tipo) => (p.formatos || []).filter((f) => f.tipo === tipo);
const fxPuede = (tipo) => FX[tipo].roles.includes(me.rol) && (me.rol !== 'medico' || ch?.puede_editar !== false);
function fxFormulario(p, tipo) {
  const prev = fxDe(p, tipo).pop()?.datos || {};
  const cuerpo = FX[tipo].campos(p).map(([k, l, t, ini]) => {
    if (k === '@') return `<h4 class="full">${esc(l)}</h4>`;
    const v = prev[k] ?? ini ?? '';
    if (Array.isArray(t)) return `<label>${esc(l)}<select name="${k}">${opts(t, v)}</select></label>`;
    if (t === 'a') return `<label class="full">${esc(l)}<textarea name="${k}">${esc(v)}</textarea></label>`;
    const ty = t === 'f' ? 'date' : t === 'h' ? 'time' : t === 'dt' ? 'datetime-local' : 'text';
    return `<label>${esc(l)}<input type="${ty}" name="${k}" value="${esc(v)}"></label>`;
  }).join('');
  return `<form class="card" data-form="fx" data-tipo="${tipo}"><h3>${esc(FX[tipo].titulo)}</h3>
    <p class="mut">${prev && Object.keys(prev).length ? 'Viene prellenado con la última hoja de este tipo; corrige lo que cambió. ' : ''}Al firmar queda guardado sin cambios y se abre para imprimir y recabar las firmas autógrafas.</p>
    <div class="fgrid fxgrid">${cuerpo}</div><div class="row"><button class="btn">Firmar y ver vista previa</button><button type="button" data-fxcerrar>Cancelar</button></div></form>`;
}
function vistaHojasExp(p) {
  const tarjetas = [
    ['hf', 'Hoja frontal', 'Siempre al inicio del expediente', 'tab'], ['hc:general', 'Historia clínica general', 'Frente y reverso', 'hc'], ['hc:pediatrica', 'Historia clínica pediátrica', 'Perinatales, vacunas y desarrollo', 'hc'], ['hc:ginecologica', 'Historia clínica ginecológica', 'Gineco-obstétricos y embarazos', 'hc'],
    ['admision', 'Admisión hospitalaria', 'Con compromiso de pago', 'fx'], ['consentimiento', 'Carta de consentimiento de atención médica', '2 hojas', 'fx'], ['transfusion', 'Consentimiento para transfusión sanguínea', 'Con folio', 'fx'], ['quirurgica', 'Autorización, solicitud y registro de intervención quirúrgica', 'Con reverso de técnica quirúrgica', 'fx']];
  const visibles = me.rol === 'recepcion' ? tarjetas.filter(([k]) => k === 'admision') : tarjetas;
  const grid = `<div class="card"><h3>Hojas del expediente clínico</h3><div class="fxcards">${visibles.map(([k, t, sub, modo]) => {
    const n = modo === 'fx' ? fxDe(p, k).length : modo === 'hc' ? docsDe(p, 'historia').filter((d) => (d.datos.hc_tipo || 'general') === k.split(':')[1]).length : null;
    const puede = modo === 'fx' ? fxPuede(k) : modo === 'hc' ? edMed() : true;
    return `<div class="fxc"><b>${esc(t)}</b><small>${esc(sub)}${n !== null ? ` · ${n} firmada${n === 1 ? '' : 's'}` : ''}</small>${puede ? `<button type="button" class="${modo === 'fx' && fxForm === k ? 'btn' : ''}" data-fxabrir="${k}">${modo === 'fx' ? (fxForm === k ? 'Llenando…' : 'Llenar') : 'Abrir'}</button>` : ''}</div>`;
  }).join('')}</div></div>`;
  const form = fxForm && fxPuede(fxForm) ? fxFormulario(p, fxForm) : '';
  const lista = (p.formatos || []).length ? `<div class="card"><h3>Hojas firmadas</h3>${[...p.formatos].reverse().map((f) => `<div class="note"><header><b>${esc(FX[f.tipo]?.titulo || f.tipo)}</b><span class="tag">Folio ${f.folio}</span><span class="tag ok">✓ Firmada</span><span class="mut">${esc(f.autor)} · ${fecha(f.fecha)}</span></header>
    <div class="row"><button data-prev="fx" data-id="${f.id}">Vista previa</button><button data-imp="fx" data-id="${f.id}">Imprimir</button></div></div>`).join('')}</div>` : '';
  return grid + form + lista;
}
document.addEventListener('click', (e) => {
  const a = e.target.closest('[data-fxabrir]'), c = e.target.closest('[data-fxcerrar]');
  if (c) { fxForm = null; return render(); }
  if (!a) return;
  const k = a.dataset.fxabrir;
  if (k === 'hf') { tab = 'hf'; return render(); }
  if (k.startsWith('hc:')) { hcTipo = k.split(':')[1]; tab = 'hc'; render(); return $('[data-form=docsuelto][data-tipo=historia]')?.scrollIntoView({ block: 'start' }); }
  fxForm = fxForm === k ? null : k; render(); $('[data-form=fx]')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
});
const encHosp = (t) => `<div class="fh fxh"><img src="/img/logo.png" alt=""><div class="dr"><b>${esc(t)}</b></div><div class="hs">HOSPITAL DE<small>ESPECIALIDADES MÉDICAS</small>AHUALULCO</div></div>`;
const lnx = (l, v, cls = '') => `<div class="lnx ${cls}"><span>${l}</span><b>${up(v) || '&nbsp;'}</b></div>`;
const fdmy = (x) => (x ? x.slice(0, 10).split('-').reverse().join('/') : '');
const firmaLinea = (rol, nombre = '') => `<div class="fl"><b>${up(nombre) || '&nbsp;'}</b><span>${rol}</span></div>`;
const selloFx = (f) => `<p class="selloimp">Capturó y firmó electrónicamente: ${esc(f.autor)} · ${fecha(f.fecha)} · folio ${f.folio} · sello ${esc(f.sello.slice(0, 24))}</p>`;
function hojaFx(p, f) {
  const d = f.datos, e = edad(p.nacimiento), sexo = p.sexo === 'F' ? 'Femenino' : p.sexo === 'M' ? 'Masculino' : 'Otro', nombre = `${p.nombre} ${p.apellidos}`;
  if (f.tipo === 'admision') return `<section class="hoja fx">${encHosp('Admisión hospitalaria')}
    <div class="fxder">${lnx('Fecha de ingreso', fdmy(d.ingreso))}${lnx('Hora de ingreso', d.hora)}${lnx('Fecha de egreso', fdmy(d.egreso))}</div>
    <div class="fx3">${lnx('Nombre', nombre)}${lnx('Edad', `${e.v} ${e.u}`)}${lnx('Sexo', sexo)}</div><div class="fx2">${lnx('Ocupación', d.ocupacion)}${lnx('Tel.', d.telefono)}</div>
    ${lnx('Domicilio', d.domicilio)}${lnx('Persona que lo acompaña', d.acompana)}${lnx('Parentesco con el paciente', d.parentesco)}${lnx('Persona responsable del paciente', d.responsable)}${lnx('Médico que lo refiere', d.refiere)}${lnx('Servicio a través del cual ingresa', d.servicio)}
    ${lnx('Diagnóstico de ingreso', d.dx_ingreso, 'alto')}${lnx('Presupuesto aprox. por gastos totales', d.presupuesto_total)}${lnx('Presupuesto aprox. por gastos diarios', d.presupuesto_diario)}${lnx('Médico tratante', d.tratante)}${lnx('Aportación inicial $', d.aportacion)}${lnx('Diagnóstico de egreso', d.dx_egreso, 'alto')}
    <p class="fxtxt">Yo <u>&nbsp;${up(d.familiar) || '&nbsp;'.repeat(60)}&nbsp;</u> me comprometo a pagar incondicionalmente al momento de su alta, los gastos generados de la atención médica proporcionada por el Hospital de Especialidades Médicas Ahualulco a mi paciente <u>&nbsp;${up(nombre)}&nbsp;</u> y a su vez estoy consciente de que, al no cubrirlo, estos causarán intereses moratorios del tipo de la tasa bancaria vigente.</p>
    <div class="fxfirmas">${firmaLinea('Nombre y firma · Familiar responsable', d.familiar)}${firmaLinea('Nombre y firma · Testigo', d.testigo)}</div>${selloFx(f)}</section>`;
  if (f.tipo === 'consentimiento') {
    const cl = (n, t) => `<li><b>${n}.-</b> ${t}</li>`;
    return `<section class="hoja fx pg">${encHosp('Carta de consentimiento de atención médica')}
    <p class="fxtxt"><b>PACIENTE:</b> Usted tiene el derecho a ser informado acerca de su enfermedad, así como de los procedimientos diagnósticos, médicos o quirúrgicos necesarios de su padecimiento, antes de otorgar o negar su consentimiento, así como de las consecuencias de ello. Esta declaración no pretende alarmarlo ni amedrentarlo, es simplemente un esfuerzo por informarlo mejor.</p>
    ${lnx('Nombre del paciente', nombre)}${lnx('Diagnóstico', d.diagnostico, 'alto')}${lnx('Procedimiento(s) propuesto(s)', d.procedimiento, 'alto')}
    <ol class="fxcl">${cl(1, `Por consiguiente autorizo que el Dr.(a) <u>&nbsp;${up(d.medico)}&nbsp;</u>, médico cirujano o titular suplente y sus asistentes asignados por el Hospital, realicen los procedimientos quirúrgicos y terapéuticos que consideren necesarios en el ejercicio de su juicio profesional.`)}
    ${cl(2, 'Consiento en la administración de anestesia general, regional o local aplicada por o bajo la dirección del médico cirujano, así como el uso de drogas anestésicas.')}
    ${cl(3, 'Entiendo que el médico cirujano puede descubrir otros trastornos o enfermedades diferentes a los que fueron planeados y autorizo a él y a sus ayudantes a realizar los procedimientos que sean requeridos según su valoración profesional.')}
    ${cl(4, 'Así como puede haber riesgos y peligros por dejar mi padecimiento actual sin tratamiento, también existen riesgos y peligros relacionados con los procedimientos quirúrgicos de mi caso específico como son: hemorragia, infección, lesión nerviosa, formación de adherencias, perforación intestinal, paro cardiaco y otros eventos relacionados con cualquier procedimiento médico quirúrgico.')}
    ${cl(5, 'Entiendo que el uso de anestesia puede provocar complicaciones como trastornos respiratorios, reacciones alérgicas, hepatitis, parálisis, trastornos cerebrales e incluso la muerte. Comprendo que la anestesia encierra riesgos y accidentes adicionales, pero pido que sea realizada para el alivio y protección contra el dolor durante mi tratamiento.')}
    ${cl(6, 'Consiento que se me administre sangre y sus derivados y/o los medicamentos y terapia que consideren necesarios, a juicio del médico titular o suplente designados. En caso de que por profesar una religión no se me permita la transfusión de sangre y sus derivados, me comprometo a presentar una constancia expedida por las autoridades de mi congregación, bajo mi responsabilidad.')}</ol></section>
    <section class="hoja fx">${encHosp('Carta de consentimiento de atención médica')}<ol class="fxcl" start="7">
    ${cl(7, 'Se me ofrecen todas las facilidades para preguntar acerca de mi enfermedad, los diferentes tipos de anestesia y de tratamiento, procedimientos que serán utilizados, riesgos y accidentes implicados. Comprendo que la práctica de la medicina y la cirugía no son ciencias exactas y reconozco que no se me ha asegurado ni garantizado nada con relación a los resultados del tratamiento(s), procedimiento(s) y operaciones mencionadas; es posible que el padecimiento pueda regresar después del mismo.')}
    ${cl(8, 'Entiendo y acepto que en caso de existir, previo a la realización de mi cirugía, una URGENCIA QUIRÚRGICA que ponga en riesgo la vida de otro paciente, mi cirugía puede ser diferida y reprogramada en breve.')}
    ${cl(9, 'Considero contar con la información suficiente para otorgar este consentimiento informado y confirmo que me han explicado esta forma en todos sus detalles, que he leído o me han leído, que los espacios en blanco fueron llenados en mi presencia y que entiendo su contenido.')}</ol>
    <div class="fxfirmas uno">${firmaLinea('Nombre y firma del paciente', d.paciente_firma)}</div>
    <div class="fxfirmas">${firmaLinea('Nombre y firma del testigo', d.testigo1)}${firmaLinea('Nombre y firma del testigo', d.testigo2)}</div>
    <div class="fxfirmas">${firmaLinea('Nombre y firma del cirujano', d.cirujano)}${firmaLinea('Nombre y firma del anestesiólogo', d.anestesiologo)}</div>
    ${lnx('Fecha y hora', d.fecha_hora ? fdmy(d.fecha_hora) + ' ' + d.fecha_hora.slice(11, 16) : '')}${selloFx(f)}</section>`;
  }
  if (f.tipo === 'transfusion') {
    const ac = d.decision === 'Acepto el procedimiento' ? 'X' : '&nbsp;', re = d.decision === 'Rechazo el procedimiento' ? 'X' : '&nbsp;';
    return `<section class="hoja fx">${encHosp('Consentimiento informado para la transfusión sanguínea')}
    <div class="fxfolio"><div><span>Folio</span><b>Nº ${String(f.folio).padStart(4, '0')}</b></div><div><span>Fecha</span><b>${fdmy(f.fecha.slice(0, 10) === d.dia ? d.dia : localISO(new Date(f.fecha)).slice(0, 10))}</b></div></div>
    <p class="fxtxt">Yo, <u>&nbsp;${up(d.quien)}&nbsp;</u> de <u>&nbsp;${up(d.edad)}&nbsp;</u> años de edad, que me identifico con la INE número <u>&nbsp;${up(d.ine) || '&nbsp;'.repeat(30)}&nbsp;</u> y domicilio en <u>&nbsp;${up(d.domicilio)}&nbsp;</u>, por medio del presente documento hago constar lo siguiente:</p>
    <ul class="fxtxt"><li>Que he acudido al HOSPITAL DE ESPECIALIDADES MÉDICAS AHUALULCO, donde he sido atendido por el (la) Dr. (Dra.) <u>&nbsp;${up(d.medico)}&nbsp;</u> el día <u>&nbsp;${fdmy(d.dia)}&nbsp;</u>.</li>
    <li>Que se me ha explicado la necesidad de que me sean transfundidos los siguientes elementos sanguíneos: <u>&nbsp;${up(d.elementos)}&nbsp;</u>.</li>
    <li>Esto con base en los resultados de laboratorio obtenidos, que son los siguientes: <u>&nbsp;${up(d.laboratorio)}&nbsp;</u>.</li>
    <li>Tomando en cuenta mi diagnóstico clínico, que se detalla a continuación: <u>&nbsp;${up(d.diagnostico)}&nbsp;</u>.</li></ul>
    <p class="fxtxt"><b>Reconozco:</b></p><ul class="fxtxt"><li>Que se me brindó la oportunidad de hacer preguntas y aclarar mis dudas respecto al procedimiento, mismas que fueron contestadas por personal de salud capacitado.</li>
    <li>Que entiendo que el cruce de pilotos genera costos.</li><li>Que por propia voluntad y con pleno conocimiento de causa, consiento la transfusión que se me ha indicado y autorizo al personal de salud del Hospital de Especialidades Médicas Ahualulco a atender las complicaciones que de esta pudieran surgir.</li>
    <li>Una vez que se me han explicado los beneficios y posibles complicaciones de la transfusión:</li></ul>
    <div class="fxdec"><span>( ${ac} ) <b>Acepto el procedimiento</b></span><span>( ${re} ) <b>Rechazo el procedimiento</b></span></div>
    <div class="fxfirmas">${firmaLinea('Firma del paciente', d.quien)}${firmaLinea('Firma de testigo', d.testigo)}</div><div class="fxfirmas uno">${firmaLinea('Firma del médico', d.medico)}</div>${selloFx(f)}</section>`;
  }
  if (f.tipo === 'quirurgica') {
    const fila = (cs) => `<tr>${cs.map(([l, v, sp]) => `<td${sp ? ` colspan="${sp}"` : ''}><span>${l}</span><b>${up(v) || '&nbsp;'}</b></td>`).join('')}</tr>`;
    const mk = (v, x) => (v === x ? 'X' : '\u00a0\u00a0');
    return `<section class="hoja fx pg">${encHosp('Autorización, solicitud y registro de intervención quirúrgica')}
    <table class="fxt">${fila([['Servicio', d.servicio, 2], ['Cama número', d.cama]])}${fila([['Fecha de solicitud', fdmy(d.fecha_solicitud)], ['Fecha solicitada', fdmy(d.fecha_solicitada)], ['Hora deseada', d.hora_deseada]])}</table>
    <div class="fxst">Autorización del paciente</div><p class="fxtxt">Autorizo a los médicos del Hospital de Especialidades Médicas Ahualulco para que efectúen las intervenciones quirúrgicas que sean necesarias para el alivio o curación de mi padecimiento, en la inteligencia de que no desconozco los riesgos a que quedo sujeto por el padecimiento quirúrgico y anestésico.</p>
    <div class="fxfirmas">${firmaLinea('Nombre y firma del paciente', nombre)}${firmaLinea('Firma de la persona legalmente responsable')}</div>
    <div class="fxst">Solicitud de operación</div><table class="fxt">${fila([['Diagnóstico preoperatorio', d.dx_preop, 3]])}${fila([['Operación proyectada', d.op_proyectada, 3]])}
    ${fila([['Efectiva', `( ${mk(d.caracter, 'Efectiva')} )`], ['Urgencia', `( ${mk(d.caracter, 'Urgencia')} )`], ['Ayudante 1°', d.ayudante1]])}${fila([['Ayudante 2°', d.ayudante2], ['Ayudante 3°', d.ayudante3], ['Sangre tipo / grupo', [d.sangre_tipo, d.sangre_grupo].filter(Boolean).join(' · ')]])}
    ${fila([['En quirófano (ml)', d.sangre_quirofano], ['En reserva (ml)', d.sangre_reserva], ['Anestesia sugerida', `Local ( ${mk(d.anestesia_sugerida, 'Local')} ) Regional ( ${mk(d.anestesia_sugerida, 'Regional')} ) General ( ${mk(d.anestesia_sugerida, 'General')} )`]])}</table>
    <div class="fxfirmas uno">${firmaLinea('Firma del jefe de servicio')}</div>
    <div class="fxst">Programación del quirófano</div><table class="fxt">${fila([['Día', fdmy(d.prog_dia)], ['Hora', d.prog_hora], ['Sala', d.prog_sala]])}</table><div class="fxfirmas uno">${firmaLinea('Firma del encargado del quirófano')}</div>
    <div class="fxst">Registro de operación</div><table class="fxt">${fila([['Diagnóstico postoperatorio', d.dx_postop, 3]])}${fila([['Operación efectuada', d.op_efectuada, 3]])}${fila([['Examen histopatológico transoperatorio solicitado e informe', d.histopatologico, 3]])}
    ${fila([['Anestesia administrada', d.anestesia_admin], ['Anestesiólogo', d.anestesiologo, 2]])}${fila([['Cuenta de gasas y canalizaciones realizada por', d.gasas, 3]])}</table>
    <div class="fxfirmas uno">${firmaLinea('Firma del cirujano', f.autor)}</div>${selloFx(f)}</section>
    <section class="hoja fx"><div class="fxrev"><div class="fxrevt">Descripción de técnica (1), hallazgos operatorios (2), complicaciones transoperatorias (3) y observaciones (4)</div>
    <div class="fxrevc">${[['(1) Técnica', d.tecnica], ['(2) Hallazgos operatorios', d.hallazgos], ['(3) Complicaciones transoperatorias', d.complicaciones], ['(4) Observaciones', d.observaciones]].map(([l, v]) => `<p><b>${l}:</b> ${esc(v || '').replace(/\n/g, '<br>')}</p>`).join('')}</div>
    <div class="fxrevt izq">Comentario final</div><div class="fxrevc corto">${esc(d.comentario || '').replace(/\n/g, '<br>')}</div></div>
    <div class="fxfirmas">${firmaLinea('Dictó la operación', d.dicto)}${firmaLinea('Firma del cirujano', f.autor)}</div></section>`;
  }
  return '';
}

// Resumen con menú lateral: historias clínicas, notas y notas de seguimiento ordenadas por fecha (más reciente primero).
function resumenConMenu(p, cuerpo) {
  const hc = (typeof docsDe === 'function' ? docsDe(p, 'historia') : []).map((d) => ({ f: d.fecha, t: 'Historia clínica' + (d.datos.hc_tipo === 'pediatrica' ? ' pediátrica' : d.datos.hc_tipo === 'ginecologica' ? ' ginecológica' : ''), a: d.datos.medico?.nombre || '', ir: `hc:${d.a.id}:${d.id}` }));
  const notas = (p.notas || []).map((n) => ({ f: n.firmada || n.creada, t: n.tipo + (n.estado === 'borrador' ? ' (borrador)' : ''), a: n.autor, ir: `n:${n.id}` }));
  const seg = (p.opiniones || []).map((o) => ({ f: o.fecha, t: 'Nota de seguimiento', a: o.autor, ir: `o:${o.id}` }));
  const items = [...hc, ...notas, ...seg].sort((a, b) => String(b.f).localeCompare(String(a.f)));
  return `<div class="resgrid"><aside class="card resmenu"><h3>Historial de atención <span class="tag">${items.length}</span></h3>
    ${items.length ? `<ol>${items.map((x) => `<li><button type="button" data-irnota="${x.ir}"><small>${fecha(x.f)}</small><b>${esc(x.t)}</b><span>${esc(x.a)}</span></button></li>`).join('')}</ol>` : '<p class="empty">Todavía no hay historias ni notas.</p>'}</aside><div>${cuerpo}</div></div>`;
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-irnota]'); if (!b) return;
  const [k, x, y] = b.dataset.irnota.split(':');
  if (k === 'hc') { tab = 'hc'; render(); const h = hojaDe('doc', Number(y), Number(x)); if (h) vistaPrevia(h.html); return; }
  notasAbiertas.add((k === 'n' ? 'n' : 'o') + x); tab = 'not'; render();
  const el = document.getElementById((k === 'n' ? 'nota-' : 'opi-') + x); if (el) { el.open = true; el.scrollIntoView({ block: 'start', behavior: 'smooth' }); el.classList.add('resalta'); setTimeout(() => el.classList.remove('resalta'), 1600); }
});

// ---------- historia clínica: borrador y aviso de cambios sin guardar ----------
let hcSucio = false, hcAplicado = null;
const formHc = () => $('form[data-form=docsuelto][data-tipo=historia]');
function capturarHc(f) {
  return { hcTipo, campos: [...f.elements].filter((el) => el.name && el.type !== 'hidden' && el.type !== 'submit' && el.type !== 'button').map((el) => [el.name, el.type === 'checkbox' ? (el.checked ? '1' : '') : el.value]) };
}
function aplicarHc(f, b) {
  const cuenta = {}; for (const [n] of b.campos) cuenta[n] = (cuenta[n] || 0) + 1;
  const hay = (n) => f.querySelectorAll(`[name="${CSS.escape(n)}"]`).length;
  // Renglones dinámicos (tablas, antecedentes agregados, medicamentos) antes de poner los valores.
  for (const w of f.querySelectorAll('.tdin')) { const n = w.querySelector('tbody input')?.name; if (!n) continue; let g = 20; while (hay(n) < (cuenta[n] || 0) && g--) w.querySelector('[data-tdmas]').click(); }
  for (const pre of ['h', 'pp']) { const btn = f.querySelector(`[data-antmas="${pre}"]`); let g = 20; while (btn && hay(pre + 'x_n') < (cuenta[pre + 'x_n'] || 0) && g--) btn.click(); }
  { const btn = f.querySelector('[data-medmas]'); let g = 10; while (btn && !btn.hidden && hay('med_m') < (cuenta.med_m || 0) && g--) btn.click(); }
  const idx = {};
  for (const [n, v] of b.campos) {
    const i = idx[n] = (idx[n] ?? -1) + 1, el = f.querySelectorAll(`[name="${CSS.escape(n)}"]`)[i]; if (!el) continue;
    if (el.type === 'checkbox') el.checked = v === '1'; else el.value = v;
    if (el.matches('[data-sino]')) { const d = el.nextElementSibling; if (d) d.hidden = el.value !== 'SÍ'; }
  }
}
// Al pintar la historia clínica, se recupera el borrador guardado (una vez por paciente).
function recuperarBorradorHc() {
  const f = formHc(), b = ch?.borradores?.historia; if (!f || !b || hcAplicado === ch.id) return;
  hcAplicado = ch.id;
  if (b.datos.hcTipo && b.datos.hcTipo !== hcTipo) { hcTipo = b.datos.hcTipo; render(); }
  aplicarHc(formHc(), b.datos); hcSucio = false; toast('Se cargó tu borrador de la historia clínica');
}
async function guardarBorradorHc() {
  const f = formHc(); if (!f) return;
  await api(`/api/pacientes/${cur}/borradores/historia`, { method: 'PUT', body: { datos: capturarHc(f) } });
  hcSucio = false; ch.borradores = { ...(ch.borradores || {}), historia: { datos: capturarHc(f), actualizado: new Date().toISOString() } };
  const e = f.querySelector('.hcestado'); if (e) e.textContent = 'Borrador guardado el ' + fecha(new Date().toISOString());
  toast('Borrador guardado');
}
document.addEventListener('input', (e) => { if (e.target.closest('form[data-form=docsuelto][data-tipo=historia]')) hcSucio = true; });
document.addEventListener('change', (e) => { if (e.target.closest('form[data-form=docsuelto][data-tipo=historia]')) hcSucio = true; });
document.addEventListener('click', async (e) => {
  if (e.target.closest('[data-hcborrador]')) { try { await guardarBorradorHc(); } catch (er) { toast(er.message, true); } return; }
  if (e.target.closest('[data-hcdescartar]')) {
    if (!(await confirmar('Descartar borrador', 'Se borra el borrador guardado de esta historia clínica. Lo que no hayas firmado se pierde.', 'Descartar'))) return;
    await api(`/api/pacientes/${cur}/borradores/historia`, { method: 'DELETE' }); delete ch.borradores.historia; hcSucio = false; hcAplicado = ch.id; render(); toast('Borrador descartado');
  }
});
// Aviso al salir de la historia clínica con cambios sin guardar (pestañas, pacientes, menú y cierre de la página).
const NAV_SALIDA = '[data-tab],[data-qa],#pl button,[data-ini],#bSalir,#bCuenta,#bInicio,#bPortada,.tfull tr[data-pid],[data-irnota],[data-fxabrir],[data-vista],#bNuevo,.brand,#logoInicio';
document.addEventListener('click', async (e) => {
  if (!hcSucio || !formHc() || e.__hcOk) return;
  const el = e.target.closest(NAV_SALIDA); if (!el || el.closest('form[data-form=docsuelto]') || el.closest('dialog')) return;
  e.preventDefault(); e.stopImmediatePropagation();
  const r = await elegirSalidaHc();
  if (r === 'cancelar') return;
  if (r === 'guardar') { try { await guardarBorradorHc(); } catch (er) { toast(er.message, true); return; } }
  hcSucio = false;
  const ev = new MouseEvent('click', { bubbles: true, cancelable: true }); ev.__hcOk = true; el.dispatchEvent(ev);
}, true);
window.addEventListener('beforeunload', (e) => { if (hcSucio && formHc()) { e.preventDefault(); e.returnValue = ''; } });
function elegirSalidaHc() {
  return new Promise((res) => {
    let r = 'cancelar';
    openDlg(`<h3>Historia clínica sin guardar</h3><p>Tienes cambios en la historia clínica que no has guardado ni firmado. ¿Qué quieres hacer?</p>
      <div class="row"><button type="button" class="btn" data-salida="guardar">Guardar borrador y salir</button><button type="button" class="danger" data-salida="salir">Salir sin guardar</button></div>`, async () => {}, { ok: 'Seguir editando' });
    dlg.querySelectorAll('[data-salida]').forEach((b) => b.addEventListener('click', () => { r = b.dataset.salida; dlg.close(); }));
    dlg.addEventListener('close', () => setTimeout(() => res(r), 0), { once: true });
  });
}

const VISTAS = {
  res: (p) => resumenConMenu(p, VISTAS.resBase(p)),
  resBase: (p) => {
    const ult = p.notas.find((n) => n.estado === 'firmada');
    return `<div class="grid2">
      <div class="card"><h3>Alergias ${edClin() ? '<button class="link" data-act="addAlergia">+ Agregar</button>' : ''}</h3>
        ${p.alergias.length ? `<table><tbody>${p.alergias.map((a) => `<tr><td><b>${esc(a.sustancia)}</b><br><span class="mut">${esc(a.reaccion || '')}</span></td><td class="mut">${esc(a.registro)}</td><td>${edMed() ? `<button class="link" data-act="delAlergia" data-id="${a.id}">Descartar</button>` : ''}</td></tr>`).join('')}</tbody></table>` : '<p class="empty">Sin alergias registradas. Confírmalo con el paciente.</p>'}</div>
      <div class="card"><h3>Diagnósticos ${edMed() ? '<button class="link" data-act="addDx">+ Agregar</button>' : ''}</h3>
        ${p.diagnosticos.length ? `<table><tbody>${p.diagnosticos.map((d) => `<tr><td class="n"><b>${esc(d.cie10)}</b></td><td>${esc(d.descripcion)}${d.activo ? '' : ' <span class="tag ok">Resuelto</span>'}</td><td>${edMed() && d.activo ? `<button class="link" data-act="resDx" data-id="${d.id}">Resolver</button>` : ''}</td></tr>`).join('')}</tbody></table>` : '<p class="empty">Sin diagnósticos.</p>'}</div>
      </div>
      <div class="grid2"><div class="card"><h3>Últimos signos vitales</h3>${ultimosSignos(p.signos[0])}</div>
      <div class="card"><h3>Estudios pendientes</h3>${p.estudios.filter((x) => x.estado === 'Pendiente').map((x) => `<p>${esc(x.nombre)} <span class="tag">${esc(x.tipo)}</span></p>`).join('') || '<p class="empty">Ninguno.</p>'}</div></div>
      <div class="card"><h3>Última nota firmada</h3>${ult ? notaHtml(ult, false) : '<p class="empty">Sin notas firmadas.</p>'}</div>`;
  },
  hc: (p) => vistaHistoria(p),
  hcViejo: (p) => {
    const h = p.historia, campos = [['padecimiento', 'Padecimiento actual'], ['heredofamiliares', 'Antecedentes heredofamiliares'], ['patologicos', 'Antecedentes personales patológicos'], ['no_patologicos', 'Antecedentes personales no patológicos'], ['gineco', 'Antecedentes gineco-obstétricos']];
    if (!edMed()) return `<div class="card"><h3>Historia clínica</h3><dl>${campos.map(([k, l]) => `<dt>${l}</dt><dd>${esc(h[k] || '—')}</dd>`).join('')}</dl></div>`;
    return `<form class="card" data-form="historia"><h3>Historia clínica</h3><div class="grid2">${campos.map(([k, l]) => `<label>${l}<textarea name="${k}">${esc(h[k] || '')}</textarea></label>`).join('')}</div>
      <div class="row"><button class="btn">Guardar historia clínica</button><span class="mut">Cada cambio queda en la bitácora.</span></div></form>`;
  },
  not: (p) => {
    const n = editNota ? p.notas.find((x) => x.id === editNota) : null;
    const form = esMed() ? formNota(p, n) : '<p class="mut">Enfermería puede leer las notas médicas. Registra signos vitales y estudios en sus pestañas.</p>';
    const items = [...p.notas.map((x) => [x.firmada || x.creada, notaHtml(x)]), ...(p.opiniones || []).map((o, i) => [o.fecha, opinionHtml(o, i)])].sort((a, b) => String(b[0]).localeCompare(String(a[0])));
    return form + `<div class="card notaslista"><h3>Notas del paciente <span class="tag">${items.length}</span>${items.length ? '<span class="acc"><button type="button" class="link" data-notastodas="abrir">Expandir todas</button><button type="button" class="link" data-notastodas="cerrar">Contraer todas</button></span>' : ''}</h3>
      ${items.map((x) => x[1]).join('') || '<p class="empty">Sin notas todavía.</p>'}</div>`;
  },
  sv: (p) => `${edClin() ? `<form class="card" data-form="signos"><h3>Registrar toma</h3><div class="fgrid">
      <label>TA (mmHg)<input name="ta" placeholder="120/80" pattern="\\d{2,3}/\\d{2,3}"></label><label>FC (lpm)<input name="fc" inputmode="numeric"></label>
      <label>FR (rpm)<input name="fr" inputmode="numeric"></label><label>Temp (°C)<input name="temp" inputmode="decimal"></label>
      <label>SatO₂ (%)<input name="sat" inputmode="numeric"></label><label>Glucosa (mg/dL)<input name="glucosa" inputmode="numeric"></label>
      <label>Peso (kg)<input name="peso" inputmode="decimal"></label><label>Talla (cm)<input name="talla" inputmode="decimal"></label>
      <label>Dolor (0–10)<input name="dolor" inputmode="numeric"></label></div>
      <label>Observaciones<input name="observaciones"></label><div class="row"><button class="btn">Guardar toma</button><span class="mut">Los registros no se pueden editar ni borrar.</span></div></form>` : ''}
    <div class="card"><h3>Historial</h3><div class="scroll"><table class="stack"><thead><tr><th>Fecha</th><th>TA</th><th>FC</th><th>FR</th><th>Temp</th><th>SatO₂</th><th>Glucosa</th><th>Peso</th><th>Dolor</th><th>Registró</th></tr></thead>
      <tbody>${p.signos.map((s) => `<tr><td class="n">${fecha(s.fecha)}</td><td class="n">${esc(s.ta || '—')}</td><td class="n">${s.fc ?? '—'}</td><td class="n">${s.fr ?? '—'}</td><td class="n">${s.temp ?? '—'}</td><td class="n">${s.sat ?? '—'}</td><td class="n">${s.glucosa ?? '—'}</td><td class="n">${s.peso ?? '—'}</td><td class="n">${s.dolor ?? '—'}</td><td>${esc(s.registro)}${s.observaciones ? '<br><span class="mut">' + esc(s.observaciones) + '</span>' : ''}</td></tr>`).join('') || '<tr><td colspan="10" class="empty">Sin registros.</td></tr>'}</tbody></table></div></div>`,
  est: (p) => `${vistaSolicitudes(p)}${edClin() ? `<form class="card" data-form="estudio"><h3>Registrar resultado de estudio</h3><div class="fgrid">
      <label>Tipo<select name="tipo">${opts(['Laboratorio', 'Imagen', 'Otro'])}</select></label><label>Nombre del estudio<input name="nombre" required></label>
      <label>Estado<select name="estado">${opts(['Pendiente', 'Normal', 'Alterado', 'Revisado'])}</select></label></div>
      <label>Resultado<textarea name="resultado"></textarea></label>
      <label>Archivo (PDF o imagen, máx. 15 MB)<input type="file" name="archivo" accept="application/pdf,image/jpeg,image/png,image/webp"></label>
      <div class="row"><button class="btn">Guardar estudio</button></div></form>` : ''}
    <div class="card"><h3>Estudios</h3><div class="scroll"><table class="stack"><thead><tr><th>Fecha</th><th>Estudio</th><th>Resultado</th><th>Estado</th><th>Archivo</th></tr></thead>
      <tbody>${p.estudios.map((x) => `<tr><td class="n">${fecha(x.fecha)}</td><td><b>${esc(x.nombre)}</b><br><span class="mut">${esc(x.tipo)} · ${esc(x.registro)}</span></td><td>${esc(x.resultado || '—')}</td>
        <td><span class="tag ${x.estado === 'Alterado' ? 'u' : x.estado === 'Normal' ? 'ok' : ''}">${esc(x.estado)}</span></td>
        <td>${x.tiene_archivo ? `<a href="/api/estudios/${x.id}/archivo" target="_blank" rel="noopener">Ver archivo</a>` : '—'}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">Sin estudios.</td></tr>'}</tbody></table></div></div>`,
  rx: (p) => vistaRecetas(p),
  ind: (p) => vistaIndicaciones(p),
  op: (p) => vistaOpiniones(p),
  hf: (p) => vistaHojaFrontal(p),
  hx: (p) => vistaHojasExp(p),
  rxViejo: (p) => `${edMed() ? `<form class="card" data-form="receta"><h3>Nueva receta</h3>
      ${p.alergias.length ? `<div class="alg">⚠ Revisa alergias: ${p.alergias.map((a) => esc(a.sustancia)).join(', ')}</div>` : ''}
      <div id="rxItems">${rxFila()}</div><button type="button" class="link" data-act="rxMas">+ Agregar medicamento</button>
      <label>Diagnóstico<input name="diagnostico" value="${esc(p.diagnosticos.filter((d) => d.activo).map((d) => d.cie10 + ' ' + d.descripcion).join('; '))}"></label>
      <label>Indicaciones generales<textarea name="indicaciones"></textarea></label>
      <div class="row"><button class="btn">Firmar y emitir</button><span class="mut">La receta emitida no se puede modificar.</span></div></form>` : ''}
    <div class="card"><h3>Recetas emitidas</h3>${p.recetas.map((r) => `<div class="note"><header><b>Receta #${r.id}</b><span class="mut">${fecha(r.fecha)}</span><span>${esc(r.medico)}${r.cedula ? ' · Céd. ' + esc(r.cedula) : ''}</span></header>
      <ol>${r.items.map((i) => `<li><b>${esc(i.medicamento)}</b>: ${esc(i.dosis)}${i.duracion ? '. Duración: ' + esc(i.duracion) : ''}</li>`).join('')}</ol>
      ${r.indicaciones ? `<p><span class="k">Indicaciones</span>${esc(r.indicaciones)}</p>` : ''}<div class="row"><button data-act="imprimir" data-id="${r.id}">Imprimir</button></div></div>`).join('') || '<p class="empty">Sin recetas.</p>'}</div>`,
  dat: (p) => (esMed() && !p.puede_editar ? `<div class="card"><h3>Datos del paciente</h3><dl><dt>Nombre</dt><dd>${esc(p.nombre)} ${esc(p.apellidos)}</dd><dt>Nacimiento</dt><dd>${esc(p.nacimiento)}</dd><dt>Teléfono</dt><dd>${esc(p.telefono || '—')}</dd><dt>Área</dt><dd>${esc(p.area)}</dd><dt>Tratante</dt><dd>${esc(p.tratante || '—')}</dd></dl></div>`
    : `<form class="card" data-form="paciente"><h3>Datos del paciente</h3>${camposPaciente(p)}<div class="row"><button class="btn">Guardar cambios</button></div></form>`),
  completo: (p) => `<div class="row expbar"><button class="btn" data-qa="imprimirExp">Imprimir expediente completo</button><button data-qa="res">Volver al resumen</button></div><div class="fmt hfpant">${hojaFrontal(p, hojaFrontalActual(p))}</div><div class="expc">${expedienteHtml(p)}</div>`,
  bit: () => '<div class="card"><h3>Bitácora del expediente</h3><div id="bitTabla" class="empty">Cargando…</div></div>',
};
const rxFila = () => `<div class="rxitem"><label>Medicamento<input name="medicamento" placeholder="Paracetamol 500 mg"></label><label>Dosis y vía<input name="dosis" placeholder="1 tableta VO cada 8 horas"></label><label>Duración<input name="duracion" placeholder="5 días"></label><button type="button" class="link" data-act="rxMenos">Quitar</button></div>`;

function camposPaciente(p = {}) {
  return `<div class="fgrid"><label>Nombre(s)<input name="nombre" required value="${esc(p.nombre || '')}"></label><label>Apellidos<input name="apellidos" required value="${esc(p.apellidos || '')}"></label>
    <label>Fecha de nacimiento<input type="date" name="nacimiento" required value="${esc(p.nacimiento || '')}"></label><label>Sexo<select name="sexo" required>${opts([['', '—'], ['F', 'Femenino'], ['M', 'Masculino'], ['X', 'Otro']], p.sexo)}</select></label>
    <label>CURP<input name="curp" class="mayus" ${p.id && !p.curp ? 'disabled' : 'required'} minlength="18" maxlength="18" pattern="[A-Za-z]{4}[0-9]{6}[HMXhmx][A-Za-zÑñ]{5}[A-Za-z0-9][0-9]" title="18 caracteres, ej. PEGL850101HSPRRS09" autocomplete="off" value="${esc(p.curp || '')}"><span class="chk sincurp"><input type="checkbox" name="sin_curp" data-sincurp ${p.id && !p.curp ? 'checked' : ''}> Sin CURP por ahora (urgencia o sin documentos)</span></label><label>Grupo sanguíneo<select name="sangre">${opts(['', 'O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'Desconocido'], p.sangre)}</select></label>
    <label>Teléfono<input name="telefono" value="${esc(p.telefono || '')}"></label><label>Contacto de emergencia<input name="contacto_emergencia" value="${esc(p.contacto_emergencia || '')}"></label>
    <label>Área<select name="area">${opts(AREAS, p.area || 'Consulta externa')}</select></label><label>Cama<input name="cama" value="${esc(p.cama || '')}"></label>
    <label>Especialidad<input name="especialidad" list="listaEsp" maxlength="80" autocomplete="off" placeholder="Elige de la lista o escribe otra" value="${esc(p.especialidad || '')}"><datalist id="listaEsp">${ESPECIALIDADES.map((x) => `<option value="${esc(x)}">`).join('')}</datalist></label>
    <label>Médico tratante<select name="tratante_id">${opts([['', 'Sin asignar'], ...medicos.map((m) => [m.id, `${m.nombre} · ${m.especialidad || ''}`])], p.tratante_id)}</select></label></div>
    <label>Domicilio<input name="direccion" value="${esc(p.direccion || '')}"></label>
    <label class="chk"><input type="checkbox" name="consentimiento_privacidad" ${p.consentimiento_privacidad ? 'checked' : ''}> El paciente o su representante recibió y aceptó el aviso de privacidad</label>`;
}
const datosForm = (f) => { const o = Object.fromEntries(f); o.consentimiento_privacidad = f.has('consentimiento_privacidad'); o.sin_curp = f.has('sin_curp'); return o; };
// Al marcar «Sin CURP por ahora» el campo deja de ser obligatorio y se bloquea.
document.addEventListener('change', (e) => {
  if (!e.target.matches('[data-sincurp]')) return;
  const c = e.target.closest('label').querySelector('[name=curp]');
  c.disabled = e.target.checked; c.required = !e.target.checked; if (e.target.checked) c.value = '';
  else c.focus();
});

async function formPaciente(desdeInicio) {
  if (!medicos.length) medicos = await api('/api/medicos').catch(() => []);
  openDlg(`<h3>Nuevo paciente</h3>${camposPaciente({ area: $('#area').value || 'Consulta externa' })}`, async (f) => {
    const r = await api('/api/pacientes', { method: 'POST', body: datosForm(f) });
    toast(`Paciente registrado con el número ${r.expediente}`); $('#q').value = ''; await cargarLista();
    if (desdeInicio) return vistaInicio();
    tab = 'res'; abrir(r.id);
  }, { ok: 'Crear expediente' });
}


// ---------- citas en la barra azul ----------
function pintarBarra(d) {
  const b = $('#barCitas');
  if (!me || me.rol !== 'medico') { b.hidden = true; return; }
  const hoy = localISO().slice(0, 10), ahora = localISO();
  const prox = d.citas.find((c) => c.fecha_hora >= ahora) || null;
  const nHoy = d.citas.filter((c) => c.fecha_hora.startsWith(hoy)).length;
  let t = nHoy ? `${nHoy} ${nHoy === 1 ? 'cita' : 'citas'} hoy` : 'Sin citas hoy';
  if (prox) { const h = hora12(prox.fecha_hora.slice(11)); t += ` · Próxima: ${prox.fecha_hora.startsWith(hoy) ? '' : etiquetaDia(prox.fecha_hora.slice(0, 10)) + ', '}${h.t} ${h.ap} con ${prox.nombre} ${prox.apellidos}`; }
  b.textContent = t; b.hidden = false;
}
async function refrescarBarra() {
  if (!me || me.rol !== 'medico') return;
  try { pintarBarra(await api('/api/inicio?desde=' + encodeURIComponent(localISO()))); } catch {}
}
$('#barCitas').addEventListener('click', () => { cur = null; pintarLista(); vistaInicio(); });
setInterval(refrescarBarra, 5 * 60 * 1000);

// ---------- inicio del médico ----------
const pad2 = (n) => String(n).padStart(2, '0');
const localISO = (d = new Date()) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
const etiquetaDia = (f) => {
  const hoy = localISO().slice(0, 10), m = new Date(); m.setDate(m.getDate() + 1);
  if (f === hoy) return 'Hoy'; if (f === localISO(m).slice(0, 10)) return 'Mañana';
  const [y, mo, d] = f.split('-').map(Number);
  return new Date(y, mo - 1, d).toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' });
};
const hora12 = (hm) => { const [h, m] = hm.split(':').map(Number); return { t: `${(h % 12) || 12}:${pad2(m)}`, ap: h < 12 ? 'a. m.' : 'p. m.' }; };
const nombreP = (p) => `${p.apellidos}, ${p.nombre} · Reg. ${p.expediente}`;

function formCitaHtml(pac) {
  const d = new Date(); d.setMinutes(d.getMinutes() < 30 ? 30 : 60, 0, 0);
  const iso = localISO(d);
  return `<label>Paciente${pac ? `<input value="${esc(pac.nombre + ' ' + pac.apellidos)}" disabled><input type="hidden" name="paciente_id" value="${pac.id}">`
      : `<input name="paciente" list="dlPac" required placeholder="Escribe apellido o número de expediente" autocomplete="off"><datalist id="dlPac">${todos.map((p) => `<option value="${esc(nombreP(p))}">`).join('')}</datalist>`}</label>
    <div class="dos"><label>Fecha<input type="date" name="fecha" required min="${localISO().slice(0, 10)}" value="${iso.slice(0, 10)}"></label>
    <label>Hora<input type="time" name="hora" required step="900" value="${iso.slice(11)}"></label></div>
    <div class="dos"><label>Duración<select name="duracion">${opts([[15, '15 min'], [20, '20 min'], [30, '30 min'], [45, '45 min'], [60, '1 hora'], [90, '1 h 30 min']], 30)}</select></label>
    <label>Motivo<input name="motivo" placeholder="Ej. control, resultados, primera vez"></label></div>`;
}
function datosCita(f) {
  let id = f.get('paciente_id');
  if (!id) { const t = (f.get('paciente') || '').trim(); const p = todos.find((x) => nombreP(x) === t) || todos.find((x) => x.expediente.toLowerCase() === t.toLowerCase()); if (!p) throw new Error('Elige el paciente de la lista que aparece al escribir'); id = p.id; }
  const fh = `${f.get('fecha')}T${f.get('hora')}`;
  if (fh < localISO()) throw new Error('La fecha y hora ya pasaron');
  return { paciente_id: Number(id), fecha_hora: fh, duracion: f.get('duracion'), motivo: f.get('motivo') };
}
function dlgCita(pac) {
  openDlg(`<h3>Agendar cita</h3>${formCitaHtml(pac)}`, async (f) => {
    await api('/api/citas', { method: 'POST', body: datosCita(f) }); toast('Cita agendada'); refrescarBarra();
  }, { ok: 'Agendar cita' });
}

async function vistaInicio() {
  $('#view').innerHTML = '<div class="inicio"><p class="empty">Cargando tu día…</p></div>';
  let d;
  try { [d, todos] = await Promise.all([api('/api/inicio?desde=' + encodeURIComponent(localISO()) + '&tz=' + new Date().getTimezoneOffset()), api('/api/pacientes')]); }
  catch (x) { if (x.message !== 'sesion') toast(x.message, true); return; }
  pintarBarra(d);
  const h = new Date().getHours(), saludo = h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches';
  let diaAnt = '';
  const citas = d.citas.map((c) => {
    const f = c.fecha_hora.slice(0, 10), hr = hora12(c.fecha_hora.slice(11)), e = edad(c.nacimiento);
    const cab = f !== diaAnt ? `<div class="dia">${esc(etiquetaDia(f))}</div>` : ''; diaAnt = f;
    const dif = new Date(c.fecha_hora) - Date.now(), prox = dif < 3600e3 && dif > -1800e3;
    return `${cab}<div class="cita${prox ? ' ahora' : ''}"><div class="hora">${hr.t}<small>${hr.ap} · ${c.duracion} min</small></div>
      <div class="quien"><b>${esc(c.nombre)} ${esc(c.apellidos)}</b><span>${esc(c.motivo || 'Sin motivo')} · ${e.v} ${e.u}</span></div>
      <div class="acc"><button data-ini="abrir" data-pid="${c.paciente_id}">Abrir</button><button class="btn" data-ini="atendida" data-id="${c.id}">✓ Atendida</button><button data-ini="cancelar" data-id="${c.id}">Cancelar</button></div></div>`;
  }).join('');
  $('#view').innerHTML = `<div class="inicio">
    <div class="saludo"><h2>${saludo}, ${esc(me.nombre)}</h2><p>${esc(new Date().toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))}${me.especialidad ? ' · ' + esc(me.especialidad) : ''}</p></div>
    <div class="kpis">
      <button class="kpi" data-ini="ir" data-to="bCitas"><b>${d.citas_hoy}</b><span>Citas hoy</span></button>
      <button class="kpi" data-ini="ir" data-to="bMis"><b>${d.mis_pacientes.length}</b><span>Mis pacientes</span></button>
      <button class="kpi ${d.borradores.length ? 'alerta' : 'ok'}" data-ini="ir" data-to="bPend"><b>${d.borradores.length}</b><span>Notas por firmar</span></button>
      <button class="kpi ${d.urgencias ? 'alerta' : ''}" data-ini="urg"><b>${d.urgencias}</b><span>Pacientes en urgencias</span></button>
    </div>
    <div class="split">
      <section class="box" id="bCitas"><h3>Citas próximas <span class="tag">${d.citas.length} programadas</span></h3>
        ${citas || '<p class="empty">No tienes citas próximas. Agenda una en el recuadro de al lado.</p>'}</section>
      <section class="box"><h3>Agendar cita</h3><p class="help">Elige al paciente, el día y la hora. La cita aparece de inmediato en tu lista.</p>
        <form class="fcita" data-form="cita">${formCitaHtml()}<div class="row"><button class="btn">Agendar cita</button><button type="button" class="link" data-ini="nuevo">¿Paciente nuevo? Regístralo</button></div></form></section>
    </div>
    <div class="split">
      <section class="box"><h3>Últimas 10 consultas</h3>${d.ultimas.length ? `<table class="stack"><thead><tr><th>Folio</th><th>Paciente</th><th>Tipo</th><th>Fecha</th></tr></thead><tbody>${d.ultimas.map((u) => `<tr class="clic" data-ini="folio" data-pid="${u.paciente_id}"><td class="n"><b>${u.folio}</b></td><td>${esc(u.nombre)} ${esc(u.apellidos)}</td><td>${esc(u.tipo)}</td><td class="n">${fecha(u.fecha)}</td></tr>`).join('')}</tbody></table>` : '<p class="empty">Cuando abras una atención con folio, aparecerá aquí.</p>'}</section>
      <section class="box"><h3>Resumen del consultorio</h3>${[['Consultas de hoy', d.resumen.hoy], ['Consultas de este mes', d.resumen.mes], ['Total de consultas registradas', d.resumen.total], ['Mujeres / hombres', d.resumen.mujeres + ' / ' + d.resumen.hombres], ['Citas en los próximos 7 días', d.resumen.citas7], ['Consultas sin diagnóstico', d.resumen.sin_dx]].map(([l, v]) => `<div class="rs"><span>${l}</span><b>${v}</b></div>`).join('')}
      <h3 class="mt">Por tipo de atención</h3>${d.por_tipo.length ? (() => { const mx = Math.max(...d.por_tipo.map((x) => x.n)); return d.por_tipo.map((x) => `<div class="bt"><span>${esc(x.tipo)}</span><b>${x.n}</b><i><em class="w${Math.max(1, Math.round((x.n / mx) * 20))}"></em></i></div>`).join(''); })() : '<p class="empty">Sin atenciones todavía.</p>'}</section>
    </div>
    <section class="box" id="bMis"><h3>Mis pacientes <span class="tag">Soy su médico tratante</span></h3>
      ${d.mis_pacientes.length ? `<div class="mispac">${d.mis_pacientes.map((p) => { const e = edad(p.nacimiento), crit = p.area === 'Urgencias' || p.area === 'Terapia intensiva';
        return `<button class="pcard" data-ini="abrir" data-pid="${p.id}"><b>${esc(p.nombre)} ${esc(p.apellidos)}</b><span class="mut">${e.v} ${e.u} · Reg. ${esc(p.expediente)}</span>
        <span class="tag ${crit ? 'u' : ''}">${esc(p.area)}${p.cama ? ' · cama ' + esc(p.cama) : ''}${p.n_alergias ? ' · ⚠ alergias' : ''}</span>
        <span class="mut">${p.ultima_nota ? 'Última nota: ' + fecha(p.ultima_nota) : 'Sin notas firmadas'}</span></button>`; }).join('')}</div>`
        : '<p class="empty">Todavía no tienes pacientes asignados. Cuando seas médico tratante de alguien, aparecerá aquí.</p>'}</section>
    ${d.solicitudes.length ? `<section class="box sols"><h3>Solicitudes recibidas <span class="tag">${d.solicitudes.length} por responder</span></h3>${d.solicitudes.map((x) => `<div class="pend"><span><b>${esc(FORMATOS[x.tipo])}</b> · ${esc(x.nombre)} ${esc(x.apellidos)}<br><span class="mut">De ${esc(x.de_nombre)} · ${fecha(x.creada)}${x.mensaje ? ' · ' + esc(x.mensaje) : ''}</span></span><span class="row"><button data-ini="abrirsol" data-pid="${x.paciente_id}">Ver paciente</button><button class="btn" data-responder="${x.id}">Responder</button></span></div>`).join('')}</section>` : ''}
    <section class="box" id="bPend"><h3>Notas por firmar</h3>
      ${d.borradores.map((n) => `<div class="pend"><span><b>${esc(n.tipo)}</b> · ${esc(n.nombre)} ${esc(n.apellidos)}<br><span class="mut">${fecha(n.creada)}</span></span><button class="btn" data-ini="firmar" data-pid="${n.paciente_id}">Revisar y firmar</button></div>`).join('') || '<p class="empty">Todo firmado. Nada pendiente.</p>'}</section>
  </div>`;
}
$('#view').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-ini]'); if (!b) return;
  const a = b.dataset.ini;
  try {
    if (a === 'abrirsol') { tab = 'est'; window.scrollTo(0, 0); return abrir(Number(b.dataset.pid), true); }
    if (a === 'folio') { tab = 'rx'; docForm = null; window.scrollTo(0, 0); return abrir(Number(b.dataset.pid), true); }
    if (a === 'abrir' || a === 'firmar') { tab = a === 'firmar' ? 'not' : 'res'; editNota = null; window.scrollTo(0, 0); return abrir(Number(b.dataset.pid), true); }
    if (a === 'ir') return document.getElementById(b.dataset.to)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (a === 'urg') { $('#area').value = 'Urgencias'; return cargarLista(true); }
    if (a === 'nuevo') return formPaciente(true);
    if (a === 'atendida') { await api(`/api/citas/${b.dataset.id}/estado`, { method: 'POST', body: { estado: 'Atendida' } }); toast('Cita marcada como atendida'); }
    if (a === 'cancelar') { if (!(await confirmar('Cancelar cita', 'La cita se quitará de tu lista. Queda registrada en la bitácora.', 'Cancelar cita'))) return; await api(`/api/citas/${b.dataset.id}/estado`, { method: 'POST', body: { estado: 'Cancelada' } }); toast('Cita cancelada'); }
    vistaInicio();
  } catch (x) { if (x.message !== 'sesion') toast(x.message, true); }
});

// ---------- acciones dentro del expediente ----------
$('#view').addEventListener('submit', async (e) => {
  const f = e.target.closest('[data-form]'); if (!f) return;
  e.preventDefault();
  const fd = new FormData(f), tipo = f.dataset.form, id = cur, b = e.submitter;
  if (b) b.disabled = true;
  try {
    if (tipo === 'atencion') {
      const r = await api(`/api/pacientes/${id}/atenciones`, { method: 'POST', body: { tipo: fd.get('tipo'), cama: fd.get('cama'), diagnostico: fd.get('diagnostico'), signos: leerSv(fd) } });
      toast(`Folio ${r.folio} asignado`); docForm = null; return recargar();
    }
    if (tipo === 'fx') {
      const t = f.dataset.tipo, datos = {};
      for (const [k, v] of fd.entries()) datos[k] = String(v).trim();
      const pw = await pedirPassword('Firmar ' + FX[t].titulo.toLowerCase()); if (!pw) return;
      const r = await api(`/api/pacientes/${id}/formatos`, { method: 'POST', body: { tipo: t, datos, password: pw.password } });
      toast(`${FX[t].titulo}: folio ${r.folio}`); fxForm = null; await recargar();
      const nuevo = (ch.formatos || []).find((x) => x.id === r.id); if (nuevo) vistaPrevia(hojaFx(ch, nuevo));
      return;
    }
    if (tipo === 'hojafrontal') {
      await api(`/api/pacientes/${id}/hoja-frontal`, { method: 'PUT', body: leerHojaFrontal(fd) });
      toast('Hoja frontal guardada'); return recargar();
    }
    if (tipo === 'opinion') {
      const texto = (fd.get('texto') || '').trim(); if (texto.length < 3) throw new Error('Escribe tu nota de seguimiento');
      const pw = await pedirPassword('Firmar nota de seguimiento', '<p class="mut">Una vez firmada no se puede editar ni borrar.</p>'); if (!pw) return;
      await api(`/api/pacientes/${id}/opiniones`, { method: 'POST', body: { texto, password: pw.password } });
      toast('Nota de seguimiento firmada'); return recargar();
    }
    if (tipo === 'docsuelto') {
      const t = f.dataset.tipo, datos = datosDoc(t, fd), para = fd.get('para_id');
      const pw = await pedirPassword('Firmar ' + FORMATOS[t].toLowerCase()); if (!pw) return;
      const r = para ? await api(`/api/pacientes/${id}/solicitudes`, { method: 'POST', body: { tipo: t, datos, para_id: para, mensaje: fd.get('mensaje'), password: pw.password } })
        : await api(`/api/pacientes/${id}/documentos`, { method: 'POST', body: { tipo: t, datos, password: pw.password } });
      if (t === 'historia') { hcSucio = false; hcAplicado = null; await api(`/api/pacientes/${id}/borradores/historia`, { method: 'DELETE' }).catch(() => {}); }
      toast(para ? 'Solicitud firmada y enviada' : 'Formato firmado'); solForm = null; await recargar();
      const h = hojaDe('doc', r.id, r.atencion_id); if (h) vistaPrevia(h.html, { dos: h.dos }); return;
    }
    if (tipo === 'doc') {
      const t = docForm.tipo, datos = datosDoc(t, fd);
      const pw = await pedirPassword('Firmar ' + FORMATOS[t].toLowerCase()); if (!pw) return;
      const r = await api(`/api/atenciones/${docForm.aid}/documentos`, { method: 'POST', body: { tipo: t, datos, password: pw.password } });
      const aid = docForm.aid; docForm = null; toast('Formato firmado'); await recargar(); return imprimirDoc(aid, r.id);
    }
    if (tipo === 'cita') { await api('/api/citas', { method: 'POST', body: datosCita(fd) }); toast('Cita agendada'); return vistaInicio(); }
    if (tipo === 'historia') { await api(`/api/pacientes/${id}/historia`, { method: 'PUT', body: Object.fromEntries(fd) }); toast('Historia clínica guardada'); }
    if (tipo === 'paciente') { await api(`/api/pacientes/${id}`, { method: 'PUT', body: datosForm(fd) }); toast('Datos actualizados'); cargarLista(); }
    if (tipo === 'signos') { await api(`/api/pacientes/${id}/signos`, { method: 'POST', body: Object.fromEntries(fd) }); toast('Signos vitales guardados'); }
    if (tipo === 'estudio') {
      const file = fd.get('archivo'); if (file && !file.size) fd.delete('archivo');
      await api(`/api/pacientes/${id}/estudios`, { method: 'POST', form: fd }); toast('Estudio guardado');
    }
    if (tipo === 'nota') {
      const datos = leerNota(f), firmar = b?.value === 'firmar';
      if (firmar) {
        const falta = NOM004.faltantes(datos.tipo, datos.campos);
        if (falta.length) throw new Error('Para firmar (NOM-004) falta: ' + falta.join('; '));
        const ab = NOM004.abreviaturas(Object.entries(datos.campos).filter(([k, v]) => k !== 'signos' && typeof v === 'string').map(([, v]) => v).join(' '));
        if (ab.length && !(await confirmar('Posibles abreviaturas', `La NOM-004 (5.11) pide escribir las notas sin abreviaturas. Se encontró: ${ab.join(', ')}. Corrígelas o firma de todas formas.`, 'Firmar de todas formas'))) return;
      }
      if (editNota) {
        await api(`/api/notas/${editNota}`, { method: 'PUT', body: datos });
        if (firmar) { const pw = await pedirPassword('Firmar nota'); if (!pw) return; await api(`/api/notas/${editNota}/firmar`, { method: 'POST', body: { password: pw.password } }); }
      } else if (firmar) {
        const pw = await pedirPassword('Firmar nota'); if (!pw) return;
        await api(`/api/pacientes/${id}/notas`, { method: 'POST', body: { ...datos, firmar: true, password: pw.password } });
      } else await api(`/api/pacientes/${id}/notas`, { method: 'POST', body: datos });
      editNota = null; toast(firmar ? 'Nota firmada' : 'Borrador guardado');
    }
    if (tipo === 'receta') {
      const items = [...f.querySelectorAll('.rxitem')].map((r) => ({ medicamento: r.querySelector('[name=medicamento]').value, dosis: r.querySelector('[name=dosis]').value, duracion: r.querySelector('[name=duracion]').value })).filter((i) => i.medicamento.trim());
      if (!items.length || items.some((i) => !i.dosis.trim())) throw new Error('Cada medicamento necesita su dosis');
      const pw = await pedirPassword('Firmar y emitir receta'); if (!pw) return;
      await api(`/api/pacientes/${id}/recetas`, { method: 'POST', body: { items, diagnostico: fd.get('diagnostico'), indicaciones: fd.get('indicaciones'), password: pw.password } });
      toast('Receta emitida');
    }
    recargar();
  } catch (x) { if (x.message !== 'sesion') toast(x.message, true); } finally { if (b) b.disabled = false; }
});

$('#view').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const a = b.dataset.act, id = Number(b.dataset.id);
  try {
    if (a === 'rxMas') return $('#rxItems').insertAdjacentHTML('beforeend', rxFila());
    if (a === 'rxMenos') { if ($('#rxItems').children.length > 1) b.closest('.rxitem').remove(); return; }
    if (a === 'cancelEdit') { editNota = null; return render(); }
    if (a === 'editNota') { editNota = id; render(); $('[data-form=nota]').scrollIntoView({ behavior: 'smooth' }); return; }
    if (a === 'firmarNota') { const pw = await pedirPassword('Firmar nota'); if (!pw) return; await api(`/api/notas/${id}/firmar`, { method: 'POST', body: { password: pw.password } }); toast('Nota firmada'); }
    if (a === 'borrarNota') { if (!(await confirmar('Descartar borrador', 'El borrador se eliminará. Las notas firmadas nunca se borran.', 'Descartar'))) return; await api(`/api/notas/${id}`, { method: 'DELETE' }); toast('Borrador descartado'); }
    if (a === 'adenda') {
      const pw = await pedirPassword('Agregar adenda', '<label>Texto de la adenda<textarea name="texto" required></textarea></label>'); if (!pw) return;
      await api(`/api/notas/${id}/adendas`, { method: 'POST', body: { texto: pw.datos.get('texto'), password: pw.password } }); toast('Adenda agregada');
    }
    if (a === 'verOpi') { const r = await api(`/api/pacientes/${cur}/opiniones/verificar`); toast(r.ok ? 'Íntegras: ninguna nota de seguimiento ha cambiado desde su firma' : 'ALERTA: alguna nota de seguimiento no coincide con su sello', !r.ok); return; }
    if (a === 'verificar') { const r = await api(`/api/notas/${id}/verificar`); toast(r.integra ? 'Íntegra: la nota no ha cambiado desde su firma' : 'ALERTA: la nota no coincide con su sello', !r.integra); return; }
    if (a === 'addAlergia') return openDlg('<h3>Registrar alergia</h3><label>Sustancia o medicamento<input name="sustancia" required></label><label>Reacción<input name="reaccion"></label>',
      async (f) => { await api(`/api/pacientes/${cur}/alergias`, { method: 'POST', body: Object.fromEntries(f) }); toast('Alergia registrada'); recargar(); });
    if (a === 'delAlergia') return openDlg('<h3>Descartar alergia</h3><p>La alergia dejará de mostrarse. El registro queda en la bitácora.</p><label>Motivo<input name="motivo" required></label>',
      async (f) => { await api(`/api/alergias/${id}/descartar`, { method: 'POST', body: Object.fromEntries(f) }); toast('Alergia descartada'); recargar(); }, { ok: 'Descartar', danger: true });
    if (a === 'addDx') return openDlg('<h3>Agregar diagnóstico</h3><label>Código CIE-10<input name="cie10" required maxlength="10" placeholder="J18.9"></label><label>Descripción<input name="descripcion" required></label>',
      async (f) => { await api(`/api/pacientes/${cur}/diagnosticos`, { method: 'POST', body: Object.fromEntries(f) }); toast('Diagnóstico agregado'); recargar(); });
    if (a === 'resDx') { await api(`/api/diagnosticos/${id}/resolver`, { method: 'POST' }); toast('Diagnóstico resuelto'); }
    if (a === 'imprimir') return imprimir(ch.recetas.find((r) => r.id === id));
    recargar();
  } catch (x) { if (x.message !== 'sesion') toast(x.message, true); }
});

// La bitácora se carga al abrir su pestaña.
new MutationObserver(async () => {
  const t = $('#bitTabla'); if (!t || t.dataset.ok) return; t.dataset.ok = 1;
  try {
    const r = await api(`/api/pacientes/${cur}/bitacora`);
    t.className = 'scroll';
    t.innerHTML = `<table class="stack"><thead><tr><th>Fecha</th><th>Usuario</th><th>Acción</th><th>Detalle</th></tr></thead><tbody>${r.map((x) => `<tr><td class="n">${fecha(x.fecha)}</td><td>${esc(x.usuario)}</td><td>${esc(x.accion)}</td><td class="mut">${esc(x.detalle || '')}</td></tr>`).join('')}</tbody></table>`;
  } catch (x) { t.textContent = x.message; }
}).observe($('#view'), { childList: true, subtree: true });

function imprimir(r) {
  const p = ch;
  $('#print').innerHTML = `<div class="rh"><div><b>${esc(hospital)}</b><br>Receta médica #${r.id}</div><img src="/img/logo.png" alt=""></div>
    <p><b>Médico:</b> ${esc(r.medico)} · ${esc(r.especialidad || '')} · Cédula profesional ${esc(r.cedula || '—')}</p>
    <p><b>Paciente:</b> ${esc(p.nombre)} ${esc(p.apellidos)} · ${edad(p.nacimiento).v} ${edad(p.nacimiento).u} · Registro ${esc(p.expediente)}<br>
    <b>Fecha:</b> ${fecha(r.fecha)}<br><b>Alergias:</b> ${p.alergias.map((a) => esc(a.sustancia)).join(', ') || 'Negadas'}<br><b>Diagnóstico:</b> ${esc(r.diagnostico || '—')}</p>
    <ol>${r.items.map((i) => `<li><b>${esc(i.medicamento)}</b>: ${esc(i.dosis)}${i.duracion ? '. Duración: ' + esc(i.duracion) : ''}</li>`).join('')}</ol>
    ${r.indicaciones ? `<p><b>Indicaciones:</b> ${esc(r.indicaciones)}</p>` : ''}<div class="firma-linea">${esc(r.medico)}</div><p class="sello">Sello digital ${esc(r.sello)}</p>`;
  window.print();
}

// ---------- formatos del hospital (indicaciones, laboratorio, imagen, interconsulta, historia clínica) ----------
const TIPOS_ATENCION = ['Consulta', 'Revisión', 'Certificado médico', 'Curación', 'Ingreso', 'Urgencia', 'Interconsulta', 'Asesoría presupuesto', 'Otro'];
const FORMATOS = { receta: 'Receta médica', indicaciones: 'Indicaciones médicas', evolucion: 'Nota de evolución', laboratorio: 'Solicitud de laboratorio', imagen: 'Solicitud de estudios de imagen', interconsulta: 'Nota de interconsulta', historia: 'Historia clínica', egreso: 'Resumen de egreso' };
const MOTIVOS_EGRESO = ['Alta por mejoría', 'Alta por curación', 'Alta voluntaria', 'Máximo beneficio', 'Traslado a otra unidad', 'Defunción'];
const LAB = [
  [['Biometría hemática', ['Hemoglobina', 'Reticulocitos', 'Velocidad de S.G.', 'Grupo sanguíneo / Factor Rh', 'Plaquetas', 'T. de protrombina', 'T. parcial de tromboplastina', 'Fibrinógeno']],
   ['Ginecológico', ['Prolactina', 'Hormona luteinizante', 'Folículo estimulante', 'Testosterona', 'Estradiol', 'Progesterona']],
   ['Química sanguínea', ['Glucosa', 'Urea', 'Creatinina', 'Ácido úrico', 'Colesterol total', 'Colesterol HDL', 'Colesterol LDL', 'Insulina', 'Triglicéridos', 'Lípidos totales', 'Hemoglobina glucosilada', 'CTGO', 'Tamiz de glucosa']],
   ['Otros estudios', ['@otros', 'Dímero D', 'Gas arterial', 'Gas venoso']]],
  [['Pruebas de función hepática', ['TGO', 'TGP', 'Fosfatasa alcalina', 'Fosfatasa ácida', 'Bilirrubinas', 'Proteínas totales', 'Albúmina', 'Globulina', 'Amilasa', 'Lipasa']],
   ['Enzimas cardiacas', ['CPK', 'CK-MB', 'LDH', 'TGO (cardiaca)', 'Tn-I', 'Pro-BNP']],
   ['Electrolitos', ['Sodio', 'Potasio', 'Cloro', 'Calcio', 'Fósforo', 'Magnesio']],
   ['Perfil tiroideo', ['TSH', 'T4 total', 'T4 libre', 'T3 total', 'T3 libre', 'Perfil tiroideo completo']]],
  [['Inmunología', ['Prueba de embarazo', 'Cuantificación de H.G.C.', 'Antiestreptolisinas', 'Reacciones febriles', 'Factor reumatoide', 'Proteína C reactiva', 'Helicobacter pylori', 'APE', 'APE libre']],
   ['Heces', ['Coproparasitoscópico', 'Amiba en fresco', 'Sangre oculta en heces', 'Citología de moco fecal', 'Grasa en heces fecales', 'Rotavirus', 'Azúcares reductores']],
   ['Uroanálisis', ['Examen general de orina', 'Depuración de CR en orina de 24 h', 'Proteínas en orina de 24 h', 'BAAR en orina', 'Drogas en orina']],
   ['Bacteriología', ['@cultivo', 'COVID', 'Influenza']],
   ['Serologías', ['Hepatitis A', 'Hepatitis B', 'Hepatitis C', 'VIH', 'VDRL', 'PCR']]],
];
const HEREDO = ['Diabetes', 'Hipertensión arterial', 'Cardiopatías', 'Cáncer', 'Enfermedad renal', 'Epilepsia', 'Asma / EPOC', 'Enfermedad tiroidea', 'Enfermedad psiquiátrica', 'Tuberculosis'];
const PATOL = ['Diabetes', 'Hipertensión arterial', 'Cardiopatías', 'Cáncer', 'Enfermedad renal', 'Epilepsia', 'Asma / EPOC', 'Enfermedad tiroidea', 'Hepatitis', 'VIH'];
const INTERROGATORIO_STD = 'Niega dolor abdominal. Niega disnea de pequeños esfuerzos, tos y expectoración. Niega palpitaciones, edema, síncope y dolor precordial reciente. Niega poliuria, polidipsia y disuria. Niega paresias, parestesias y convulsiones. Niega hipoacusia y acúfenos. Niega mialgias, prurito y exantemas. Niega fosfenos, baja agudeza visual y amaurosis. Niega sangrados y astenia.';
const EXPLORACION_STD = 'Sin exostosis, heridas ni deformidades. Sin ingurgitación yugular. Sin estertores, sibilancias ni soplos. Abdomen sin dolor ni rebote, peristalsis activa. Sin lesiones. Sin paquetes hemorroidales; tacto rectal diferido. Sin alteraciones de sensibilidad ni motricidad; ROT\'s normales.';
let docForm = null;

const ultimoDoc = (p, tipo, aid) => {
  const docs = p.atenciones.flatMap((a) => a.documentos.map((d) => ({ ...d, aid: a.id }))).filter((d) => d.tipo === tipo);
  return docs.filter((d) => d.aid === aid).pop() || docs.sort((x, y) => (x.fecha < y.fecha ? 1 : -1))[0] || null;
};
const medsDe = (p, aid) => ultimoDoc(p, 'indicaciones', aid)?.datos.meds || [];
const medsTexto = (meds) => meds.map((m) => m.m + (m.d ? ' — ' + m.d : '') + (m.du ? ' · ' + m.du : '')).join('\n');
const alergiasTxt = (p) => (p.alergias.length ? p.alergias.map((a) => a.sustancia).join(', ') : 'Ninguna');
const campo = (n, l, v = '', cls = '') => `<label class="${cls}">${l}<input name="${n}" value="${esc(v)}"></label>`;
const area = (n, l, v = '', extra = '', ph = '') => `<label>${l}${extra}<textarea name="${n}"${ph ? ` placeholder="${esc(ph)}"` : ''}>${esc(v)}</textarea></label>`;
const svCampos = (s = {}) => `<div class="fgrid">${campo('ta', 'TA (mmHg)', s.ta)}${campo('fc', 'FC (lpm)', s.fc)}${campo('fr', 'FR (rpm)', s.fr)}${campo('temp', 'T° (°C)', s.temp)}${campo('sat', 'SAT O₂ (%)', s.sat)}${campo('peso', 'Peso (kg)', s.peso)}${campo('talla', 'Talla', s.talla)}${campo('glucosa', 'Glucosa (mg/dL)', s.glucosa)}</div>`;
const leerSv = (f) => ({ ta: f.get('ta'), fc: f.get('fc'), fr: f.get('fr'), temp: f.get('temp'), sat: f.get('sat'), peso: f.get('peso'), talla: f.get('talla'), glucosa: f.get('glucosa') || '' });
const MAX_MEDS = 5;
const filaMed = (m = { m: '', d: '', du: '' }) => `<div class="rxitem"><label>Medicamento y presentación<input name="med_m" value="${esc(m.m)}" placeholder="Metformina tabletas 850 mg"></label><label>Dosis, vía y frecuencia<input name="med_d" value="${esc(m.d)}" placeholder="1 tableta vía oral cada 24 horas"></label><label>Duración<input name="med_du" value="${esc(m.du || '')}" placeholder="30 días / sin suspender"></label><button type="button" class="rxquitar" data-medquitar title="Quitar medicamento" aria-label="Quitar medicamento">✕</button></div>`;
// Empieza con un solo renglón (o los que ya traiga) y se agregan más con el botón.
const filasMeds = (meds) => { const r = meds.filter((x) => x.m).slice(0, MAX_MEDS); if (!r.length) r.push(undefined); return `<div class="rxlista">${r.map((m) => filaMed(m)).join('')}</div><button type="button" class="rxmas" data-medmas ${r.length >= MAX_MEDS ? 'hidden' : ''}>+ Agregar medicamento</button>`; };
document.addEventListener('click', (e) => {
  const mas = e.target.closest('[data-medmas]'), quitar = e.target.closest('[data-medquitar]');
  if (!mas && !quitar) return;
  const lista = (mas ? mas.previousElementSibling : quitar.closest('.rxlista')), boton = lista.nextElementSibling;
  if (mas) { if (lista.children.length < MAX_MEDS) { lista.insertAdjacentHTML('beforeend', filaMed()); lista.lastElementChild.querySelector('input').focus(); } }
  else if (lista.children.length > 1) quitar.closest('.rxitem').remove();
  else quitar.closest('.rxitem').querySelectorAll('input').forEach((i) => { i.value = ''; });
  boton.hidden = lista.children.length >= MAX_MEDS;
});
const leerMeds = (f) => { const m = f.getAll('med_m'), d = f.getAll('med_d'), du = f.getAll('med_du'); return m.map((x, i) => ({ m: x.trim(), d: (d[i] || '').trim(), du: (du[i] || '').trim() })).filter((x) => x.m); };

function vistaFormatos(p) {
  if (docForm) return formularioDoc(p);
  const ult = p.signos[0] || {};
  const nueva = esMed() ? `<form class="card" data-form="atencion"><h3>Nueva atención</h3><p class="mut">Cada atención recibe un folio. Con ese folio emites sus formatos: indicaciones, laboratorio, imagen, interconsulta e historia clínica.</p>
    <div class="fgrid"><label>Tipo de atención<select name="tipo">${opts(TIPOS_ATENCION)}</select></label>${campo('cama', 'Cama', p.cama || '')}</div>
    <label>Diagnóstico<input name="diagnostico" value="${esc(p.diagnosticos.filter((d) => d.activo).map((d) => d.descripcion).join(' + '))}"></label>
    ${svCampos({ ta: ult.ta, fc: ult.fc, fr: ult.fr, temp: ult.temp, sat: ult.sat, peso: ult.peso, talla: ult.talla })}
    <div class="row"><button class="btn">Abrir atención y asignar folio</button></div></form>` : '';
  const lista = p.atenciones.map((a) => `<div class="card aten"><h3>Folio ${a.folio} · ${esc(a.tipo)} <span class="tag">${fecha(a.fecha)} · ${esc(a.medico)}</span></h3>
    <p><span class="k">Diagnóstico</span> ${esc(a.diagnostico || '—')}</p>
    ${a.documentos.length ? `<div class="docs">${a.documentos.map((d) => `<button class="doc" data-fmt="print" data-aid="${a.id}" data-did="${d.id}"><b>${esc(FORMATOS[d.tipo])}</b><span>${fecha(d.fecha)} · Imprimir</span></button>`).join('')}</div>` : '<p class="empty">Sin formatos todavía.</p>'}
    ${esMed() && a.medico_id === me.id ? `<div class="row nuevos">${Object.entries(FORMATOS).map(([k, l]) => `<button data-fmt="nuevo" data-aid="${a.id}" data-tipo="${k}">+ ${l}</button>`).join('')}</div>` : ''}</div>`).join('');
  const viejas = p.recetas.length ? `<div class="card"><h3>Recetas anteriores</h3>${p.recetas.map((r) => `<div class="note"><header><b>Receta #${r.id}</b><span class="mut">${fecha(r.fecha)}</span><span>${esc(r.medico)}</span></header><ol>${r.items.map((i) => `<li><b>${esc(i.medicamento)}</b>: ${esc(i.dosis)}</li>`).join('')}</ol><div class="row"><button data-act="imprimir" data-id="${r.id}">Imprimir</button></div></div>`).join('')}</div>` : '';
  return nueva + (lista || '<p class="empty">Aún no hay atenciones con folio.</p>') + viejas;
}

// Datos que ya se capturaron en los formatos firmados: llenan solos los siguientes formatos.
// Del folio actual se toma todo; de visitas anteriores solo lo que no cambia de un día a otro (alergias, medicamentos, ficha).
function contexto(p, a) {
  const c = { fuentes: [] }, hayValor = (o) => o && Object.values(o).some((v) => String(v ?? '').trim());
  const previos = p.atenciones.filter((x) => x.folio < a.folio).sort((x, y) => x.folio - y.folio);
  for (const x of previos) for (const d of x.documentos) {
    const v = d.datos;
    if (v.alergias) c.alergias = v.alergias;
    if (v.meds?.length) c.meds = v.meds;
    else if (v.tratamiento?.length) c.meds = v.tratamiento.map((m) => ({ m, d: '', du: '' }));
  }
  for (const d of a.documentos) {
    const v = d.datos; c.fuentes.push(FORMATOS[d.tipo]);
    if (v.diagnostico) c.dx = v.diagnostico;
    if (hayValor(v.signos)) c.signos = v.signos;
    if (v.cama) c.cama = v.cama;
    if (v.alergias) c.alergias = v.alergias;
    if (v.meds?.length) c.meds = v.meds;
    else if (v.tratamiento?.length) c.meds = v.tratamiento.map((m) => { const [mm, dd] = m.split(' — '); return { m: mm, d: dd || '', du: '' }; });
    const resumen = v.padecimiento || v.resumen || v.cuadro;
    if (resumen && !/^seguimiento m[eé]dico$/i.test(resumen.trim())) c.resumen = resumen;
    if (v.exploracion) c.exploracion = v.exploracion;
    if (v.interconsultado) c.interconsultado = v.interconsultado;
    if (v.motivo) c.motivo = v.motivo;
    const est = [];
    if (v.lab?.length) est.push('Laboratorio: ' + v.lab.map((x) => x.replace(' (cardiaca)', '')).join(', ') + (v.otros_cual ? ', ' + v.otros_cual : ''));
    if (v.estudios && Array.isArray(v.estudios)) { const im = v.estudios.filter((x) => x.e).map((x) => x.e); if (im.length) est.push('Imagen: ' + im.join(', ')); }
    else if (typeof v.estudios === 'string' && v.estudios) est.push(v.estudios);
    if (est.length) c.estudios = [c.estudios, ...est].filter(Boolean).join('\n');
    if (v.pendientes) c.pendientes = v.pendientes;
    if (v.dieta) c.dieta = v.dieta;
    if (v.evolucion) c.evolucion = v.evolucion;
    if (v.proxima) c.proxima = v.proxima;
    if (v.observaciones) c.observaciones = v.observaciones;
    if (v.signos?.peso || v.peso) c.peso = v.peso || v.signos.peso;
  }
  return c;
}
const faltanDatos = () => ['domicilio', 'universidad'].filter((k) => !me[k]);
// Antecedente adicional escrito por el médico (nombre libre + NO/SÍ y detalle).
// Antecedente NO / SÍ; con SÍ se abre un campo libre (quién, cuál, desde cuándo).
function siNo(nombre, valor, rotulo = '') {
  const v = String(valor ?? 'NO').trim(), m = v.match(/^s[ií]\b[\s,.:;-]*(.*)$/i);
  const si = !!m || (v !== '' && !/^no\b/i.test(v)), det = m ? m[1] : (si ? v : '');
  return `<select name="${nombre}_s" data-sino aria-label="${esc(rotulo)}: no o sí"><option${si ? '' : ' selected'}>NO</option><option${si ? ' selected' : ''}>SÍ</option></select><input name="${nombre}_d" class="sidet" value="${esc(det)}" placeholder="¿Quién? ¿Cuál? Escribe libre" aria-label="${esc(rotulo)}: detalle"${si ? '' : ' hidden'}>`;
}
const leerSiNo = (s, d) => (s === 'SÍ' ? 'SÍ' + (String(d || '').trim() ? ', ' + String(d).trim() : '') : 'NO');
document.addEventListener('change', (e) => {
  if (!e.target.matches('[data-sino]')) return;
  const d = e.target.nextElementSibling; d.hidden = e.target.value !== 'SÍ';
  if (!d.hidden) d.focus(); else d.value = '';
});
const antExtra = (pre, o = { n: '', v: '' }) => `<div class="ant antx"><input name="${pre}x_n" value="${esc(o.n)}" placeholder="Otro antecedente" aria-label="Nombre del antecedente">${siNo(pre + 'x_v', o.v || 'NO', 'Otro antecedente')}<button type="button" class="rxquitar" data-antquitar title="Quitar">✕</button></div>`;
document.addEventListener('click', (e) => {
  const mas = e.target.closest('[data-antmas]');
  if (mas) { const c = mas.previousElementSibling; c.insertAdjacentHTML('beforeend', antExtra(mas.dataset.antmas)); c.lastElementChild.querySelector('input').focus(); return; }
  const q = e.target.closest('[data-antquitar]'); if (q) q.closest('.antx').remove();
});

// ---------- historia clínica: general, pediátrica y ginecológica, siempre con hoja frontal ----------
let hcTipo = 'general';
const HC_TIPOS = [['general', 'General'], ['pediatrica', 'Pediátrica'], ['ginecologica', 'Ginecológica']];
const HC_TITULO = { general: 'HISTORIA CLÍNICA', pediatrica: 'HISTORIA CLÍNICA PEDIÁTRICA', ginecologica: 'HISTORIA CLÍNICA GINECOLÓGICA' };
// Tabla con renglones que se agregan (diagnósticos, procedimientos, embarazos…).
function tablaDin(key, cols, filas = [], min = 2, max = 8) {
  const r = filas.length ? [...filas] : []; while (r.length < min) r.push({});
  const fila = (o) => `<tr>${cols.map(([k, l]) => `<td><input name="${key}__${k}" value="${esc(o[k] || '')}" aria-label="${esc(l)}"></td>`).join('')}<td><button type="button" class="rxquitar" data-tdquitar title="Quitar renglón">✕</button></td></tr>`;
  return `<div class="tdin" data-max="${max}"><table><thead><tr>${cols.map(([, l]) => `<th>${esc(l)}</th>`).join('')}<th></th></tr></thead><tbody>${r.slice(0, max).map(fila).join('')}</tbody></table>
    <button type="button" class="rxmas" data-tdmas${r.length >= max ? ' hidden' : ''}>+ Agregar renglón</button></div>`;
}
const leerTabla = (f, key, cols) => { const c = cols.map(([k]) => f.getAll(`${key}__${k}`)); return (c[0] || []).map((_, i) => Object.fromEntries(cols.map(([k], j) => [k, String(c[j][i] || '').trim()]))).filter((o) => Object.values(o).some(Boolean)); };
document.addEventListener('click', (e) => {
  const mas = e.target.closest('[data-tdmas]'), q = e.target.closest('[data-tdquitar]');
  if (mas) { const w = mas.closest('.tdin'), tb = w.querySelector('tbody'), n = tb.lastElementChild.cloneNode(true); n.querySelectorAll('input').forEach((i) => { i.value = ''; }); tb.append(n); n.querySelector('input').focus(); mas.hidden = tb.children.length >= Number(w.dataset.max); return; }
  if (q) { const tb = q.closest('tbody'), w = q.closest('.tdin'); if (tb.children.length > 1) q.closest('tr').remove(); else q.closest('tr').querySelectorAll('input').forEach((i) => { i.value = ''; }); w.querySelector('[data-tdmas]').hidden = tb.children.length >= Number(w.dataset.max); }
  const ht = e.target.closest('[data-hctipo]'); if (ht) { hcTipo = ht.dataset.hctipo; render(); $('[data-form=docsuelto][data-tipo=historia]')?.scrollIntoView({ block: 'start' }); }
});
const HF_DX = [['d', 'Diagnóstico comprobado'], ['c', 'Código CIE-10']], HF_PROC = [['d', 'Procedimiento'], ['c', 'Código']], HF_CONS = [['n', 'Médico consultante'], ['c', 'Clave / cédula']];
function hojaFrontalForm(p, leyenda = 'Hoja frontal · va al inicio de la historia clínica impresa') {
  const h = hojaFrontalActual(p).hf;
  const sel = (n, l, lista, v) => `<label>${l}<select name="${n}">${opts(v && !lista.includes(v) ? [...lista, v] : lista, v || '')}</select></label>`;
  return `<fieldset class="hfront"><legend>${esc(leyenda)}</legend>
    <div class="fgrid"><label>Fecha de ingreso<input type="date" name="hf_ingreso" value="${esc(h.ingreso || localISO().slice(0, 10))}"></label><label>Fecha de egreso<input type="date" name="hf_egreso" value="${esc(h.egreso || '')}"></label>${campo('hf_causa', 'Causa', h.causa || '')}</div>
    <div class="fgrid">${campo('hf_resp', 'Médico responsable', h.resp || me.nombre)}${campo('hf_clave', 'Clave / cédula', h.clave || (h.resp && h.resp !== me.nombre ? '' : me.cedula || ''))}
      ${sel('hf_tipo', 'Tipo de paciente', ['', 'Hospitalizado', 'Ambulatorio', 'Urgencias', 'Quirúrgico'], h.tipo)}
      ${sel('hf_via', 'Vía de ingreso', ['', 'Urgencias', 'Consulta externa', 'Programado', 'Traslado / referencia'], h.via)}
      ${sel('hf_staff', 'Staff / invitado', ['', 'Staff', 'Invitado'], h.staff)}${sel('hf_local', 'Local / foráneo', ['', 'Local', 'Foráneo'], h.local)}
      ${sel('hf_legal', 'Médico legal', ['NO', 'SÍ'], h.legal || 'NO')}</div>
    <h5>Médicos consultantes</h5>${tablaDin('hfc', HF_CONS, h.consultantes || [], 1, 4)}
    <h5>Diagnósticos comprobados</h5>${tablaDin('hfd', HF_DX, h.dx || [], 2, 8)}
    <h5>Procedimientos</h5>${tablaDin('hfp', HF_PROC, h.proc || [], 1, 8)}</fieldset>`;
}
function vistaHojaFrontal(p) {
  const form = edClin() ? `<form class="card" data-form="hojafrontal"><h3>Llenar hoja frontal</h3><p class="mut">Se llena sola con el tratante, los médicos que han escrito en el expediente y los diagnósticos activos. Corrige o completa lo que haga falta y guarda. Cada cambio queda en la bitácora.</p>
    ${hojaFrontalForm(p, 'Datos de la hoja frontal')}<div class="row"><button class="btn">Guardar hoja frontal</button></div></form>` : '';
  return `${form}<div class="card"><h3>Hoja frontal</h3><div class="row"><button data-prev="frontal">Vista previa</button><button data-imp="frontal">Imprimir</button></div>
    <div class="fmt hfpant">${hojaFrontal(p, hojaFrontalActual(p))}</div></div>`;
}
const leerHojaFrontal = (f) => { const g = (k) => (f.get(k) || '').trim(); return { ingreso: g('hf_ingreso'), egreso: g('hf_egreso'), causa: g('hf_causa'), resp: g('hf_resp'), clave: g('hf_clave'), tipo: g('hf_tipo'), via: g('hf_via'), staff: g('hf_staff'), local: g('hf_local'), legal: g('hf_legal'), consultantes: leerTabla(f, 'hfc', HF_CONS), dx: leerTabla(f, 'hfd', HF_DX), proc: leerTabla(f, 'hfp', HF_PROC) }; };
// Hoja frontal del expediente con los datos actuales: toma la de la última historia clínica y la completa
// con el tratante, los médicos que han escrito en el expediente, los diagnósticos activos y los procedimientos.
function hojaFrontalActual(p) {
  // Si ya se llenó en su pestaña, se respeta tal cual (incluso lo que se quitó a propósito).
  if (p.hoja_frontal) return { hf: { ...p.hoja_frontal } };
  const base = ultimoDoc(p, 'historia')?.datos?.hf || {};
  const campos = (n) => { try { return n.campos ? JSON.parse(n.campos) : {}; } catch { return {}; } };
  const firmadas = (p.notas || []).filter((n) => n.estado === 'firmada');
  const egreso = firmadas.filter((n) => n.tipo === 'Nota de egreso').map(campos).pop() || {};
  const fechas = (p.atenciones || []).map((a) => a.fecha).filter(Boolean).sort();
  const cons = new Map((base.consultantes || []).filter((c) => c.n).map((c) => [c.n, c]));
  for (const n of firmadas) if (n.autor && n.autor !== p.tratante && !cons.has(n.autor)) cons.set(n.autor, { n: n.autor, c: n.cedula || '' });
  for (const o of p.opiniones || []) if (o.autor !== p.tratante && !cons.has(o.autor)) cons.set(o.autor, { n: o.autor, c: o.perfil?.cedula || '' });
  const dx = [...(base.dx || [])];
  for (const x of (p.diagnosticos || []).filter((x) => x.activo !== 0)) if (!dx.some((y) => (y.c && y.c === x.cie10) || y.d === x.descripcion)) dx.push({ d: x.descripcion, c: x.cie10 });
  const proc = [...(base.proc || [])];
  for (const n of firmadas.filter((n) => n.tipo === 'Nota postoperatoria')) { const c = campos(n); if (c.op_realizada && !proc.some((y) => y.d === c.op_realizada)) proc.push({ d: c.op_realizada, c: '' }); }
  return { hf: { ...base, ingreso: base.ingreso || egreso.fecha_ingreso || (fechas[0] ? fechas[0].slice(0, 10) : p.creado ? new Date(p.creado.replace(' ', 'T') + 'Z').toLocaleDateString('en-CA') : ''), egreso: base.egreso || egreso.fecha_egreso || '', causa: base.causa || egreso.motivo_egreso || '',
    resp: p.tratante || base.resp || '', clave: p.tratante_cedula || (p.tratante && base.resp && base.resp !== p.tratante ? '' : base.clave || ''), consultantes: [...cons.values()].slice(0, 4), dx: dx.slice(0, 8), proc: proc.slice(0, 8) } };
}
function hojaFrontal(p, d, m) {
  const h = d.hf || {}, e = edad(p.nacimiento), dmy = (x) => (x ? x.split('-').reverse().join('/') : '');
  const filas = (arr, n, a, b) => { const r = [...(arr || [])]; while (r.length < n) r.push({}); return r.map((o, i) => `<tr><td class="n">${i + 1}.-</td><td>${up(o[a])}</td><td class="cod">${up(o[b])}</td></tr>`).join(''); };
  const cons = [...(h.consultantes || [])]; while (cons.length < 4) cons.push({});
  const der = [['Tipo de paciente', h.tipo], ['Vía de ingreso', h.via], ['Staff / invitado', h.staff], ['Local / foráneo', h.local], ['Médico legal', h.legal]];
  return `<section class="hoja pg hfr"><div class="fh"><img src="/img/logo.png" alt=""><div class="dr"><b>Hoja frontal</b></div><div class="hs">HOSPITAL DE<small>ESPECIALIDADES MÉDICAS</small>AHUALULCO</div></div>
    ${fichaImpresa(p)}
    <div class="gr g3n">${celda('Fecha de ingreso', dmy(h.ingreso), 'c')}${celda('Fecha de egreso', dmy(h.egreso), 'c')}${celda('Causa', up(h.causa))}</div>
    <table class="hft"><tr><th></th><th>Clave</th><th>Nombre</th><th colspan="2"></th></tr>
      <tr><td class="k">Médico responsable</td><td class="c">${up(h.clave)}</td><td>${up(h.resp)}</td><td class="k">${der[0][0]}</td><td>${up(der[0][1])}</td></tr>
      ${cons.slice(0, 4).map((c, i) => `<tr><td class="k">Médico consultante</td><td class="c">${up(c.c)}</td><td>${up(c.n)}</td><td class="k">${der[i + 1][0]}</td><td>${up(der[i + 1][1])}</td></tr>`).join('')}</table>
    <table class="hft lista"><tr><th></th><th>Diagnósticos comprobados</th><th>Código</th></tr>${filas(h.dx, 8, 'd', 'c')}</table>
    <table class="hft lista"><tr><th></th><th>Procedimientos</th><th>Código</th></tr>${filas(h.proc, 8, 'd', 'c')}</table>${m ? pie(m) : ''}</section>`;
}
// Apartados propios de cada tipo. Campo: [clave, etiqueta, tipo] con tipo 'c' (renglón), 'a' (área), 'f' (fecha), ['opciones'].
const HEREDO_PED = ['Cardiopatías', 'Enfermedades respiratorias', 'Convulsiones', 'Tumores', 'Alergias', 'Diabetes', 'Obesidad', 'Hipertensión arterial'];
const PATOL_PED = ['Enfermedades respiratorias y cardiacas', 'Enfermedades gastrointestinales', 'Enfermedades genitourinarias', 'Enfermedades exantemáticas', 'Enfermedades neurológicas', 'Enfermedades dermatológicas y alérgicas', 'Traumatismos y cirugías', 'Transfusiones', 'Secuelas y otros problemas'];
const APARATOS = [['ia_resp', 'Respiratorio y cardiovascular'], ['ia_gi', 'Gastrointestinal'], ['ia_uri', 'Urinario'], ['ia_hem', 'Hematopoyético'], ['ia_endo', 'Endocrino'], ['ia_me', 'Musculoesquelético'], ['ia_neuro', 'Neurológico'], ['ia_vasc', 'Vascular periférico'], ['ia_sent', 'Órganos de los sentidos'], ['ia_piel', 'Piel y anexos']];
const HC_SECC = {
  pediatrica: [
    { t: 'Datos personales', c: [['municipio', 'Municipio', 'c']] },
    { t: 'Antecedentes perinatales', c: [['emb_num', 'Número de embarazo', 'c'], ['edad_materna', 'Edad materna (a la gesta)', 'c'], ['rh_madre', 'Tipo y Rh de la madre', 'c'], ['trans_emb', 'Trastornos del embarazo', 'a'], ['via_nac', 'Vía de nacimiento', ['', 'Parto', 'Cesárea']], ['asfixia', 'Asfixia', ['NO', 'SÍ']], ['peso_nac', 'Peso al nacer', 'c'], ['rh_rn', 'Tipo y Rh del recién nacido', 'c'], ['trans_neo', 'Trastornos neonatales', 'a'], ['trat_neo', 'Tratamientos', 'a']] },
    { t: 'Antecedentes heredofamiliares', siNo: ['h', HEREDO_PED] },
    { t: 'Antecedentes personales no patológicos', c: [['seno', 'Seno materno (tiempo)', 'c'], ['formula', 'Fórmula', 'c'], ['ablactacion', 'Ablactación (edad y alimentos de inicio)', 'c'], ['alim_actual', 'Alimentación actual', 'c'],
      ['vac_bcg', 'Vacuna BCG (dosis)', 'c'], ['vac_sabin', 'Sabin / polio (dosis)', 'c'], ['vac_dpt', 'DPT, cuádruple o hexavalente (dosis)', 'c'], ['vac_hepb', 'Hepatitis B (dosis)', 'c'], ['vac_otras', 'Otras vacunas', 'c'],
      ['ds_cefalico', 'Sostén cefálico (edad)', 'c'], ['ds_sedente', 'Posición sedente (edad)', 'c'], ['ds_marcha', 'Marcha (edad)', 'c'], ['ds_esfinteres', 'Control de esfínteres (edad)', 'c'], ['ds_fonemas', 'Primeros fonemas (edad)', 'c'], ['aprov_escolar', 'Aprovechamiento escolar', 'c'],
      ['habitat', 'Hábitat', ['', 'Urbano', 'Rural']], ['drenaje', 'Drenaje', ['', 'SÍ', 'NO']], ['agua', 'Agua potable', ['', 'SÍ', 'NO']], ['excretas', 'Disposición de excretas', 'c'], ['alergias', 'Alergias', 'c']] },
    { t: 'Antecedentes personales patológicos', siNo: ['pp', PATOL_PED] },
    { t: 'Interrogatorio por aparatos y sistemas', c: APARATOS.map(([k, l]) => [k, l, 'c']) },
    { t: 'Exploración física', sv: true, c: [['pc', 'Perímetro cefálico (cm)', 'c']] },
    { t: 'Exploración por regiones', c: [['ex_cabeza', 'Cabeza y cuello', 'a'], ['ex_cardio', 'Cardiorrespiratorio', 'a'], ['ex_abdomen', 'Abdomen', 'a'], ['ex_genitales', 'Genitales', 'c'], ['ex_extrem', 'Extremidades', 'c'], ['ex_piel', 'Piel y anexos', 'c'], ['ex_neuro', 'Exploración neurológica', 'c'], ['lab_gab', 'Laboratorio y gabinete', 'a']] },
    { t: 'Plan', c: [['plan', 'Plan', 'a']] },
  ],
  ginecologica: [
    { t: 'Motivo de su visita', motivoGin: true },
    { t: 'Antecedentes heredofamiliares', siNo: ['h', HEREDO] },
    { t: 'Antecedentes personales no patológicos', c: [['tabaquismo', 'Tabaquismo', 'c'], ['alcoholismo', 'Alcoholismo', 'c'], ['padecimientos', 'Padecimientos', 'c'],
      ['hirsutismo', 'Hirsutismo', 'c'], ['galactorrea', 'Galactorrea', 'c'], ['perdida_peso', 'Pérdida de peso', 'c'], ['aumento_peso', 'Aumento de peso', 'c'], ['ejercicio', 'Ejercicio', 'c'], ['dieta', 'Dieta', 'c'], ['riesgo_trabajo', 'Riesgo de trabajo', 'c'],
      ['drogas_med', 'Drogas y medicamentos', 'c'], ['alergias', 'Alergias', 'c'], ['inmunizaciones', 'Inmunizaciones', 'c'], ['transfusiones', 'Transfusiones', 'c'], ['np_otros', 'Otros antecedentes no patológicos', 'a']] },
    { t: 'Antecedentes gineco-obstétricos', c: [['menarca', 'Menarca', 'c'], ['ritmo', 'Ciclo', 'c'], ['fum', 'Fecha de última menstruación', 'f'], ['dismenorrea', 'Dismenorrea', ['NO', 'Leve', 'Moderada', 'Severa']], ['inducida', 'Inducida', 'c'],
      ['ivsa', 'Inicio de vida sexual', 'c'], ['frec_coital', 'Frecuencia coital', 'c'],
      ['gesta', 'Gesta', 'c'], ['para', 'Para', 'c'], ['cesareas', 'Cesáreas', 'c'], ['abortos', 'Abortos', 'c'], ['ectopicos', 'Ectópicos', 'c'], ['menopausia', 'Menopausia', 'c'], ['citologia', 'Citología', 'c']] },
    { t: 'Evolución de los embarazos', tabla: ['emb', [['fecha', 'Fecha'], ['concebir', 'Tiempo aproximado de parto'], ['eg', 'Edad gestacional'], ['compl', 'Complicaciones'], ['sexo', 'Sexo'], ['peso', 'Peso'], ['fum', 'FUM'], ['fcf', 'FCF'], ['vivo', 'Vivo actualmente']], 1, 10] },
    { t: 'Anticoncepción', tabla: ['anti', [['metodo', 'Método'], ['duracion', 'Duración de uso'], ['razon', 'Razón de interrupción']], 1, 6] },
    { t: 'Estudios anteriores y tratamientos previos', c: [['estudios_ant', 'Estudios anteriores', 'a'], ['trat_previos', 'Tratamientos previos', 'a']] },
    { t: 'Exploración física', sv: true, c: [['ex_libre', 'Exploración física (texto libre)', 'a'], ['ex_cabeza', 'Cabeza', 'c'], ['ex_cardio', 'Cardiopulmonar', 'c'], ['ex_mamas', 'Mamas', 'c'], ['ex_tanner', 'Tanner', 'c'], ['ex_extrem', 'Extremidades', 'c'], ['ex_otros', 'Otros', 'c']] },
    { t: 'Genitales', c: [['gen_clitoris', 'Clítoris', 'c'], ['gen_vello', 'Vello (Tanner y tipo)', 'c'], ['gen_vulva', 'Vulva', 'c'], ['gen_vagina', 'Vagina', 'c'], ['gen_cervix', 'Cérvix', 'c'], ['gen_utero', 'Útero', 'c'], ['gen_anexos', 'Anexos', 'c'], ['gen_lus', 'Ligamentos uterosacros', 'c']] },
    { t: 'Ultrasonido', c: [['ultrasonido', 'Ultrasonido', 'a']] },
    { t: 'Plan terapéutico', c: [['plan', 'Plan terapéutico', 'a']] },
  ],
};
const MOTIVOS_GIN = ['Embarazo', 'Revisión', 'Tratamiento de infertilidad', 'Papanicolaou'];
function seccionesHcForm(tipo, hc, s, fila) {
  return HC_SECC[tipo].map((sec) => {
    let cuerpo = '';
    if (sec.motivoGin) cuerpo = `<div class="chks">${MOTIVOS_GIN.map((x) => `<label class="chk"><input type="checkbox" name="motivo_gin" value="${esc(x)}"> ${esc(x)}</label>`).join('')}</div>${campo('motivo', 'Otro motivo o detalle', '')}`;
    if (sec.siNo) cuerpo = `<div class="antcol">${fila(sec.siNo[0], sec.siNo[1], {})}</div>`;
    if (sec.tabla) cuerpo = tablaDin(sec.tabla[0], sec.tabla[1], [], sec.tabla[2], sec.tabla[3]);
    if (sec.sv) cuerpo += svCampos(s);
    if (sec.c) cuerpo += `<div class="fgrid">${sec.c.map(([k, l, t]) => Array.isArray(t) ? `<label>${esc(l)}<select name="${k}">${opts(t)}</select></label>` : t === 'a' ? `<label class="full">${esc(l)}<textarea name="${k}"></textarea></label>` : t === 'f' ? `<label>${esc(l)}<input type="date" name="${k}"></label>` : campo(k, esc(l), '')).join('')}</div>`;
    return `<h4>${esc(sec.t)}</h4>${cuerpo}`;
  }).join('');
}
function leerSeccionesHc(tipo, f, d) {
  const g = (k) => (f.get(k) || '').trim();
  for (const sec of HC_SECC[tipo]) {
    if (sec.motivoGin) d.motivo_gin = f.getAll('motivo_gin');
    if (sec.siNo) { const [pre, lista] = sec.siNo; lista.forEach((x, i) => { d[pre + i] = leerSiNo(g(pre + i + '_s'), g(pre + i + '_d')); }); const ns = f.getAll(pre + 'x_n'), ss = f.getAll(pre + 'x_v_s'), ds = f.getAll(pre + 'x_v_d'); d[pre + '_extra'] = ns.map((n, i) => ({ n: n.trim(), v: leerSiNo(ss[i], ds[i]) })).filter((o) => o.n); }
    if (sec.tabla) d[sec.tabla[0]] = leerTabla(f, sec.tabla[0], sec.tabla[1]);
    if (sec.sv) d.signos = leerSv(f);
    for (const [k] of sec.c || []) d[k] = g(k);
  }
}
function hojasHcTipo(tipo, p, d, m, cabHc) {
  const ant = (pre, lista) => lista.map((x, i) => `<div class="ar"><span>${esc(x)}</span><b>${up(d[pre + i])}</b></div>`).join('') + (d[pre + '_extra'] || []).map((o) => `<div class="ar"><span>${esc(o.n)}</span><b>${up(o.v)}</b></div>`).join('');
  const imc = (() => { const kg = parseFloat(d.signos?.peso), t = parseFloat(d.signos?.talla); if (!kg || !t) return ''; const mt = t > 3 ? t / 100 : t; return (kg / (mt * mt)).toFixed(1); })();
  const partes = HC_SECC[tipo].map((sec) => {
    let h = `<div class="st">${esc(sec.t)}</div>`;
    if (sec.motivoGin) h += `<div class="gr g4">${MOTIVOS_GIN.map((x) => celda(x, (d.motivo_gin || []).includes(x) ? '<b>☒</b>' : '☐', 'c')).join('')}</div>${d.motivo ? caja('Detalle', d.motivo) : ''}`;
    if (sec.siNo) h += `<div class="ant1">${ant(sec.siNo[0], sec.siNo[1])}</div>`;
    if (sec.tabla) { const [k, cols] = sec.tabla, r = [...(d[k] || [])]; while (r.length < 3) r.push({}); h += `<table class="hft tabla"><tr>${cols.map(([, l]) => `<th>${esc(l)}</th>`).join('')}</tr>${r.map((o) => `<tr>${cols.map(([c]) => `<td>${up(o[c])}</td>`).join('')}</tr>`).join('')}</table>`; }
    if (sec.sv) h += svFila(d.signos) + (imc ? `<div class="gr g4">${celda('Índice de masa corporal', imc, 'c')}</div>` : '');
    const cs = sec.c || [], cortos = cs.filter(([, , t]) => t !== 'a'), largos = cs.filter(([, , t]) => t === 'a');
    for (let i = 0; i < cortos.length; i += 4) h += `<div class="gr g4">${cortos.slice(i, i + 4).map(([k, l, t]) => celda(esc(l), t === 'f' && d[k] ? d[k].split('-').reverse().join('/') : up(d[k]))).join('')}</div>`;
    h += largos.map(([k, l]) => caja(esc(l), d[k], 'med')).join('');
    return `<div class="sec">${h}</div>`;
  }).join('');
  return `<section class="hoja">${cabHc()}${banda(HC_TITULO[tipo])}
    ${caja('Motivo de consulta', String(d.motivo_consulta || '').toUpperCase(), 'az')}<div class="st">Padecimiento actual</div>${caja('Inicio, evolución y estado actual', String(d.padecimiento || '').toUpperCase(), 'med')}
    ${partes}<div class="st">Diagnóstico${tipo === 'pediatrica' ? ' (impresión diagnóstica)' : ''}</div>${caja('Diagnóstico', String(d.diagnostico || '').toUpperCase(), 'az')}${firma(m)}${pie(m)}</section>`;
}

function formularioDoc(p, aSuelta, tSuelto, extra = '') {
  if (faltanDatos().length) return `<div class="card"><h3>Faltan tus datos para formatos</h3><p>Para emitir formatos con validez, el encabezado debe llevar la institución que expidió tu título y el domicilio del consultorio. La cédula es opcional: si no la tienes registrada, el formato dice «Cédula profesional: todavía no registrada».</p>
    <div class="row"><button class="btn" data-fmt="perfil">Capturar mis datos</button><button type="button" data-fmt="cancel">Regresar</button></div></div>`;
  const a = aSuelta || p.atenciones.find((x) => x.id === docForm.aid), t = tSuelto || docForm.tipo, cx = contexto(p, a), s = cx.signos || a.signos || {};
  const hc = ultimoDoc(p, 'historia')?.datos || {};
  const dx = campo('diagnostico', 'Diagnóstico', cx.dx || a.diagnostico || '');
  const cama = cx.cama || a.cama || '', alerg = cx.alergias || alergiasTxt(p), meds = cx.meds || medsDe(p, a.id);
  const aviso = cx.fuentes.length ? `<p class="prellenado">Llenado con lo que ya capturaste en este folio: ${esc([...new Set(cx.fuentes)].join(', '))}. Revisa y ajusta lo que haga falta.</p>` : '';
  let cuerpo = '';
  if (t === 'indicaciones') cuerpo = `<div class="fgrid">${campo('cama', 'Cama', cama)}${campo('dieta', 'Dieta', cx.dieta || '')}${campo('alergias', 'Alergias / nota', alerg)}</div>
    ${area('soluciones', 'Soluciones (una por renglón)', '', '', 'Ej. Solución Hartmann 250 mililitros para 4 horas')}
    <h4>Medicamentos</h4><div>${filasMeds(meds)}</div>
    ${area('otras', 'Otras indicaciones y cuidados (una por renglón)', '', '', 'Ej. Tomar biometría hemática\nPasar a quirófano')}<h4>Diagnóstico</h4>${dx}`;
  const hoyISO = localISO().slice(0, 10);
  if (t === 'receta') cuerpo = `<div class="fgrid">${campo('peso', 'Peso (kg)', cx.peso || s.peso || '')}<label>Próxima cita<input type="date" name="proxima" value="${esc(cx.proxima || '')}" min="${hoyISO}"></label></div>
    <h4>Medicamentos</h4><div>${filasMeds(meds)}</div>${area('observaciones', 'Observaciones o indicaciones generales', cx.observaciones || '')}<h4>Diagnóstico</h4>${dx}`;
  if (t === 'evolucion') cuerpo = `${dx}${svCampos(s)}<div class="fgrid">${campo('cama', 'Cama', cama)}</div>${area('pendientes', 'Pendientes y plan (de la consulta)', cx.pendientes || '')}${area('evolucion', 'Evolución y actualización del cuadro clínico (incluye tabaco, alcohol u otras sustancias si aplica)', cx.evolucion || '')}
    ${area('resultados', 'Resultados relevantes de estudios solicitados previamente', '')}${area('tratamiento', 'Tratamiento e indicaciones médicas (dosis, vía y periodicidad)', medsTexto(meds))}${campo('pronostico', 'Pronóstico', cx.pronostico || '')}`;
  if (t === 'egreso') {
    const ingreso = p.atenciones.filter((x) => x.tipo === 'Ingreso' && x.folio <= a.folio).pop();
    const fIng = (ingreso || a).fecha.slice(0, 10);
    cuerpo = `${campo('diagnostico', 'Diagnóstico de egreso', cx.dx || a.diagnostico || '')}<div class="fgrid"><label>Fecha de ingreso<input type="date" name="ingreso" value="${esc(fIng)}"></label><label>Fecha de egreso<input type="date" name="egreso" value="${hoyISO}"></label>${campo('cama', 'Cama', cama)}<label>Motivo de egreso<select name="motivo">${opts(MOTIVOS_EGRESO)}</select></label></div>
      ${area('procedimiento', 'Resumen de la evolución y estado actual', cx.evolucion || cx.resumen || '')}${area('manejo', 'Manejo durante la estancia hospitalaria')}${area('pendientes', 'Problemas clínicos pendientes y plan de manejo', cx.pendientes || '')}${area('factores', 'Atención de factores de riesgo (tabaco, alcohol u otras sustancias)', 'Sin factores de riesgo identificados')}
      <h4>Indicaciones al alta</h4>${campo('dieta', 'Dieta', cx.dieta || '')}${area('cuidados', 'Curación y cuidados')}
      <div class="fgrid"><label>Próxima cita<input type="date" name="proxima" value="${esc(cx.proxima || '')}"></label>${campo('seguimiento', 'Seguimiento')}</div>
      ${area('alarma', 'Datos de alarma: acudir a urgencias si presenta', 'Dolor intenso, sangrado o fiebre')}${area('pronostico', 'Pronóstico', 'Reservado a respuesta a tratamiento')}`;
  }
  if (t === 'laboratorio') cuerpo = `${dx}<div class="labf">${LAB.map((col) => `<div>${col.map(([g, its]) => `<h4>${g}</h4>${its.map((i) => i === '@otros' ? campo('otros_cual', 'Cuál', '') : i === '@cultivo' ? campo('cultivo', 'Cultivo / espécimen', '') : `<label class="chk"><input type="checkbox" name="lab" value="${esc(i)}"> ${esc(i)}</label>`).join('')}`).join('')}</div>`).join('')}</div>`;
  if (t === 'imagen') cuerpo = `${dx}${[1, 2, 3, 4].map((n) => `<div class="fgrid">${campo('est' + n, 'Estudio solicitado ' + n)}${campo('ind' + n, 'Indicaciones')}</div>`).join('')}${area('cuadro', 'Cuadro clínico', cx.resumen || 'Seguimiento médico')}`;
  if (t === 'interconsulta') cuerpo = `${dx}${svCampos(s)}<div class="fgrid">${campo('cama', 'Cama', cama)}${campo('consultante', 'Servicio consultante', me.especialidad || '')}${campo('interconsultado', 'Servicio interconsultado', cx.interconsultado || '')}</div>
    ${area('motivo', 'Motivo de la interconsulta', cx.motivo || '')}${area('resumen', 'Resumen del caso clínico', cx.resumen || 'Seguimiento médico')}${area('criterios', 'Criterios diagnósticos')}${area('plan_estudios', 'Plan de estudios')}${area('sugerencias', 'Sugerencias diagnósticas y de tratamiento')}${area('medicamentos', 'Medicamentos', meds.map((m) => m.m).join('; '))}${area('medidas', 'Medidas generales', cx.dieta ? 'Dieta: ' + cx.dieta : '')}${campo('pronostico', 'Pronóstico', cx.pronostico || '')}`;
  if (t === 'historia') {
    const fila = (pre, lista, val = {}) => lista.map((x, i) => `<div class="ant"><span>${esc(x)}</span>${siNo(pre + i, val[pre + i] ?? 'NO', x)}</div>`).join('')
      + `<div class="antextra" data-pre="${pre}">${(val[pre + '_extra'] || []).map((o) => antExtra(pre, o)).join('')}</div><button type="button" class="rxmas" data-antmas="${pre}">+ Agregar antecedente</button>`;
    const sel = `<div class="hctipo"><span>Tipo de historia clínica</span>${HC_TIPOS.map(([k, l]) => `<button type="button" data-hctipo="${k}" aria-pressed="${hcTipo === k}">${l}</button>`).join('')}</div>${hojaFrontalForm(p)}`;
    if (hcTipo !== 'general') cuerpo = `${sel}${campo('motivo_consulta', 'Motivo de consulta', '')}<h4>Padecimiento actual</h4>${area('padecimiento', 'Inicio, evolución y estado actual', cx.resumen || '')}
      ${seccionesHcForm(hcTipo, hc, s, fila)}<h4>Diagnóstico${hcTipo === 'pediatrica' ? ' (impresión diagnóstica)' : ''}</h4>${dx}`;
    else cuerpo = `${sel}${campo('motivo', 'Motivo de consulta', '')}
      <h4>Padecimiento actual</h4>${area('padecimiento', 'Inicio, evolución y estado actual', cx.resumen || '')}
      <h4>Ficha de identificación y hábitos</h4><div class="fgrid">${campo('nacimiento', 'Fecha de nacimiento', p.nacimiento ? p.nacimiento.split('-').reverse().join('/') : '')}${campo('civil', 'Estado civil', hc.civil)}${campo('escolaridad', 'Escolaridad', hc.escolaridad)}${campo('ocupacion', 'Ocupación', hc.ocupacion)}
      ${campo('procedencia', 'Procedencia', hc.procedencia)}${campo('telefono', 'Teléfono', p.telefono || '')}${campo('tabaquismo', 'Tabaquismo', hc.tabaquismo || 'Negativo')}${campo('alcoholismo', 'Alcoholismo', hc.alcoholismo || 'Negativo')}${campo('actividad', 'Actividad física', hc.actividad || '')}${campo('alergias', 'Alergias', cx.alergias || (p.alergias.length ? alergiasTxt(p) : 'No'))}</div>
      <h4>Antecedentes · elige NO o SÍ; con SÍ escribe quién, cuál o desde cuándo</h4><div class="grid2"><div><b class="mut">Heredofamiliares</b>${fila('h', HEREDO, hc)}</div><div><b class="mut">Personales patológicos</b>${fila('pp', PATOL, hc)}</div></div>
      <div class="grid2 antotros">${[['quirurgicos', 'Quirúrgicos'], ['traumaticos', 'Traumáticos'], ['transfusiones', 'Transfusiones']].map(([k, l]) => `<div class="ant"><span>${l}</span>${siNo(k, hc[k] || 'NO', l)}</div>`).join('')}</div>
      ${area('interrogatorio', 'Interrogatorio por aparatos y sistemas', INTERROGATORIO_STD)}
      <h4>Reverso</h4>${svCampos(s)}${area('exploracion', 'Exploración física', cx.exploracion || EXPLORACION_STD)}
      ${area('estudios', 'Estudios solicitados', cx.estudios || '')}${area('pendientes', 'Pendientes y plan', cx.pendientes || '')}
      ${area('tratamiento', 'Tratamiento (un medicamento por renglón)', medsTexto(meds))}${area('reservado', 'Reservado a respuesta a tratamiento')}
      <h4>Diagnóstico</h4>${dx}`;
  }
  return `<form class="card fdoc" data-form="${aSuelta ? 'docsuelto' : 'doc'}" data-tipo="${t}"><h3>${esc(FORMATOS[t])} ${aSuelta ? '' : `<span class="tag">Folio ${a.folio}</span>`}</h3>
    <p class="mut">${esc(p.nombre)} ${esc(p.apellidos)} · ${edad(p.nacimiento).v} ${edad(p.nacimiento).u}. Al firmar, el formato queda guardado sin cambios y se abre para imprimir.</p>
    ${aviso}${t === 'historia' ? `<input type="hidden" name="hc_tipo" value="${hcTipo}">` : ''}${cuerpo}${extra}<div class="row"><button class="btn">Firmar y ver vista previa</button>${t === 'historia' ? `<button type="button" data-hcborrador>Guardar borrador</button>${p.borradores?.historia ? '<button type="button" class="danger" data-hcdescartar>Descartar borrador</button>' : ''}<span class="mut hcestado">${p.borradores?.historia ? 'Borrador guardado el ' + fecha(p.borradores.historia.actualizado) : ''}</span>` : ''}${aSuelta ? '' : '<button type="button" data-fmt="cancel">Cancelar</button>'}</div></form>`;
}

function datosDoc(t, f) {
  const g = (k) => (f.get(k) || '').trim();
  const d = { diagnostico: g('diagnostico') };
  if (t === 'indicaciones') Object.assign(d, { cama: g('cama'), dieta: g('dieta'), alergias: g('alergias'), soluciones: g('soluciones').split('\n').map((x) => x.trim()).filter(Boolean), meds: leerMeds(f), otras: g('otras').split('\n').map((x) => x.trim()).filter(Boolean) });
  if (t === 'receta') Object.assign(d, { peso: g('peso'), proxima: g('proxima'), meds: leerMeds(f), observaciones: g('observaciones') });
  if (t === 'evolucion') Object.assign(d, { signos: leerSv(f), cama: g('cama'), pendientes: g('pendientes'), evolucion: g('evolucion'), resultados: g('resultados'), tratamiento: g('tratamiento'), pronostico: g('pronostico') });
  if (t === 'egreso') { for (const k of ['ingreso', 'egreso', 'cama', 'motivo', 'procedimiento', 'manejo', 'factores', 'pendientes', 'dieta', 'cuidados', 'proxima', 'seguimiento', 'alarma', 'pronostico']) d[k] = g(k); }
  if (t === 'laboratorio') Object.assign(d, { lab: f.getAll('lab'), otros_cual: g('otros_cual'), cultivo: g('cultivo') });
  if (t === 'imagen') Object.assign(d, { estudios: [1, 2, 3, 4].map((n) => ({ e: g('est' + n), i: g('ind' + n) })), cuadro: g('cuadro') });
  if (t === 'interconsulta') Object.assign(d, { signos: leerSv(f), cama: g('cama'), consultante: g('consultante'), interconsultado: g('interconsultado'), motivo: g('motivo'), resumen: g('resumen'), criterios: g('criterios'), plan_estudios: g('plan_estudios'), sugerencias: g('sugerencias'), medicamentos: g('medicamentos'), medidas: g('medidas'), pronostico: g('pronostico') });
  if (t === 'historia' && f.get('hc_tipo') && f.get('hc_tipo') !== 'general') {
    d.hc_tipo = g('hc_tipo'); d.hf = leerHojaFrontal(f); d.motivo_consulta = g('motivo_consulta'); d.padecimiento = g('padecimiento');
    leerSeccionesHc(d.hc_tipo, f, d);
  } else if (t === 'historia') {
    d.hc_tipo = 'general'; d.hf = leerHojaFrontal(f);
    d.motivo = g('motivo');
    for (const pre of ['h', 'pp']) { const ns = f.getAll(pre + 'x_n'), ss = f.getAll(pre + 'x_v_s'), ds = f.getAll(pre + 'x_v_d'); d[pre + '_extra'] = ns.map((n, i) => ({ n: n.trim(), v: leerSiNo(ss[i], ds[i]) })).filter((o) => o.n); }
    for (const k of ['nacimiento', 'civil', 'escolaridad', 'ocupacion', 'procedencia', 'telefono', 'tabaquismo', 'alcoholismo', 'actividad', 'alergias', 'padecimiento', 'interrogatorio', 'exploracion', 'estudios', 'pendientes', 'reservado']) d[k] = g(k);
    for (const k of ['quirurgicos', 'traumaticos', 'transfusiones']) d[k] = leerSiNo(g(k + '_s'), g(k + '_d'));
    HEREDO.forEach((x, i) => { d['h' + i] = leerSiNo(g('h' + i + '_s'), g('h' + i + '_d')); }); PATOL.forEach((x, i) => { d['pp' + i] = leerSiNo(g('pp' + i + '_s'), g('pp' + i + '_d')); });
    d.signos = leerSv(f); d.tratamiento = g('tratamiento').split('\n').map((x) => x.trim()).filter(Boolean);
  }
  if (t === 'laboratorio' && !d.lab.length && !d.otros_cual && !d.cultivo) throw new Error('Marca al menos un estudio');
  if (t === 'indicaciones' && !d.meds.length && !d.otras.length && !(d.soluciones || []).length) throw new Error('Agrega al menos una solución, un medicamento o una indicación');
  if (t === 'indicaciones' && d.meds.some((x) => !x.d)) throw new Error('Cada medicamento necesita dosis, vía y frecuencia');
  if (t === 'receta' && d.meds.some((x) => !x.d || !x.du)) throw new Error('Cada medicamento necesita dosis, vía, frecuencia y duración');
  if (t === 'receta' && !d.meds.length) throw new Error('Agrega al menos un medicamento');
  if (t === 'evolucion' && (!d.evolucion || !d.diagnostico || !d.tratamiento || !d.pronostico)) throw new Error('NOM-004 6.2: la nota de evolución necesita evolución, diagnóstico, tratamiento e indicaciones, y pronóstico');
  if (t === 'egreso' && (!d.procedimiento || !d.egreso)) throw new Error('El resumen de egreso necesita fecha de egreso y resumen clínico');
  if (t === 'imagen' && !d.estudios.some((x) => x.e)) throw new Error('Escribe al menos un estudio');
  return d;
}

// ---------- impresión con el diseño del hospital ----------
const fmtFecha = (iso) => { const d = new Date(iso); return { f: `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`, h: `${pad2(d.getHours())}:${pad2(d.getMinutes())}` }; };
const up = (v) => esc(String(v ?? '').toUpperCase());
const celda = (l, v, c = '') => `<div class="ce ${c}"><label>${l}</label><div class="v">${v || '&nbsp;'}</div></div>`;
function encabezado(m) {
  const linea = [m.profesion, m.universidad, m.cedula_esp && m.especialidad && 'Especialidad en ' + m.especialidad, m.cedula && 'Céd. Prof. ' + m.cedula, m.cedula_esp && 'Céd. Esp. ' + m.cedula_esp, m.reg_ssa && 'REG. S.S.A. ' + m.reg_ssa].filter(Boolean).map(esc).join(' · ');
  return `<div class="fh"><img src="/img/logo.png" alt=""><div class="dr"><b>${up(m.nombre)}</b><small>${linea}</small></div>
    <div class="hs">HOSPITAL DE<small>ESPECIALIDADES MÉDICAS</small>AHUALULCO</div></div>`;
}
const pie = (m) => `<div class="pie">${[m.domicilio, m.telefono && 'Tel. ' + m.telefono, m.correo].filter(Boolean).map(esc).join(' · ') || esc(hospital)}</div>`;
const firma = (m) => `<div class="firma"><div class="raya"></div><b>${up(m.nombre)}</b><small>${esc(m.profesion || 'Médico')}${m.universidad ? ' · ' + esc(m.universidad) : ''}</small><small>${m.cedula ? 'Céd. Prof. ' + esc(m.cedula) : 'Cédula profesional: todavía no registrada'}${m.cedula_esp ? ' · Céd. Esp. ' + esc(m.cedula_esp) : ''}</small></div>`;
// Ficha de identificación impresa (encabezado de la hoja frontal).
function fichaImpresa(p) {
  const e = edad(p.nacimiento), sexo = p.sexo === 'F' ? 'FEMENINO' : p.sexo === 'M' ? 'MASCULINO' : 'OTRO';
  return `<div class="st">Ficha de identificación</div><div class="gr gfi">${celda('Paciente', `<b>${up(p.nombre + ' ' + p.apellidos)}</b>`)}${celda('Registro', `<b>${esc(p.expediente)}</b>`, 'c')}${celda('F. nacimiento', p.nacimiento ? p.nacimiento.split('-').reverse().join('/') : '', 'c')}${celda('Edad', `${e.v} ${up(e.u)}`, 'c')}${celda('Sexo', sexo, 'c')}</div>
    <div class="gr gfi2">${celda('CURP', up(p.curp || 'Pendiente'))}${celda('Grupo sanguíneo', up(p.sangre || '—'), 'c')}${celda('Área / cama', up((p.area || '') + (p.cama ? ' · ' + p.cama : '')), 'c')}${celda('Domicilio', up(p.direccion || ''))}</div>`;
}
function filaPaciente(p, a, d, lab) {
  const e = edad(p.nacimiento), fh = fmtFecha(d.fecha || a.fecha), sexo = p.sexo === 'F' ? 'FEMENINO' : p.sexo === 'M' ? 'MASCULINO' : 'OTRO';
  return lab ? `<div class="gr gl">${celda('Paciente', `<b>${up(p.nombre + ' ' + p.apellidos)}</b>`)}${celda('Edad', `${e.v} ${up(e.u)}`, 'c')}${celda('Sexo', sexo, 'c')}${celda('F. nacimiento', p.nacimiento ? p.nacimiento.split('-').reverse().join('/') : '', 'c')}${celda('Fecha', fh.f, 'c')}</div>`
    : `<div class="gr gp">${celda('Paciente', `<b>${up(p.nombre + ' ' + p.apellidos)}</b>`)}${celda('Edad', `${e.v} ${up(e.u)}`, 'c')}${celda('Sexo', sexo, 'c')}${celda(a.etq || 'Folio', `<b>${a.folio}</b>`, 'c')}${celda('Fecha', fh.f, 'c')}${celda('Hora', fh.h, 'c')}</div>`;
}
const diag = (d) => `<div class="gr">${celda('Diagnóstico', `<b>${up(d.diagnostico)}</b>`)}</div>`;
const svFila = (s = {}) => `<div class="gr g7">${celda('TA (mmHg)', esc(s.ta), 'c')}${celda('FC (lpm)', esc(s.fc), 'c')}${celda('FR (rpm)', esc(s.fr), 'c')}${celda('T° (°C)', esc(s.temp), 'c')}${celda('SAT O2 (%)', esc(s.sat), 'c')}${celda('Peso (kg)', esc(s.peso), 'c')}${celda('Talla', esc(s.talla), 'c')}${s.glucosa !== undefined ? celda('Glucosa (mg/dL)', esc(s.glucosa), 'c') : ''}</div>`;
const renglones = (arr, min) => { const r = [...arr]; while (r.length < min) r.push(''); return r.map((x) => `<div class="ln">${x || '&nbsp;'}</div>`).join(''); };
const caja = (l, v, alto = '') => `<div class="cj ${alto}"><label>${l}</label><div class="v">${esc(v || '').replace(/\n/g, '<br>') || '&nbsp;'}</div></div>`;
const banda = (t) => `<div class="band">${t}</div>`;

function hojaDoc(p, a, doc) {
  const d = { ...doc.datos, fecha: doc.fecha }, m = d.medico || {}, t = doc.tipo;
  const cab = (lab) => encabezado(m) + filaPaciente(p, a, d, lab) + diag(d);
  if (t === 'indicaciones') return `<section class="hoja">${cab()}${banda('INDICACIONES MÉDICAS')}
    <div class="gr g3">${celda('Cama', up(d.cama))}${celda('Dieta', up(d.dieta))}${celda('Alergias / nota', up(d.alergias))}</div>
    ${d.soluciones ? `<div class="st">Soluciones</div>${renglones(d.soluciones.map(up), 4)}` : ''}
    <div class="st">Medicamentos</div>${renglones(d.meds.map((x, i) => `${i + 1}.&nbsp; ${up(x.m)}${x.d ? ' — ' + up(x.d) : ''}${x.du ? ' · ' + up(x.du) : ''}`), d.soluciones ? 5 : 5)}
    <div class="st">Otras indicaciones y cuidados</div>${renglones(d.otras.map(up), d.soluciones ? 5 : 9)}${firma(m)}${pie(m)}</section>`;
  const dmy = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
  if (t === 'receta') {
    const e = edad(p.nacimiento), fh = fmtFecha(d.fecha);
    const filas = [...d.meds]; while (filas.length < 4) filas.push({ m: '', d: '', du: '' });
    return `<section class="hoja receta">${encabezado(m)}<div class="gr grx">${celda('Paciente', `<b>${up(p.nombre + ' ' + p.apellidos)}</b>`)}${celda('Edad', `${e.v} ${up(e.u)}`, 'c')}${celda('Fecha', fh.f, 'c')}${celda('Peso (kg)', esc(d.peso), 'c')}</div>${diag(d)}
      <div class="rx2"><div><table class="rxt"><thead><tr><th>Medicamento</th><th>Indicación</th></tr></thead><tbody>${filas.map((x) => `<tr><td><b>${up(x.m) || '&nbsp;'}</b></td><td>${up(x.d)}${x.du ? ' · ' + up(x.du) : ''}</td></tr>`).join('')}</tbody></table>
        <div class="rxobs">${esc(d.observaciones || '').replace(/\n/g, '<br>') || '&nbsp;'}</div></div>
        <div class="rxlado"><div class="pc2"><label>Próxima cita</label><b>${dmy(d.proxima) || '&nbsp;'}</b></div><p class="traer">Favor de traer esta receta en su próxima consulta.</p>${firma(m)}</div></div>${pie(m)}</section>`;
  }
  if (t === 'evolucion') return `<section class="hoja">${cab()}${banda('NOTA DE EVOLUCIÓN')}${svFila(d.signos)}
    <div class="gr gpl">${celda('Cama', up(d.cama))}${celda('Pendientes y plan (de la consulta)', up(d.pendientes))}</div>
    <div class="st">Evolución y actualización del cuadro clínico</div>${caja('', d.evolucion, d.tratamiento !== undefined ? 'alto' : 'alto xl')}
    ${d.resultados ? caja('Resultados relevantes de estudios', d.resultados, 'med') : ''}${d.tratamiento ? caja('Tratamiento e indicaciones médicas', d.tratamiento, 'med') : ''}${d.pronostico ? caja('Pronóstico', d.pronostico) : ''}${firma(m)}${pie(m)}</section>`;
  if (t === 'egreso') {
    const dias = d.ingreso && d.egreso ? Math.max(0, Math.round((new Date(d.egreso) - new Date(d.ingreso)) / 864e5)) : '';
    return `<section class="hoja eg">${cab()}${banda('RESUMEN DE EGRESO')}<div class="st">Estancia</div>
      <div class="gr g4">${celda('Fecha de ingreso', dmy(d.ingreso), 'c az')}${celda('Fecha de egreso', dmy(d.egreso), 'c az')}${celda('Estancia (días)', `<b>${dias}</b>`, 'c')}${celda('Cama', up(d.cama), 'c az')}</div>
      <div class="st">Diagnósticos y motivo de egreso</div><div class="gr g2">${celda('Diagnóstico de egreso', `<b>${up(d.diagnostico)}</b>`)}${celda('Motivo de egreso', up(d.motivo), 'az')}</div>
      <div class="st">Resumen clínico</div>${caja('Resumen de la evolución y estado actual', String(d.procedimiento || '').toUpperCase(), d.manejo ? 'med az' : 'alto az')}${d.manejo ? caja('Manejo durante la estancia', String(d.manejo).toUpperCase(), 'med') : ''}${caja('Problemas pendientes y plan', String(d.pendientes || '').toUpperCase(), 'med')}${d.factores ? caja('Factores de riesgo', String(d.factores).toUpperCase()) : ''}
      <div class="st">Indicaciones al alta</div>${caja('Dieta', String(d.dieta || '').toUpperCase(), 'az')}${caja('Curación y cuidados', String(d.cuidados || '').toUpperCase(), 'med az')}
      <div class="gr g2">${celda('Próxima cita', dmy(d.proxima), 'c')}${celda('Seguimiento', up(d.seguimiento))}</div>
      ${caja('Datos de alarma: acudir a urgencias si presenta', String(d.alarma || '').toUpperCase(), 'med az')}<div class="st">Pronóstico</div>${caja('', d.pronostico, 'med')}${firma(m)}${pie(m)}</section>`;
  }
  if (t === 'laboratorio') {
    const sel = new Set(d.lab);
    const it = (i) => i === '@otros' ? `<div class="it tx">Cuál: <b>${up(d.otros_cual)}</b></div>` : i === '@cultivo' ? `<div class="it tx">Cultivo / espécimen: <b>${up(d.cultivo)}</b></div>` : `<div class="it${sel.has(i) ? ' on' : ''}">${sel.has(i) ? '☑' : '☐'} ${esc(i.replace(' (cardiaca)', ''))}</div>`;
    return `<section class="hoja">${cab(true)}${banda('SOLICITUD DE LABORATORIO')}<div class="labg">${LAB.map((col) => `<div>${col.map(([g, its]) => `<h5>${up(g)}</h5>${its.map(it).join('')}`).join('')}</div>`).join('')}</div>${firma(m)}${pie(m)}</section>`;
  }
  if (t === 'imagen') return `<section class="hoja">${cab()}${banda('SOLICITUD DE ESTUDIOS DE IMAGEN')}
    ${d.estudios.map((x, i) => caja('Estudio solicitado ' + (i + 1), String(x.e).toUpperCase(), 'az') + caja('Indicaciones', x.i)).join('')}${caja('Cuadro clínico', d.cuadro, 'alto')}${firma(m)}${pie(m)}</section>`;
  if (t === 'interconsulta') return `<section class="hoja">${cab()}${banda('NOTA DE INTERCONSULTA')}${svFila(d.signos)}
    <div class="gr g3">${celda('Cama', up(d.cama))}${celda('Serv. consultante', up(d.consultante))}${celda('Serv. interconsultado', up(d.interconsultado))}</div>
    ${caja('Motivo de la interconsulta', d.motivo, 'med')}${caja('Resumen del caso clínico', d.resumen, d.criterios !== undefined ? 'med' : 'alto')}${d.criterios ? caja('Criterios diagnósticos', d.criterios) : ''}${d.plan_estudios ? caja('Plan de estudios', d.plan_estudios) : ''}${d.sugerencias ? caja('Sugerencias diagnósticas y de tratamiento', d.sugerencias, 'med') : ''}${caja('Medicamentos', String(d.medicamentos || '').toUpperCase(), 'med')}${caja('Medidas generales', d.medidas, 'med')}${d.pronostico ? caja('Pronóstico', d.pronostico) : ''}${firma(m)}${pie(m)}</section>`;
  if (t === 'historia') {
    const ant = (pre, lista) => lista.map((x, i) => `<div class="ar"><span>${esc(x)}</span><b>${up(d[pre + i])}</b></div>`).join('')
      + (d[pre + '_extra'] || []).map((o) => `<div class="ar"><span>${esc(o.n)}</span><b>${up(o.v)}</b></div>`).join('');
    const cabHc = () => encabezado(m) + filaPaciente(p, a, d);
    const frontal = d.hf ? hojaFrontal(p, d, m) : '';
    if (d.hc_tipo && d.hc_tipo !== 'general') return frontal + hojasHcTipo(d.hc_tipo, p, d, m, cabHc);
    return `${frontal}<section class="hoja pg">${cabHc()}${banda('HISTORIA CLÍNICA · FRENTE')}
      ${d.motivo !== undefined ? caja('Motivo de consulta', String(d.motivo || '').toUpperCase(), 'az') : ''}
      <div class="st">Padecimiento actual</div>${caja('Inicio, evolución y estado actual', String(d.padecimiento || '').toUpperCase(), 'med')}
      <div class="st">Ficha de identificación y hábitos</div>
      <div class="gr g4">${celda('Fecha de nacimiento', esc(d.nacimiento), 'c')}${celda('Estado civil', up(d.civil), 'c')}${celda('Escolaridad', up(d.escolaridad), 'c')}${celda('Ocupación', up(d.ocupacion), 'c')}</div>
      <div class="gr g6b">${celda('Procedencia', up(d.procedencia), 'c')}${celda('Teléfono', esc(d.telefono), 'c')}${celda('Tabaquismo', up(d.tabaquismo), 'c az')}${celda('Alcoholismo', up(d.alcoholismo), 'c az')}${celda('Act. física', up(d.actividad), 'c az')}${celda('Alergias', up(d.alergias), 'c az')}</div>
      <div class="st">Antecedentes</div><div class="ant2"><div><h5>HEREDOFAMILIARES</h5>${ant('h', HEREDO)}</div><div><h5>PERSONALES PATOLÓGICOS</h5>${ant('pp', PATOL)}</div></div>
      <div class="gr g3">${celda('Quirúrgicos', up(d.quirurgicos), 'c')}${celda('Traumáticos', up(d.traumaticos), 'c')}${celda('Transfusiones', up(d.transfusiones), 'c')}</div>
      <div class="st">Interrogatorio por aparatos y sistemas</div>${caja('Interrogatorio', d.interrogatorio, 'alto az')}${pie(m)}</section>
      <section class="hoja">${cabHc()}${banda('HISTORIA CLÍNICA · REVERSO')}<div class="st">Signos vitales</div>${svFila(d.signos)}
      <div class="st">Exploración física</div>${caja('Exploración', d.exploracion, 'alto az')}
      <div class="st">Estudios y plan</div>${caja('Estudios solicitados', d.estudios, 'med az')}${caja('Pendientes y plan', d.pendientes, 'alto')}
      <div class="st">Tratamiento</div>${renglones(d.tratamiento.map((x, i) => `${i + 1}.&nbsp; ${up(x)}`), 5)}${caja('Reservado a respuesta a tratamiento', d.reservado, 'med')}
      <div class="st">Diagnóstico</div>${caja('Diagnóstico', String(d.diagnostico || '').toUpperCase(), 'az')}${firma(m)}${pie(m)}</section>`;
  }
  return '';
}
function imprimirDoc(aid, did) {
  const a = ch.atenciones.find((x) => x.id === aid), doc = a?.documentos.find((x) => x.id === did);
  if (!doc) return;
  $('#print').innerHTML = `<div class="fmt">${hojaDoc(ch, a, doc)}</div>`;
  window.print();
}
$('#view').addEventListener('click', (e) => {
  const b = e.target.closest('[data-fmt]'); if (!b) return;
  const k = b.dataset.fmt;
  if (k === 'nuevo') { docForm = { aid: Number(b.dataset.aid), tipo: b.dataset.tipo }; render(); $('#pane').scrollIntoView({ behavior: 'smooth' }); }
  if (k === 'cancel') { docForm = null; render(); }
  if (k === 'perfil') { miCuenta(); setTimeout(() => dlgForm.querySelector('[data-cta=perfil]')?.click(), 0); }
  if (k === 'print') imprimirDoc(Number(b.dataset.aid), Number(b.dataset.did));
});


// ---------- expediente completo (vista e impresión) ----------
function expedienteHtml(p) {
  const e = edad(p.nacimiento), sexo = p.sexo === 'F' ? 'Femenino' : p.sexo === 'M' ? 'Masculino' : 'Otro';
  const fila = (l, v) => (v ? `<tr><th>${l}</th><td>${esc(v)}</td></tr>` : '');
  const h = p.historia || {};
  const notas = [...p.notas].filter((n) => n.estado === 'firmada').sort((a, b) => ((a.firmada || a.creada) < (b.firmada || b.creada) ? -1 : 1));
  const sec = (t, cuerpo) => `<section class="xs"><h3>${t}</h3>${cuerpo}</section>`;
  return `<header class="xh"><img src="/img/logo.png" alt=""><div><b>${esc(hospital)}</b><span>Expediente clínico completo · impreso ${esc(new Date().toLocaleString('es-MX'))}</span></div></header>
    ${sec('Ficha de identificación', `<table class="xt">${fila('Nombre', p.nombre + ' ' + p.apellidos)}${fila('Número de registro', p.expediente)}${fila('Fecha de nacimiento', p.nacimiento ? p.nacimiento.split('-').reverse().join('/') + ` (${e.v} ${e.u})` : '')}${fila('Sexo', sexo)}${fila('CURP', p.curp)}${fila('Grupo sanguíneo', p.sangre)}${fila('Teléfono', p.telefono)}${fila('Domicilio', p.direccion)}${fila('Contacto de emergencia', p.contacto_emergencia)}${fila('Área y cama', p.area + (p.cama ? ' · cama ' + p.cama : ''))}${fila('Médico tratante', p.tratante ? p.tratante + (p.especialidad ? ' · ' + p.especialidad : '') : '')}${fila('Aviso de privacidad', p.consentimiento_privacidad ? 'Aceptado' : 'Pendiente')}</table>`)}
    ${sec('Alergias', p.alergias.length ? `<ul>${p.alergias.map((a) => `<li><b>${esc(a.sustancia)}</b>${a.reaccion ? ' · ' + esc(a.reaccion) : ''} <span class="mut">(${esc(a.registro)}, ${fecha(a.fecha)})</span></li>`).join('')}</ul>` : '<p>Sin alergias registradas.</p>')}
    ${sec('Diagnósticos', p.diagnosticos.length ? `<table class="xt"><thead><tr><th>CIE-10</th><th>Descripción</th><th>Estado</th><th>Registro</th></tr></thead><tbody>${p.diagnosticos.map((d) => `<tr><td>${esc(d.cie10)}</td><td>${esc(d.descripcion)}</td><td>${d.activo ? 'Activo' : 'Resuelto'}</td><td>${esc(d.registro)} · ${fecha(d.fecha)}</td></tr>`).join('')}</tbody></table>` : '<p>Sin diagnósticos.</p>')}
    ${sec('Historia clínica', `<table class="xt">${fila('Padecimiento actual', h.padecimiento)}${fila('Heredofamiliares', h.heredofamiliares)}${fila('Personales patológicos', h.patologicos)}${fila('Personales no patológicos', h.no_patologicos)}${fila('Gineco-obstétricos', h.gineco)}</table>${!(h.padecimiento || h.heredofamiliares || h.patologicos || h.no_patologicos || h.gineco) ? '<p>Sin historia clínica capturada en la pestaña 2. Revisa también los formatos de historia clínica.</p>' : ''}`)}
    ${sec(`Notas médicas (${notas.length})`, notas.map((n) => `<article class="xn"><header><b>${esc(n.tipo)}</b> · ${fecha(n.firmada || n.creada)} · ${esc(n.autor)}${n.especialidad ? ' · ' + esc(n.especialidad) : ''}${n.cedula ? ' · Céd. ' + esc(n.cedula) : ''}</header>
      ${n.subjetivo ? `<p><i>Subjetivo:</i> ${esc(n.subjetivo)}</p>` : ''}${n.objetivo ? `<p><i>Exploración:</i> ${esc(n.objetivo)}</p>` : ''}${n.diagnostico ? `<p><i>Diagnóstico:</i> ${esc(n.diagnostico)}</p>` : ''}${n.plan ? `<p><i>Plan:</i> ${esc(n.plan)}</p>` : ''}${n.pronostico ? `<p><i>Pronóstico:</i> ${esc(n.pronostico)}</p>` : ''}
      ${(n.adendas || []).map((a) => `<p class="xa"><i>Adenda ${fecha(a.fecha)} · ${esc(a.autor)}:</i> ${esc(a.texto)}</p>`).join('')}<p class="sello">Firmada · sello ${esc((n.sello || '').slice(0, 16))}…</p></article>`).join('') || '<p>Sin notas firmadas.</p>')}
    ${(p.formatos || []).length ? sec(`Hojas del expediente firmadas (${p.formatos.length})`, `<table class="xt"><thead><tr><th>Hoja</th><th>Folio</th><th>Firmó</th><th>Fecha</th></tr></thead><tbody>${p.formatos.map((f) => `<tr><td>${esc(FX[f.tipo]?.titulo || f.tipo)}</td><td>${f.folio}</td><td>${esc(f.autor)}</td><td>${fecha(f.fecha)}</td></tr>`).join('')}</tbody></table>`) : ''}
    ${(p.opiniones || []).length ? sec(`Notas de seguimiento (${p.opiniones.length})`, p.opiniones.map((o, k) => `<article class="xn"><header><b>Nota de seguimiento ${k + 1}</b> · ${esc(o.autor)}${o.especialidad ? ' · ' + esc(o.especialidad) : ''} · firmada ${fecha(o.fecha)}</header><p>${esc(o.texto).replace(/\n/g, '<br>')}</p><small class="mut">Sello ${esc(o.sello.slice(0, 24))}</small></article>`).join('')) : ''}
    ${sec('Atenciones y formatos', p.atenciones.length ? `<table class="xt"><thead><tr><th>Folio</th><th>Tipo</th><th>Fecha</th><th>Médico</th><th>Diagnóstico</th><th>Formatos</th></tr></thead><tbody>${p.atenciones.map((a) => `<tr><td>${a.folio}</td><td>${esc(a.tipo)}</td><td>${fecha(a.fecha)}</td><td>${esc(a.medico)}</td><td>${esc(a.diagnostico || '')}</td><td>${a.documentos.map((d) => `<button class="link np" data-fmt="print" data-aid="${a.id}" data-did="${d.id}">${esc(FORMATOS[d.tipo])}</button><span class="po">${esc(FORMATOS[d.tipo])}</span>`).join('<br>') || '—'}</td></tr>`).join('')}</tbody></table>` : '<p>Sin atenciones con folio.</p>')}
    ${sec('Signos vitales', p.signos.length ? `<table class="xt"><thead><tr><th>Fecha</th><th>TA</th><th>FC</th><th>FR</th><th>Temp</th><th>SatO₂</th><th>Glucosa</th><th>Peso</th><th>Registró</th></tr></thead><tbody>${p.signos.map((x) => `<tr><td>${fecha(x.fecha)}</td><td>${esc(x.ta || '—')}</td><td>${x.fc ?? '—'}</td><td>${x.fr ?? '—'}</td><td>${x.temp ?? '—'}</td><td>${x.sat ?? '—'}</td><td>${x.glucosa ?? '—'}</td><td>${x.peso ?? '—'}</td><td>${esc(x.registro)}</td></tr>`).join('')}</tbody></table>` : '<p>Sin registros.</p>')}
    ${sec('Laboratorio e imagen', p.estudios.length ? `<table class="xt"><thead><tr><th>Fecha</th><th>Estudio</th><th>Resultado</th><th>Estado</th></tr></thead><tbody>${p.estudios.map((x) => `<tr><td>${fecha(x.fecha)}</td><td>${esc(x.tipo)}: ${esc(x.nombre)}</td><td>${esc(x.resultado || '—')}</td><td>${esc(x.estado)}</td></tr>`).join('')}</tbody></table>` : '<p>Sin estudios.</p>')}
    ${p.recetas.length ? sec('Recetas anteriores', p.recetas.map((r) => `<p><b>Receta #${r.id}</b> · ${fecha(r.fecha)} · ${esc(r.medico)}: ${r.items.map((i) => esc(i.medicamento) + ' (' + esc(i.dosis) + ')').join('; ')}</p>`).join('')) : ''}`;
}
function imprimirExpediente() {
  $('#print').innerHTML = `<div class="fmt">${hojaFrontal(ch, hojaFrontalActual(ch))}</div><div class="fmt expc">${expedienteHtml(ch)}</div>`;
  window.print();
}


// ---------- historia clínica, recetas y solicitudes (sin pestaña de formatos) ----------
function atencionSuelta(p) {
  // Atención "de trabajo" para llenar un formato: toma el contexto de la consulta más reciente del paciente.
  const ult = p.atenciones[0], s = p.signos[0] || {};
  return { id: 0, folio: Infinity, fecha: new Date().toISOString(), cama: p.cama, diagnostico: ult?.diagnostico || p.diagnosticos.filter((d) => d.activo).map((d) => d.descripcion).join(' + '),
    signos: { ta: s.ta || '', fc: s.fc ?? '', fr: s.fr ?? '', temp: s.temp ?? '', sat: s.sat ?? '', peso: s.peso ?? '', talla: s.talla ?? '' }, documentos: ult ? ult.documentos : [] };
}
const docsDe = (p, tipo) => p.atenciones.flatMap((a) => a.documentos.filter((d) => d.tipo === tipo).map((d) => ({ ...d, a }))).sort((x, y) => (x.fecha < y.fecha ? 1 : -1));
const botonesDoc = (d) => `<div class="row"><button data-prev="doc" data-aid="${d.a.id}" data-id="${d.id}">Vista previa</button><button data-imp="doc" data-aid="${d.a.id}" data-id="${d.id}">Imprimir</button></div>`;
const firmaCorta = (d) => `<span class="mut">${fecha(d.fecha)} · ${esc(d.datos.medico?.nombre || '')} · folio ${d.a.folio}</span>`;

function vistaHistoria(p) {
  const hcs = docsDe(p, 'historia');
  const form = edMed() ? formularioDoc(p, atencionSuelta(p), 'historia') : '';
  const lista = hcs.length ? `<div class="card"><h3>Historias clínicas firmadas</h3>${hcs.map((d) => `<div class="note"><header><b>Historia clínica${d.datos.hc_tipo && d.datos.hc_tipo !== 'general' ? ' ' + (d.datos.hc_tipo === 'pediatrica' ? 'pediátrica' : 'ginecológica') : ' general'}</b>${firmaCorta(d)}</header>
      <p><span class="k">Padecimiento actual</span>${esc(d.datos.padecimiento || '—')}</p>${firmaPantalla(d.datos.medico || {}, d.fecha)}${botonesDoc(d)}</div>`).join('')}</div>`
    : `<div class="card"><h3>Historia clínica</h3><p class="empty">Aún no hay una historia clínica firmada.</p></div>`;
  return (edMed() ? lista + form : lista);
}

function vistaRecetas(p) {
  const rx = docsDe(p, 'receta');
  const form = edMed() ? formularioDoc(p, atencionSuelta(p), 'receta') : '';
  const lista = `<div class="card"><h3>Recetas emitidas</h3>${rx.map((d) => `<div class="note"><header><b>Receta</b>${firmaCorta(d)}${d.datos.proxima ? `<span class="tag">Próxima cita ${esc(d.datos.proxima.split('-').reverse().join('/'))}</span>` : ''}</header>
      <ol>${(d.datos.meds || []).map((m) => `<li><b>${esc(m.m)}</b>: ${esc(m.d)}${m.du ? ' · ' + esc(m.du) : ''}</li>`).join('')}</ol>${botonesDoc(d)}</div>`).join('') || '<p class="empty">Sin recetas.</p>'}
    ${p.recetas.length ? `<h4 class="mut">Recetas anteriores</h4>${p.recetas.map((r) => `<p><b>#${r.id}</b> · ${fecha(r.fecha)} · ${esc(r.medico)}: ${r.items.map((i) => esc(i.medicamento)).join(', ')}</p>`).join('')}` : ''}</div>`;
  return form + lista;
}

function vistaIndicaciones(p) {
  const docs = docsDe(p, 'indicaciones');
  const form = edMed() ? formularioDoc(p, atencionSuelta(p), 'indicaciones') : '';
  const lista = `<div class="card"><h3>Indicaciones emitidas</h3>${docs.map((d) => `<div class="note"><header><b>Indicaciones médicas</b>${firmaCorta(d)}${d.datos.cama ? `<span class="tag">Cama ${esc(d.datos.cama)}</span>` : ''}</header>
      ${d.datos.dieta ? `<p><span class="k">Dieta</span>${esc(d.datos.dieta)}</p>` : ''}
      ${(d.datos.soluciones || []).length ? `<p><span class="k">Soluciones</span>${d.datos.soluciones.map(esc).join('<br>')}</p>` : ''}
      ${(d.datos.meds || []).length ? `<ol>${d.datos.meds.map((m) => `<li><b>${esc(m.m)}</b>: ${esc(m.d)}${m.du ? ' · ' + esc(m.du) : ''}</li>`).join('')}</ol>` : ''}
      ${(d.datos.otras || []).length ? `<p><span class="k">Otras indicaciones y cuidados</span>${d.datos.otras.map(esc).join('<br>')}</p>` : ''}${botonesDoc(d)}</div>`).join('') || '<p class="empty">Sin indicaciones.</p>'}</div>`;
  return form + lista;
}

// ---------- opiniones de varios médicos sobre el mismo caso ----------
function vistaOpiniones(p) {
  const ops = p.opiniones || [];
  const form = esMed() ? `<form class="card" data-form="opinion"><h3>Nueva nota de seguimiento</h3>
    <p class="mut">Cualquier médico del hospital puede agregar una nota de seguimiento a este paciente, aunque no sea el tratante. Se firma con tu contraseña y, una vez firmada, no se puede editar ni borrar. Cada nota queda después de la anterior.</p>
    <label>Nota de seguimiento<textarea name="texto" required minlength="3" placeholder="Valoración, impresión diagnóstica, sugerencias de estudio o de tratamiento…"></textarea></label>
    <div class="row"><button class="btn">Firmar nota de seguimiento</button></div></form>` : '';
  const lista = `<div class="card"><h3>Notas de seguimiento <span class="tag">${ops.length}</span></h3>
    ${ops.length ? `<div class="row"><button data-prev="opiniones">Vista previa de todas</button><button data-imp="opiniones">Imprimir todas</button><button data-act="verOpi">Verificar integridad</button></div>` : ''}
    ${ops.map((o, i) => `<article class="note opinion"><header><b>Nota de seguimiento ${i + 1}</b><span class="tag ok">✓ Firmada</span>${o.especialidad ? `<span class="tag">${esc(o.especialidad)}</span>` : ''}</header>
      <p>${esc(o.texto).replace(/\n/g, '<br>')}</p>${firmaPantalla(o.perfil || { nombre: o.autor }, o.fecha, o.sello)}
      <div class="row"><button data-prev="opinion" data-id="${o.id}">Vista previa</button><button data-imp="opinion" data-id="${o.id}">Imprimir</button></div></article>`).join('') || '<p class="empty">Todavía no hay notas de seguimiento.</p>'}</div>`;
  return form + lista;
}
const hojaOpinion = (p, o, i) => {
  const m = o.perfil || { nombre: o.autor };
  return `<section class="hoja">${encabezado(m)}${filaPaciente(p, { folio: p.expediente, etq: 'Registro', fecha: o.fecha }, { fecha: o.fecha })}${banda(`NOTA DE SEGUIMIENTO · ${i + 1}`)}
    ${caja('Nota de seguimiento', o.texto, 'alto xl')}${firma(m)}<p class="selloimp">Firmada electrónicamente el ${fecha(o.fecha)} · sello ${esc((o.sello || '').slice(0, 24))}</p>${pie(m)}</section>`;
};

let solForm = null; // 'laboratorio' | 'imagen'
function vistaSolicitudes(p) {
  const docs = [...docsDe(p, 'laboratorio'), ...docsDe(p, 'imagen')].sort((x, y) => (x.fecha < y.fecha ? 1 : -1));
  const solDe = (d) => p.solicitudes.find((s) => s.documento_id === d.id);
  const enviar = `<h4>Enviar a otro médico (opcional)</h4><div class="fgrid"><label>Médico que recibe<select name="para_id">${opts([['', 'No enviar, solo imprimir'], ...medicos.filter((m) => m.id !== me.id).map((m) => [m.id, `${m.nombre}${m.especialidad ? ' · ' + m.especialidad : ''}`])])}</select></label></div>
    <label>Mensaje para el médico<textarea name="mensaje" placeholder="Ej. Favor de interpretar y responder con el resultado"></textarea></label>`;
  const form = edMed() ? `<div class="card"><h3>Solicitar estudios</h3><div class="row"><button class="${solForm === 'laboratorio' ? 'btn' : ''}" data-sol="laboratorio">Solicitud de laboratorio</button><button class="${solForm === 'imagen' ? 'btn' : ''}" data-sol="imagen">Solicitud de estudios de imagen</button></div></div>
    ${solForm ? formularioDoc(p, atencionSuelta(p), solForm, enviar) : ''}` : '';
  const lista = `<div class="card"><h3>Solicitudes de estudios</h3>${docs.map((d) => {
    const s = solDe(d);
    const det = d.tipo === 'laboratorio' ? (d.datos.lab || []).map((x) => x.replace(' (cardiaca)', '')).join(', ') : (d.datos.estudios || []).filter((x) => x.e).map((x) => x.e).join(', ');
    return `<div class="note"><header><b>${esc(FORMATOS[d.tipo])}</b>${firmaCorta(d)}${s ? `<span class="tag ${s.estado === 'Respondida' ? 'ok' : ''}">${s.estado === 'Respondida' ? 'Respondida por ' + esc(s.para_nombre) : 'Enviada a ' + esc(s.para_nombre) + ' · pendiente'}</span>` : ''}</header>
      <p>${esc(det || '—')}</p>${s?.mensaje ? `<p><span class="k">Mensaje</span>${esc(s.mensaje)}</p>` : ''}
      ${s?.estado === 'Respondida' ? `<div class="respuesta"><span class="k">Respuesta · ${fecha(s.respuesta_fecha)}</span><p>${esc(s.respuesta)}</p>${firmaPantalla({ nombre: s.para_nombre, profesion: s.para_profesion, universidad: s.para_universidad, cedula: s.para_cedula }, s.respuesta_fecha, s.respuesta_sello)}</div>` : ''}
      ${botonesDoc(d)}${s && s.estado === 'Pendiente' && s.para_id === me.id ? `<div class="row"><button class="btn" data-responder="${s.id}">Responder solicitud</button></div>` : ''}</div>`;
  }).join('') || '<p class="empty">Sin solicitudes.</p>'}</div>`;
  return form + lista;
}

// ---------- firma visible ----------
function firmaPantalla(m, cuando, sello) {
  const falta = (v, t) => (v ? esc(v) : `<i class="falta">todavía no registrada</i>`);
  return `<div class="firmabox"><span class="k">Firma electrónica${cuando ? ' · ' + fecha(cuando) : ''}</span><b class="fnombre">${esc(m.nombre || '')}</b>
    <div class="fdatos"><span>${esc(m.profesion || 'Médico')}${m.cedula_esp && m.especialidad ? ' · Especialidad en ' + esc(m.especialidad) : ''}</span>
    <span>Cédula profesional: ${falta(m.cedula, 'Cédula')}${m.cedula_esp ? ' · Céd. Esp. ' + esc(m.cedula_esp) : ''}</span><span>Universidad: ${falta(m.universidad, 'Universidad')}</span></div>
    ${sello ? `<span class="sello">Sello ${esc(String(sello).slice(0, 16))}…</span>` : ''}</div>`;
}

// ---------- vista previa e impresión ----------
function imprimirHtml(html) { $('#print').innerHTML = `<div class="fmt">${html}</div>`; window.print(); }
function vistaPrevia(html, { dos = false } = {}) {
  const armar = (doble) => (doble ? `${html}<div class="corte">✂ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─</div>${html}` : html);
  dlg.classList.add('ancho');
  openDlg(`<h3>Vista previa</h3>${dos ? '<label class="chk"><input type="checkbox" name="dos" data-dos> Dos recetas en una hoja (original y copia)</label>' : ''}
    <div class="hojaprev"><div class="fmt" id="prevFmt">${armar(false)}</div></div>`,
  async (f) => { imprimirHtml(armar(f.has('dos'))); return false; }, { ok: 'Imprimir', cancel: 'Cerrar' });
  dlg.addEventListener('close', () => dlg.classList.remove('ancho'), { once: true });
  // La receta es media hoja: en pantalla se amplía para llenar el ancho de la vista previa.
  const ajustar = () => {
    const fmt = $('#prevFmt'); if (!dos || !fmt) return;
    fmt.style.zoom = 1; const caja = fmt.parentElement.clientWidth - 36;
    fmt.style.zoom = Math.max(0.3, Math.min(1.6, caja / fmt.offsetWidth)).toFixed(3);
  };
  if (dos) { dlg.classList.add('grande'); dlg.addEventListener('close', () => dlg.classList.remove('grande'), { once: true }); requestAnimationFrame(ajustar); addEventListener('resize', ajustar); dlg.addEventListener('close', () => removeEventListener('resize', ajustar), { once: true }); }
  dlgForm.querySelector('[data-dos]')?.addEventListener('change', (e) => { $('#prevFmt').innerHTML = armar(e.target.checked); ajustar(); });
}
function hojaNota(p, n) {
  const m = { nombre: n.autor, profesion: n.profesion, universidad: n.universidad, cedula: n.cedula, cedula_esp: n.cedula_esp, reg_ssa: n.reg_ssa, telefono: n.telefono, domicilio: n.domicilio, correo: n.correo, especialidad: n.esp_autor };
  const cuando = n.firmada || n.creada, s = p.signos.find((x) => x.fecha <= cuando) || p.signos[p.signos.length - 1] || {};
  const a = { folio: '—', fecha: cuando }, d = { diagnostico: n.diagnostico, fecha: cuando };
  const sv = { ta: s.ta, fc: s.fc, fr: s.fr, temp: s.temp, sat: s.sat, peso: s.peso, talla: s.talla };
  const add = (n.adendas || []).map((x) => `<b>Adenda ${fecha(x.fecha)} · ${esc(x.autor)}:</b> ${esc(x.texto)}`).join('<br>');
  const sec = seccionesNota(n);
  if (sec) {
    let c = {}; try { c = JSON.parse(n.campos); } catch {}
    // Datos cortos (fechas, motivo, pronóstico…) en renglones de celdas; los textos largos en recuadros.
    const cortos = sec.filter(([, , t]) => t === 'campo' || t === 'fecha'), largos = sec.filter(([, , t]) => t === 'area' || t === 'meds');
    let cuerpoNom = '';
    for (let i = 0; i < cortos.length; i += 3) cuerpoNom += `<div class="gr g3n">${cortos.slice(i, i + 3).map(([, l, , v]) => celda(esc(l), up(v))).join('')}</div>`;
    cuerpoNom += largos.map(([k, l, , v]) => caja(l, v, k === 'diagnostico' ? 'az' : '')).join('');
    // Nota de egreso impresa: espacio para que el paciente (o su familiar responsable) firme en pluma.
    const firmaPac = n.tipo === 'Nota de egreso' ? `<p class="fxtxt egrfirma">Recibí la nota de egreso, el plan de manejo, las recomendaciones para la vigilancia ambulatoria y la explicación de los signos de alarma.</p>
      <div class="fxfirmas"><div class="fl"><b>${up(p.nombre + ' ' + p.apellidos)}</b><span>Nombre y firma del paciente</span></div><div class="fl"><b>&nbsp;</b><span>Nombre, firma y parentesco del familiar responsable</span></div></div>` : '';
    return `<section class="hoja">${encabezado(m)}${filaPaciente(p, { folio: p.expediente, etq: 'Registro', fecha: cuando }, d)}${banda(up(n.tipo))}${c.signos ? svFila(c.signos) : ''}${cuerpoNom}${add ? `<div class="cj"><label>Adendas</label><div class="v">${add}</div></div>` : ''}${firmaPac}${firma(m)}<p class="selloimp">${esc(NOM004.NOTAS[n.tipo].ref)} · firmada electrónicamente el ${fecha(n.firmada)} · sello ${esc((n.sello || '').slice(0, 24))}</p>${pie(m)}</section>`;
  }
  const cuerpo = n.tipo === 'Nota de evolución'
    ? `<div class="gr gpl">${celda('Cama', up(p.cama))}${celda('Pendientes y plan', up(n.plan))}</div><div class="st">Evolución</div>${caja('', [n.subjetivo, n.objetivo && 'Exploración: ' + n.objetivo, n.pronostico && 'Pronóstico: ' + n.pronostico].filter(Boolean).join('\n\n'), 'alto xl2')}`
    : `${caja('Subjetivo / padecimiento', n.subjetivo, 'med')}${caja('Exploración física', n.objetivo, 'med')}${caja('Plan y tratamiento', n.plan, 'med')}${caja('Pronóstico', n.pronostico)}`;
  return `<section class="hoja">${encabezado(m)}${filaPaciente(p, a, d)}${diag(d)}${banda(up(n.tipo))}${svFila(sv)}${cuerpo}${add ? `<div class="cj"><label>Adendas</label><div class="v">${add}</div></div>` : ''}${firma(m)}<p class="selloimp">Firmada electrónicamente · sello ${esc((n.sello || '').slice(0, 24))}</p>${pie(m)}</section>`;
}
function hojaRespuesta(p, s, a) {
  const m = JSON.parse(s.respuesta_firma || '{}');
  return `<section class="hoja">${encabezado(m)}${filaPaciente(p, a, { fecha: s.respuesta_fecha })}${banda('RESPUESTA A SOLICITUD')}
    ${caja('Solicitado por', s.de_nombre + (s.mensaje ? ' · ' + s.mensaje : ''))}${caja('Respuesta', s.respuesta, 'alto xl')}${firma(m)}<p class="selloimp">Firmada electrónicamente · sello ${esc((s.respuesta_sello || '').slice(0, 24))}</p>${pie(m)}</section>`;
}
function hojaDe(tipo, id, aid) {
  if (tipo === 'nota') { const n = ch.notas.find((x) => x.id === id); return n ? { html: hojaNota(ch, n) } : null; }
  if (tipo === 'fx') { const f = (ch.formatos || []).find((x) => x.id === id); return f ? { html: hojaFx(ch, f) } : null; }
  if (tipo === 'frontal') return { html: hojaFrontal(ch, hojaFrontalActual(ch)).replace('hoja pg hfr', 'hoja hfr') };
  if (tipo === 'opinion') { const i = ch.opiniones.findIndex((x) => x.id === id); return i < 0 ? null : { html: hojaOpinion(ch, ch.opiniones[i], i) }; }
  if (tipo === 'opiniones') return { html: ch.opiniones.map((o, i, l) => hojaOpinion(ch, o, i).replace('<section class="hoja', i < l.length - 1 ? '<section class="hoja pg' : '<section class="hoja')).join('') };
  const a = ch.atenciones.find((x) => x.id === aid), d = a?.documentos.find((x) => x.id === id); if (!d) return null;
  const s = ch.solicitudes.find((x) => x.documento_id === d.id);
  let html = hojaDoc(ch, a, d);
  if (s?.estado === 'Respondida') html = html.replace('<section class="hoja', '<section class="hoja pg') + hojaRespuesta(ch, s, a);
  return { html, dos: d.tipo === 'receta' };
}
$('#view').addEventListener('click', async (e) => {
  const prev = e.target.closest('[data-prev]'), imp = e.target.closest('[data-imp]'), sol = e.target.closest('[data-sol]'), resp = e.target.closest('[data-responder]');
  if (prev || imp) {
    const b = prev || imp, h = hojaDe(b.dataset.prev || b.dataset.imp, Number(b.dataset.id), Number(b.dataset.aid));
    if (!h) return;
    if (imp) return imprimirHtml(h.html);
    return vistaPrevia(h.html, { dos: h.dos });
  }
  if (sol) { solForm = solForm === sol.dataset.sol ? null : sol.dataset.sol; if (!medicos.length) medicos = await api('/api/medicos').catch(() => []); render(); return; }
  if (resp) return responderSolicitud(Number(resp.dataset.responder));
});
async function responderSolicitud(id) {
  let s;
  try { s = (await api('/api/solicitudes')).find((x) => x.id === id); } catch (x) { return toast(x.message, true); }
  if (!s) return toast('Solicitud no encontrada', true);
  const det = s.tipo === 'laboratorio' ? (s.datos.lab || []).join(', ') + (s.datos.otros_cual ? ', ' + s.datos.otros_cual : '') : (s.datos.estudios || []).filter((x) => x.e).map((x) => x.e + (x.i ? ' (' + x.i + ')' : '')).join(', ');
  const pw = await pedirPassword('Responder solicitud', `<p><b>${esc(FORMATOS[s.tipo])}</b> de ${esc(s.de_nombre)} para ${esc(s.nombre)} ${esc(s.apellidos)}</p><p class="mut">${esc(det)}</p>${s.mensaje ? `<p><span class="k">Mensaje</span> ${esc(s.mensaje)}</p>` : ''}
    <label>Respuesta (resultado, interpretación o indicaciones)<textarea name="texto" required></textarea></label>`);
  if (!pw) return;
  try { await api(`/api/solicitudes/${id}/responder`, { method: 'POST', body: { texto: pw.datos.get('texto'), password: pw.password } }); toast('Respuesta firmada y enviada'); }
  catch (x) { return toast(x.message, true); }
  if (cur) recargar(); else vistaInicio();
}

// ---------- mi cuenta ----------
function cambiarPassword(forzado) {
  openDlg(`<h3>${forzado ? 'Crea tu contraseña' : 'Cambiar contraseña'}</h3>${forzado ? '<p>Por seguridad, cambia la contraseña temporal antes de continuar.</p>' : ''}
    <label>Contraseña actual<input type="password" name="actual" autocomplete="current-password" required></label>
    <label>Contraseña nueva (mínimo ${minPass} caracteres)<input type="password" name="nueva" autocomplete="new-password" minlength="${minPass}" required></label>
    <label>Repite la contraseña nueva<input type="password" name="nueva2" autocomplete="new-password" minlength="${minPass}" required></label>`,
  async (f) => {
    if (f.get('nueva') !== f.get('nueva2')) throw new Error('Las contraseñas nuevas no coinciden');
    await api('/api/me/password', { method: 'POST', body: { actual: f.get('actual'), nueva: f.get('nueva') } });
    toast('Contraseña actualizada'); await cargarMe(); if (forzado) setTimeout(() => entrar(''), 0);
  }, { forced: forzado, ok: 'Guardar contraseña' });
}
function miCuenta() {
  openDlg(`<h3>Mi cuenta</h3><dl><dt>Usuario</dt><dd>${esc(me.usuario)}</dd><dt>Nombre</dt><dd>${esc(me.nombre)}</dd><dt>Perfil</dt><dd>${ROLES[me.rol]}</dd>${me.cedula ? `<dt>Cédula</dt><dd>${esc(me.cedula)}</dd>` : ''}
    <dt>Verificación en dos pasos</dt><dd>${me.totp_activo ? 'Activa' : 'Inactiva'}</dd></dl>
    ${me.rol === 'medico' ? '<div class="row"><button type="button" class="btn" data-cta="perfil">Mis datos para formatos</button></div>' : ''}
    <div class="row"><button type="button" data-cta="usuario">Cambiar nombre de usuario</button><button type="button" data-cta="nombre">Cambiar mi nombre</button><button type="button" data-cta="pass">Cambiar contraseña</button><button type="button" data-cta="${me.totp_activo ? 'totpOff' : 'totpOn'}">${me.totp_activo ? 'Desactivar' : 'Activar'} verificación en dos pasos</button></div>`, null, { cancel: 'Cerrar' });
}
dlgForm.addEventListener('click', async (e) => {
  const c = e.target.closest('[data-cta]')?.dataset.cta; if (!c) return;
  try {
    if (c === 'pass') return cambiarPassword(false);
    if (c === 'usuario') return openDlg(`<h3>Cambiar nombre de usuario</h3><p class="mut">Es con lo que entras al sistema. Tu contraseña no cambia. Ahora entras como <b>${esc(me.usuario)}</b>.</p>
      <label>Nuevo nombre de usuario<input name="usuario" required minlength="2" maxlength="30" pattern="[A-Za-z0-9ñÑ._\-]+" title="Letras, números, punto, guion o guion bajo, sin espacios" autocomplete="username" autocapitalize="none" spellcheck="false" value="${esc(me.usuario)}"></label>
      <label>Tu contraseña actual<input type="password" name="password" required autocomplete="current-password"></label>`, async (f) => { const r = await api('/api/me/usuario', { method: 'PUT', body: { usuario: f.get('usuario'), password: f.get('password') } }); await cargarMe(); toast(`Ahora entras como ${r.usuario}`); }, { ok: 'Guardar' });
    if (c === 'nombre') return openDlg(`<h3>Cambiar mi nombre</h3><p class="mut">Así aparece en tus notas, formatos y firma. Escríbelo como quieres que se imprima, por ejemplo: Dr. Francisco Méndez Pérez.</p>
      <label>Nombre completo<input name="nombre" required minlength="3" value="${esc(me.nombre)}"></label>`, async (f) => { await api('/api/me/nombre', { method: 'PUT', body: { nombre: f.get('nombre') } }); await cargarMe(); toast('Nombre actualizado'); });
    if (c === 'perfil') return openDlg(`<h3>Mis datos para formatos</h3><p class="mut">Aparecen en el encabezado, la firma y el pie de todos tus formatos impresos.</p>
      <label>Nombre como aparece en los formatos<input value="${esc(me.nombre)}" disabled></label>
      <div class="fgrid"><label>Profesión<input name="profesion" value="${esc(me.profesion || '')}" placeholder="Médico Cirujano"></label><label>Cédula profesional<input name="cedula" value="${esc(me.cedula || '')}"></label><label>Cédula de especialidad<input name="cedula_esp" value="${esc(me.cedula_esp || '')}"></label><label>REG. S.S.A.<input name="reg_ssa" value="${esc(me.reg_ssa || '')}"></label></div>
      <label>Universidad<input name="universidad" value="${esc(me.universidad || '')}"></label>
      <div class="fgrid"><label>Teléfono<input name="telefono" value="${esc(me.telefono || '')}"></label><label>Correo (opcional)<input name="correo" type="email" value="${esc(me.correo || '')}"></label></div>
      <label>Domicilio del consultorio<input name="domicilio" value="${esc(me.domicilio || '')}" placeholder="Calle, número, C.P., municipio"></label>
      <p class="mut">El nombre se cambia en Mi cuenta → Cambiar mi nombre.</p>`,
      async (f) => { await api('/api/me/perfil', { method: 'PUT', body: Object.fromEntries(f) }); await cargarMe(); toast('Datos guardados'); if (ch && cur) setTimeout(render, 0); });
    if (c === 'totpOn') {
      const r = await api('/api/me/totp/preparar', { method: 'POST' });
      openDlg(`<h3>Verificación en dos pasos</h3><p>Escanea el código con Google Authenticator, Microsoft Authenticator o similar. Luego escribe el código de 6 dígitos.</p>
        <img class="qr" src="${esc(r.qr)}" alt="Código QR"><p class="sello">Clave manual: ${esc(r.secreto)}</p><label>Código<input name="codigo" inputmode="numeric" maxlength="6" required></label>`,
      async (f) => { await api('/api/me/totp/activar', { method: 'POST', body: { codigo: f.get('codigo') } }); await cargarMe(); toast('Verificación en dos pasos activada'); }, { ok: 'Activar' });
    }
    if (c === 'totpOff') {
      const pw = await pedirPassword('Desactivar verificación en dos pasos'); if (!pw) return;
      await api('/api/me/totp/desactivar', { method: 'POST', body: { password: pw.password } }); await cargarMe(); toast('Verificación en dos pasos desactivada');
    }
  } catch (x) { if (x.message !== 'sesion') toast(x.message, true); }
});

// ---------- administración ----------
async function vistaAdmin() {
  $('#view').innerHTML = '<div class="admin"><p class="empty">Cargando…</p></div>';
  try {
    const [us, bit] = await Promise.all([api('/api/usuarios'), api('/api/bitacora')]);
    $('#view').innerHTML = `<div class="admin">
      <div class="card"><h3>Usuarios <button class="btn" data-adm="nuevo">+ Nuevo usuario</button></h3><div class="scroll"><table class="stack"><thead><tr><th>Usuario</th><th>Nombre</th><th>Perfil</th><th>Especialidad</th><th>Estado</th><th>2 pasos</th><th></th></tr></thead>
      <tbody>${us.map((u) => `<tr><td class="n">${esc(u.usuario)}</td><td>${esc(u.nombre)}</td><td>${ROLES[u.rol]}</td><td>${esc(u.especialidad || '—')}</td>
        <td><span class="tag ${u.activo && !u.bloqueado ? 'ok' : 'u'}">${u.activo ? (u.bloqueado ? 'Bloqueado' : 'Activo') : 'Inactivo'}</span>${u.cambiar_password ? '<br><span class="tag">Contraseña temporal</span>' : ''}</td>
        <td>${u.totp_activo ? 'Sí' : 'No'}</td><td><button class="link" data-adm="edit" data-id="${u.id}">Editar</button></td></tr>`).join('')}</tbody></table></div></div>
      <div class="card"><h3>Bitácora general <span class="${bit.verificacion.integra ? 'ok-chain' : 'bad-chain'}">${bit.verificacion.integra ? `✓ Cadena íntegra (${bit.verificacion.registros} registros)` : `⚠ Cadena alterada en el registro ${bit.verificacion.fallo_en}`}</span></h3>
      <div class="scroll"><table class="stack"><thead><tr><th>Fecha</th><th>Usuario</th><th>IP</th><th>Registro</th><th>Acción</th><th>Detalle</th></tr></thead>
      <tbody>${bit.registros.map((x) => `<tr><td class="n">${fecha(x.fecha)}</td><td>${esc(x.usuario || '')}</td><td class="n mut">${esc(x.ip || '')}</td><td class="n">${esc(x.expediente || '')}</td><td>${esc(x.accion)}</td><td class="mut">${esc(x.detalle || '')}</td></tr>`).join('')}</tbody></table></div></div></div>`;
    $('#view').onclick = (e) => {
      const b = e.target.closest('[data-adm]'); if (!b) return;
      const u = us.find((x) => x.id === Number(b.dataset.id));
      formUsuario(b.dataset.adm === 'edit' ? u : null);
    };
  } catch (x) { if (x.message !== 'sesion') $('#view').innerHTML = `<div class="admin"><p class="lerr">${esc(x.message)}</p></div>`; }
}
function formUsuario(u) {
  openDlg(`<h3>${u ? 'Editar usuario' : 'Nuevo usuario'}</h3>
    ${u ? `<p class="mut">Usuario: <b>${esc(u.usuario)}</b></p>` : '<label>Usuario (para iniciar sesión)<input name="usuario" required pattern="[a-zñ0-9._\\-]{3,40}" autocapitalize="none"></label>'}
    <label>Nombre completo<input name="nombre" required value="${esc(u?.nombre || '')}"></label>
    <div class="fgrid"><label>Perfil<select name="rol">${opts(Object.entries(ROLES), u?.rol || 'medico')}</select></label>
    <label>Especialidad<select name="especialidad">${opts(['', ...ESPECIALIDADES, 'Enfermería', 'Recepción'], u?.especialidad)}</select></label>
    <label>Cédula profesional<input name="cedula" value="${esc(u?.cedula || '')}"></label></div>
    <label>${u ? 'Nueva contraseña temporal (opcional)' : 'Contraseña temporal'}<input name="password" type="text" minlength="${minPass}" ${u ? '' : 'required'} autocomplete="off"></label>
    <p class="mut">La persona deberá cambiarla al entrar.${u ? ' Restablecerla también cierra sus sesiones y desactiva su verificación en dos pasos.' : ''}</p>
    ${u ? `<label class="chk"><input type="checkbox" name="activo" ${u.activo ? 'checked' : ''}> Cuenta activa</label>${u.bloqueado ? '<label class="chk"><input type="checkbox" name="desbloquear"> Desbloquear cuenta</label>' : ''}` : ''}`,
  async (f) => {
    const o = Object.fromEntries(f);
    if (u) { o.activo = f.has('activo'); o.desbloquear = f.has('desbloquear'); if (!o.password) delete o.password; await api(`/api/usuarios/${u.id}`, { method: 'PUT', body: o }); }
    else await api('/api/usuarios', { method: 'POST', body: o });
    toast('Usuario guardado'); vistaAdmin();
  });
}

// ---------- arranque ----------
(async () => {
  try { const c = await fetch('/api/config').then((r) => r.json()); minPass = c.min_password || minPass; ponerHospital(c.hospital); } catch {}
  try { await cargarMe(); entrar(''); } catch { me = null; showPortada(); }
})();
})();
