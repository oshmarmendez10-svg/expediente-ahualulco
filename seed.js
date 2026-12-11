// Prepara la base de datos.
//   npm run seed            → crea solo la cuenta de administrador con contraseña temporal.
//   npm run seed -- --demo  → además crea médicos, personal y pacientes FICTICIOS para demostración.
require('dotenv').config({ quiet: true });
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { db, registrar, sha } = require('./db');

const demo = process.argv.includes('--demo');
const ya = db.prepare('SELECT COUNT(*) n FROM usuarios').get().n;
if (ya) { console.log('La base de datos ya tiene usuarios. No se hizo nada.'); process.exit(0); }

const insU = db.prepare('INSERT INTO usuarios (usuario, nombre, rol, especialidad, cedula, hash, cambiar_password) VALUES (?,?,?,?,?,?,?)');
const tmp = crypto.randomBytes(9).toString('base64url');
insU.run('admin', 'Administrador del sistema', 'admin', null, null, bcrypt.hashSync(tmp, 12), 1);
registrar({ usuario: 'sistema', accion: 'Instalación', detalle: 'Se creó la cuenta admin' });
console.log('\nCuenta de administrador creada');
console.log('  usuario:    admin');
console.log('  contraseña: ' + tmp + '   (temporal: el sistema pedirá cambiarla)\n');

if (!demo) process.exit(0);

const DEMO_PASS = 'Demo-Ahualulco-2026';
const h = bcrypt.hashSync(DEMO_PASS, 12);
const U = {};
for (const [u, n, r, e, c] of [
  ['lperez', 'Dra. Laura Pérez', 'medico', 'Medicina Interna', '0000001'],
  ['asolis', 'Dr. Andrés Solís', 'medico', 'Ginecología', '0000002'],
  ['eortiz', 'Dra. Elena Ortiz', 'medico', 'Pediatría', '0000003'],
  ['hmedina', 'Dr. Hugo Medina', 'medico', 'Cirugía General', '0000004'],
  ['ireyes', 'Dr. Iván Reyes', 'medico', 'Traumatología y Ortopedia', '0000005'],
  ['mluna', 'Dr. Mario Luna', 'medico', 'Gastroenterología', '0000006'],
  ['ovega', 'Dr. Omar Vega', 'medico', 'Urgencias', '0000007'],
  ['cruiz', 'Enf. Carmen Ruiz', 'enfermeria', 'Enfermería', '0000008'],
  ['mdiaz', 'Mónica Díaz', 'recepcion', 'Recepción', null],
]) U[u] = Number(insU.run(u, n, r, e, c, h, 0).lastInsertRowid);

const hace = (dias, hh) => { const d = new Date(); d.setDate(d.getDate() - dias); const [H, M] = hh.split(':'); d.setHours(+H, +M, 0, 0); return d.toISOString(); };
const nac = (años) => { const d = new Date(); d.setFullYear(d.getFullYear() - años); d.setMonth(2, 14); return d.toISOString().slice(0, 10); };

const insP = db.prepare(`INSERT INTO pacientes (expediente, curp, nombre, apellidos, nacimiento, sexo, sangre, area, cama, especialidad, tratante_id, consentimiento_privacidad,
  telefono, contacto_emergencia, hc_heredofamiliares, hc_patologicos, hc_no_patologicos, hc_gineco, hc_padecimiento) VALUES (?,?,?,?,?,?,?,?,?,?,?,1,?,?,?,?,?,?,?)`);
const insA = db.prepare('INSERT INTO alergias (paciente_id, sustancia, reaccion, registro_id) VALUES (?,?,?,?)');
const insD = db.prepare('INSERT INTO diagnosticos (paciente_id, cie10, descripcion, registro_id) VALUES (?,?,?,?)');
const insS = db.prepare('INSERT INTO signos (paciente_id, registro_id, fecha, ta, fc, fr, temp, sat) VALUES (?,?,?,?,?,?,?,?)');
const insE = db.prepare('INSERT INTO estudios (paciente_id, registro_id, tipo, nombre, resultado, estado, fecha) VALUES (?,?,?,?,?,?,?)');
const insN = db.prepare(`INSERT INTO notas (paciente_id, tipo, autor_id, especialidad, subjetivo, objetivo, diagnostico, plan, pronostico, estado, creada, firmada, sello)
  VALUES (@p,@tipo,@a,@esp,@s,@o,@dx,@pl,@pr,@estado,@f,@firmada,@sello)`);
