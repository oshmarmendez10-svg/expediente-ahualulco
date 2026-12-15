// Contenido mínimo de cada nota médica según la NOM-004-SSA3-2012, Del expediente clínico (DOF 15/10/2012).
// Lo usan el servidor (validación al firmar) y la pantalla (formulario, nota en pantalla e impresión).
// Cada campo: [clave, etiqueta, tipo ('area' | 'campo' | 'fecha' | 'signos'), obligatorio para firmar, texto de ayuda]
(function (raiz) {
  const SV = ['signos', 'Signos vitales', 'signos'];
  const RESULTADOS = ['resultados', 'Resultados relevantes de los estudios de laboratorio, gabinete u otros solicitados previamente', 'area', 0, 'Si no hay estudios, escribe «Sin estudios pendientes»'];
  const DX = ['diagnostico', 'Diagnósticos o problemas clínicos', 'area', 1, 'Escrito completo, sin abreviaturas. Puedes anotar la clave CIE-10.'];
  const PRONOSTICO = ['pronostico', 'Pronóstico', 'campo', 1, 'Ej. Bueno para la vida, reservado para la función'];
  // Tratamiento: medicamentos agregables (medicamento, dosis/vía/periodicidad, duración), NOM-004 6.2.6.
  const TRATAMIENTO = ['tratamiento', 'Tratamiento e indicaciones médicas', 'meds', 1];
  const RESUMEN = ['resumen', 'Resumen del interrogatorio, exploración física y, en su caso, estado mental', 'area', 1];
  const EVOLUCION = { ref: 'NOM-004 · 6.2 nota de evolución', campos: [
    ['interrogatorio', 'Interrogatorio: evolución y actualización del cuadro clínico', 'area', 1, 'Síntomas, evolución desde la última valoración y, si aplica, consumo y dependencia de tabaco, alcohol u otras sustancias psicoactivas'],
    [...SV, 0],
    ['exploracion', 'Exploración física', 'area', 1, 'Habitus exterior, cabeza y cuello, tórax, abdomen, extremidades, neurológico'], RESULTADOS, DX, PRONOSTICO, TRATAMIENTO] };

  const NOTAS = {
    'Nota de seguimiento': { ref: 'Nota de seguimiento · cualquier médico del hospital (NOM-004 5.10: fecha, hora, nombre completo y firma)', campos: [
      ['seguimiento', 'Nota de seguimiento', 'area', 1, 'Valoración, impresión diagnóstica, sugerencias de estudio o de tratamiento…']] },
    'Nota de evolución': EVOLUCION,
    'Nota de consulta externa': { ...EVOLUCION, ref: 'NOM-004 · 6.2 nota de evolución (consulta externa)' },
    'Nota de urgencias': { ref: 'NOM-004 · 7.1 nota inicial de urgencias', campos: [
      ['motivo', 'Motivo de la atención', 'area', 1], [...SV, 1], RESUMEN, RESULTADOS, DX, TRATAMIENTO, PRONOSTICO] },
    'Nota de ingreso': { ref: 'NOM-004 · 8.1 nota de ingreso a hospitalización', campos: [
      [...SV, 1], RESUMEN, ['resultados', 'Resultados de los estudios de los servicios auxiliares de diagnóstico y tratamiento', 'area', 0], DX, TRATAMIENTO, PRONOSTICO] },
    'Nota de interconsulta': { ref: 'NOM-004 · 6.3 nota de interconsulta (médico consultado)', campos: [
      ['solicitante', 'Médico y servicio que solicita la interconsulta', 'campo', 1], ['motivo', 'Motivo de la interconsulta', 'area', 1], [...SV, 1], RESUMEN, RESULTADOS,
      ['criterios', 'Criterios diagnósticos', 'area', 1], ['plan_estudios', 'Plan de estudios', 'area', 1], ['sugerencias', 'Sugerencias diagnósticas y de tratamiento', 'area', 1],
      DX, ['tratamiento', 'Tratamiento', 'meds', 0], PRONOSTICO] },
    'Nota de referencia/traslado': { ref: 'NOM-004 · 6.4 nota de referencia o traslado', campos: [
      ['envia', 'Establecimiento que envía', 'campo', 1, '', 'Hospital de Especialidades Médicas Ahualulco'], ['receptor', 'Establecimiento receptor', 'campo', 1],
      ['motivo', 'Motivo del envío', 'area', 1], [...SV, 0],
      ['diagnostico', 'Impresión diagnóstica', 'area', 1, 'Incluye, si aplica, consumo y dependencia de tabaco, alcohol u otras sustancias psicoactivas'],
      ['terapeutica', 'Terapéutica empleada', 'area', 0, 'Si no hubo, escribe «Ninguna»']] },
    'Nota preoperatoria': { ref: 'NOM-004 · 8.5 nota preoperatoria', campos: [
      ['fecha_cirugia', 'Fecha de la cirugía', 'fecha', 1], ['diagnostico', 'Diagnóstico', 'area', 1], ['plan_qx', 'Plan quirúrgico', 'area', 1],
      ['tipo_intervencion', 'Tipo de intervención quirúrgica', 'campo', 1], ['riesgo', 'Riesgo quirúrgico', 'campo', 1],
      ['cuidados', 'Cuidados y plan terapéutico preoperatorios', 'area', 1], PRONOSTICO] },
    'Nota preanestésica': { ref: 'NOM-004 · 8.7 y NOM-006-SSA3-2011 (anestesiología)', campos: [
      [...SV, 1], ['valoracion', 'Valoración preanestésica: antecedentes anestésicos, vía aérea y estado físico', 'area', 1],
      ['riesgo', 'Clasificación del estado físico (ASA) y riesgo anestésico', 'campo', 1], ['plan_anestesico', 'Plan y técnica anestésica', 'area', 1],
      ['diagnostico', 'Diagnóstico', 'area', 1], ['indicaciones', 'Indicaciones preanestésicas (ayuno, medicación previa)', 'area', 0], ['pronostico', 'Pronóstico', 'campo', 0]] },
    'Nota postanestésica': { ref: 'NOM-004 · 8.7 y NOM-006-SSA3-2011 (anestesiología): nota postanestésica', campos: [
      ['tecnica_anestesica', 'Técnica anestésica empleada', 'campo', 1], ['medicamentos', 'Medicamentos utilizados', 'area', 1, 'Fármacos, dosis y vía'],
      ['duracion', 'Duración de la anestesia', 'campo', 1, 'Ej. 1 hora 45 minutos'], ['incidentes', 'Incidentes y accidentes atribuibles a la anestesia', 'campo', 1, 'Si no hubo, escribe «Ninguno»'],
      ['liquidos', 'Cantidad de sangre o soluciones aplicadas', 'campo', 1], [...SV, 1],
      ['estado_egreso', 'Estado clínico del paciente a su egreso de quirófano', 'area', 1], ['aldrete', 'Valoración de recuperación (escala de Aldrete)', 'campo', 0],
      ['plan', 'Plan de manejo y tratamiento inmediato', 'area', 1], ['pronostico', 'Pronóstico', 'campo', 0]] },
    'Nota postoperatoria': { ref: 'NOM-004 · 8.8 nota postoperatoria', campos: [
      ['dx_preop', 'Diagnóstico preoperatorio', 'area', 1], ['op_planeada', 'Operación planeada', 'campo', 1], ['op_realizada', 'Operación realizada', 'campo', 1],
      ['diagnostico', 'Diagnóstico postoperatorio', 'area', 1], ['tecnica', 'Descripción de la técnica quirúrgica', 'area', 1], ['hallazgos', 'Hallazgos transoperatorios', 'area', 1],
      ['conteo', 'Reporte del conteo de gasas, compresas y de instrumental quirúrgico', 'campo', 1], ['incidentes', 'Incidentes y accidentes', 'campo', 1, 'Si no hubo, escribe «Ninguno»'],
      ['sangrado', 'Cuantificación de sangrado y, en su caso, transfusiones', 'campo', 1], ['estudios_trans', 'Estudios de servicios auxiliares de diagnóstico y tratamiento transoperatorios', 'campo', 0],
      ['equipo', 'Ayudantes, instrumentistas, anestesiólogo y circulante', 'area', 1], ['estado_postqx', 'Estado postquirúrgico inmediato', 'area', 1],
      ['plan', 'Plan de manejo y tratamiento postoperatorio inmediato', 'area', 1], PRONOSTICO,
      ['piezas', 'Envío de piezas o biopsias quirúrgicas para examen macroscópico e histopatológico', 'campo', 0], ['otros', 'Otros hallazgos de importancia para el paciente', 'area', 0]] },
    'Nota de egreso': { ref: 'NOM-004 · 8.9 nota de egreso', campos: [
      ['fecha_ingreso', 'Fecha de ingreso', 'fecha', 1], ['fecha_egreso', 'Fecha de egreso', 'fecha', 1],
      ['motivo_egreso', 'Motivo del egreso', 'campo', 1, 'Mejoría, curación, alta voluntaria, traslado, defunción…'], ['diagnostico', 'Diagnósticos finales', 'area', 1],
      ['resumen', 'Resumen de la evolución y el estado actual', 'area', 1], ['manejo', 'Manejo durante la estancia hospitalaria', 'area', 1],
      ['pendientes', 'Problemas clínicos pendientes', 'area', 1, 'Si no hay, escribe «Ninguno»'], ['tratamiento', 'Plan de manejo y tratamiento', 'meds', 1],
      ['recomendaciones', 'Recomendaciones para la vigilancia ambulatoria', 'area', 1], ['factores', 'Atención de factores de riesgo (incluye tabaco, alcohol u otras sustancias psicoactivas)', 'area', 1],
      PRONOSTICO, ['defuncion', 'En caso de defunción: causas de la muerte según el certificado y si se solicitó y realizó estudio de necropsia', 'area', 0]] },
  };
  // Texto de una lista de medicamentos: «1. Metformina 850 mg — 1 tableta vía oral cada 12 horas · 30 días».
  const medsTexto = (l) => (Array.isArray(l) ? l : []).filter((x) => x && x.m).map((x, i) => `${i + 1}. ${x.m}${x.d ? ' — ' + x.d : ''}${x.du ? ' · ' + x.du : ''}`).join('\n');
  const SIGNOS = [['ta', 'TA (mmHg)'], ['fc', 'FC (lpm)'], ['fr', 'FR (rpm)'], ['temp', 'Temperatura (°C)'], ['sat', 'SatO₂ (%)'], ['peso', 'Peso (kg)'], ['talla', 'Talla (cm)']];
  const SIGNOS_OBLIGATORIOS = ['ta', 'fc', 'fr', 'temp'];

  // Faltantes para firmar (NOM-004 numerales 6 a 8). Devuelve las etiquetas de lo que falta.
  function faltantes(tipo, c = {}) {
    const def = NOTAS[tipo]; if (!def) return [];
    const f = [];
    for (const [k, l, t, ob] of def.campos) {
      if (!ob) continue;
      if (t === 'signos') { const s = c.signos || {}; const sin = SIGNOS_OBLIGATORIOS.filter((x) => !String(s[x] || '').trim()); if (sin.length) f.push('Signos vitales (TA, FC, FR y temperatura)'); }
      else if (t === 'meds') { const l2 = Array.isArray(c[k + '_meds']) ? c[k + '_meds'].filter((x) => x && x.m) : []; if (!l2.length && !String(c[k] || '').trim()) f.push(l + ' (al menos un medicamento)'); else if (l2.some((x) => !String(x.d || '').trim())) f.push(l + ': dosis, vía y periodicidad de cada medicamento'); }
      else if (!String(c[k] || '').trim()) f.push(l);
    }
    return f;
  }
  // Abreviaturas clínicas frecuentes (NOM-004 5.11: las notas se escriben sin abreviaturas).
  const ABREV = ['dx', 'tx', 'px', 'rx', 'hx', 'sx', 'ef', 'vo', 'iv', 'im', 'sc', 'sng', 'hrs', 'hr', 'c/', 'ta', 'fc', 'fr', 'sat', 'pa', 'tqx', 'qx', 'pb', 'pac', 'pte', 'ptes', 'tto', 'trat', 'abd', 'resp', 'neuro', 'hda', 'hgo', 'apnp', 'app', 'ahf', 'ago', 'ivu', 'has', 'dm', 'dm2', 'dmt2', 'erc', 'icc', 'iam', 'evc', 'tce', 'bh', 'qs', 'ego', 'tp', 'tpt', 'rhc', 'rhd', 'sv', 'svs', 'ssn', 'hs', 'pm', 'am', 'cbp', 'mmii', 'mmss', 'lpm', 'rpm'];
  function abreviaturas(texto) {
    const t = ' ' + String(texto || '').toLowerCase().replace(/[^a-záéíóúñü0-9/]+/g, ' ') + ' ';
    return [...new Set(ABREV.filter((a) => t.includes(' ' + a + ' ')))].map((a) => a.toUpperCase());
  }
  const api = { NOTAS, SIGNOS, SIGNOS_OBLIGATORIOS, faltantes, abreviaturas, medsTexto };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else raiz.NOM004 = api;
})(typeof window !== 'undefined' ? window : globalThis);