const insR = db.prepare('INSERT INTO recetas (paciente_id, medico_id, diagnostico, indicaciones, fecha, sello) VALUES (?,?,?,?,?,?)');
const insRI = db.prepare('INSERT INTO receta_items (receta_id, medicamento, dosis, duracion) VALUES (?,?,?,?)');
const esp = Object.fromEntries(db.prepare('SELECT id, especialidad FROM usuarios').all().map((x) => [x.id, x.especialidad]));

function nota(p, tipo, a, f, s, o, dx, pl, firmar = true) {
  const r = insN.run({ p, tipo, a, esp: esp[a], s, o, dx, pl, pr: 'Reservado a evolución', estado: 'borrador', f, firmada: null, sello: null });
  if (firmar) {
    const id = Number(r.lastInsertRowid);
    const sello = sha([id, p, a, tipo, s, o, dx, pl, 'Reservado a evolución', f].join('|'));
    db.prepare("UPDATE notas SET estado='firmada', firmada=?, sello=? WHERE id=?").run(f, sello, id);
  }
}

const pacientes = [
  { n: 'María Guadalupe', a: 'Torres Rodríguez', e: 34, s: 'F', sg: 'O+', area: 'Hospitalización', cama: '204', esp: 'Ginecología', t: U.asolis,
    hc: ['Madre con hipertensión arterial.', 'Cesárea previa en 2021. Niega crónicos.', 'No fuma, no consume alcohol.', 'G2 P0 C1 A0. Embarazo de 38 semanas.', 'Ingresa para cesárea programada.'],
    alg: [['Penicilina', 'Urticaria generalizada']], dx: [['O34.2', 'Atención materna por cicatriz uterina de cesárea previa']],
    sv: [[1, '22:00', '122/80', 84, 18, 36.7, 98], [0, '06:00', '120/78', 82, 18, 36.7, 98]],
    est: [['Laboratorio', 'Biometría hemática', 'Hb 11.8 g/dL, leucocitos 9,200', 'Normal'], ['Imagen', 'Ultrasonido obstétrico', 'Producto único vivo, cefálico, peso estimado 3,250 g', 'Revisado']],
    notas: [['Nota de ingreso', U.asolis, hace(1, '19:40'), 'Ingresa para cesárea programada. Asintomática.', 'TA 122/80, FC 84. Fondo uterino 33 cm, FCF 142 lpm.', 'O34.2 Cesárea previa', 'Ayuno 8 h, laboratorios preoperatorios, cesárea mañana 08:00. Evitar penicilinas.']] },
  { n: 'José Luis', a: 'Hernández Martínez', e: 67, s: 'M', sg: 'A+', area: 'Hospitalización', cama: '108', esp: 'Medicina Interna', t: U.lperez,
    hc: ['Padre con diabetes tipo 2.', 'Diabetes tipo 2 de 15 años. Hipertensión arterial.', 'Exfumador, 20 años.', null, 'Fiebre y disuria de 3 días.'],
    alg: [], dx: [['E11.65', 'Diabetes tipo 2 con hiperglucemia'], ['N39.0', 'Infección de vías urinarias']],
    sv: [[1, '22:00', '148/90', 96, 20, 38.4, 95], [0, '06:00', '138/84', 88, 18, 37.6, 96], [0, '14:00', '132/82', 84, 18, 37.1, 97]],
    est: [['Laboratorio', 'Glucosa sérica', '312 mg/dL', 'Alterado'], ['Laboratorio', 'Examen general de orina', 'Leucocitos abundantes, nitritos positivos', 'Alterado'], ['Laboratorio', 'Urocultivo', null, 'Pendiente']],
    notas: [['Nota de urgencias', U.ovega, hace(1, '20:15'), 'Fiebre y ardor al orinar de 3 días.', 'T 38.4, glucometría 312.', 'E11.65, N39.0', 'Ingreso a Medicina Interna.'],
            ['Nota de evolución', U.lperez, hace(0, '08:30'), 'Refiere menos ardor. Sin fiebre desde la madrugada.', 'T 37.6, glucosa capilar 210.', 'E11.65, N39.0', 'Continuar antibiótico. Ajustar insulina. Interconsulta a Urología.']],
    rx: [U.lperez, 'N39.0 Infección de vías urinarias', [['Ceftriaxona 1 g', 'IV cada 24 horas', '7 días'], ['Insulina NPH', '12 UI SC en la mañana y 6 UI en la noche', 'Continuo']]] },
  { n: 'Sofía', a: 'Ramírez Castro', e: 6, s: 'F', sg: 'B+', area: 'Urgencias', cama: 'U-3', esp: 'Pediatría', t: U.eortiz,
    hc: ['Sin relevancia.', 'Esquema de vacunación completo.', 'Escolar. Hermano con cuadro gripal.', null, 'Tos y fiebre de 4 días.'],
    alg: [], dx: [['J18.9', 'Neumonía adquirida en la comunidad']],
    sv: [[0, '11:10', '95/60', 118, 28, 38.9, 93]],
    est: [['Imagen', 'Radiografía de tórax', 'Consolidación basal derecha', 'Revisado']],
    notas: [['Nota de urgencias', U.eortiz, hace(0, '11:25'), 'Tos y fiebre de 4 días, decaída.', 'FR 28, SatO2 93%, estertores basales derechos.', 'J18.9 Neumonía', 'Oxígeno por puntas nasales, antibiótico IV, valorar hospitalización.', false]] },
  { n: 'Fernando', a: 'Castillo Ibarra', e: 58, s: 'M', sg: 'O-', area: 'Terapia intensiva', cama: 'UCI-2', esp: 'Cirugía General', t: U.hmedina,
    hc: ['Sin relevancia.', 'Hipertensión controlada.', 'Alcohol social.', null, 'Dolor abdominal de 48 horas.'],
    alg: [['Sulfas', 'Exantema'], ['Látex', 'Dermatitis de contacto']], dx: [['K35.2', 'Apendicitis aguda con peritonitis generalizada']],
    sv: [[0, '04:00', '105/65', 112, 24, 38.2, 94], [0, '12:00', '112/70', 100, 20, 37.8, 96]],
    est: [['Laboratorio', 'Biometría hemática', 'Leucocitos 18,400', 'Alterado'], ['Laboratorio', 'Lactato', '2.9 mmol/L', 'Alterado']],
    notas: [['Nota postoperatoria', U.hmedina, hace(1, '02:10'), 'Apendicectomía abierta y lavado de cavidad.', 'Apéndice perforado, 400 mL de líquido purulento. Sangrado 150 mL. Sin incidentes.', 'K35.2', 'Pasa a Terapia Intensiva. Antibiótico de amplio espectro. Evitar látex.']] },
  { n: 'Ricardo', a: 'Méndez Salazar', e: 41, s: 'M', sg: 'A-', area: 'Consulta externa', cama: null, esp: 'Traumatología y Ortopedia', t: U.ireyes,
    hc: ['Sin relevancia.', 'Fractura de radio distal izquierdo, operada hace 3 semanas.', 'Trabaja en construcción.', null, 'Control postoperatorio.'],
    alg: [], dx: [['S52.5', 'Fractura de radio distal, postoperatorio']],
    sv: [[0, '10:00', '124/80', 74, 16, 36.5, 99]],
    est: [['Imagen', 'Radiografía de muñeca', 'Material de osteosíntesis en buena posición', 'Revisado']],
    notas: [['Nota de consulta externa', U.ireyes, hace(0, '10:20'), 'Dolor leve. Sin adormecimiento.', 'Herida cicatrizada. Movilidad de dedos completa.', 'S52.5', 'Retiro de puntos. Inicia rehabilitación. Cita en 4 semanas.']] },
  { n: 'Ana Patricia', a: 'López Fuentes', e: 52, s: 'F', sg: 'B-', area: 'Consulta externa', cama: null, esp: 'Gastroenterología', t: U.mluna,
    hc: ['Hermano con cáncer gástrico.', 'Pirosis crónica.', 'Café 4 tazas al día.', 'G3 P3. Menopausia a los 49 años.', 'Pirosis diaria de 1 año y pérdida de 3 kg.'],
    alg: [['AINE', 'Broncoespasmo']], dx: [['K21.9', 'Enfermedad por reflujo gastroesofágico']],
    sv: [[2, '09:00', '130/82', 76, 16, 36.6, 98]],
    est: [['Otro', 'Endoscopia alta', null, 'Pendiente']],
    notas: [['Nota de consulta externa', U.mluna, hace(2, '09:30'), 'Pirosis diaria de 1 año. Pérdida de peso de 3 kg.', 'Abdomen blando, dolor leve en epigastrio.', 'K21.9', 'Endoscopia por antecedente familiar y pérdida de peso. No usar AINE.']] },
];

db.transaction(() => {
  for (const [i, p] of pacientes.entries()) {
    // CURP ficticia de ejemplo (XEXX…), única por paciente.
    const curp = `XEXX${String(10 + i).padStart(2, '0')}0101${p.s === 'F' ? 'M' : 'H'}SPXXX${String.fromCharCode(65 + i)}${i % 10}`;
    const id = Number(insP.run(String(i + 1).padStart(5, '0'), curp, p.n, p.a, nac(p.e), p.s, p.sg, p.area, p.cama, p.esp, p.t, '444 000 0000', 'Familiar · 444 000 0001', ...p.hc).lastInsertRowid);
    for (const [s, r] of p.alg) insA.run(id, s, r, p.t);
    for (const [c, d] of p.dx) insD.run(id, c, d, p.t);
    for (const [d, hh, ta, fc, fr, t, sat] of p.sv) insS.run(id, U.cruiz, hace(d, hh), ta, fc, fr, t, sat);
    for (const [tipo, n, r, e] of p.est) insE.run(id, p.t, tipo, n, r, e, hace(0, '07:00'));
    for (const [tipo, a, f, s, o, dx, pl, fir] of p.notas) nota(id, tipo, a, f, s, o, dx, pl, fir !== false);
    if (p.rx) {
      const f = hace(0, '09:00');
      const rid = insR.run(id, p.rx[0], p.rx[1], 'Tomar con alimentos. Acudir a urgencias si hay fiebre mayor de 38.5.', f, sha([id, p.rx[0], f].join('|'))).lastInsertRowid;
      for (const [m, d, du] of p.rx[2]) insRI.run(rid, m, d, du);
    }
  }
})();
{
  const pad = (n) => String(n).padStart(2, '0');
  const fh = (dias, h) => { const d = new Date(); d.setDate(d.getDate() + dias); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${h}`; };
  const ids = db.prepare('SELECT id FROM pacientes ORDER BY id').all().map((x) => x.id);
  const insC = db.prepare('INSERT INTO citas (paciente_id, medico_id, fecha_hora, motivo, creada_por) VALUES (?,?,?,?,?)');
  insC.run(ids[1], U.lperez, fh(0, '16:00'), 'Revisión de glucosa y resultado de urocultivo', U.mdiaz);
  insC.run(ids[5], U.lperez, fh(1, '10:30'), 'Valoración por pirosis, interconsulta', U.mdiaz);
  insC.run(ids[4], U.lperez, fh(3, '09:00'), 'Primera vez: control de hipertensión', U.lperez);
  insC.run(ids[4], U.ireyes, fh(28, '11:00'), 'Control postoperatorio de muñeca', U.ireyes);
  insC.run(ids[5], U.mluna, fh(5, '08:30'), 'Endoscopia alta programada', U.mluna);
}
registrar({ usuario: 'sistema', accion: 'Datos de demostración', detalle: `${pacientes.length} pacientes ficticios` });

console.log('Datos de DEMOSTRACIÓN creados (todo es ficticio).');
console.log('Contraseña de todos los usuarios de demo: ' + DEMO_PASS);
console.log('Usuarios: lperez, asolis, eortiz, hmedina, ireyes, mluna, ovega (médicos) · cruiz (enfermería) · mdiaz (recepción)\n');
