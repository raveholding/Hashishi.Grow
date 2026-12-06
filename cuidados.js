// =====================================================================
// Hashishi Grow — Motor de cuidados: recordatorios, calendario,
// sugerencias inteligentes y prompts de identificación/diagnóstico.
// Lo usan la app (index.html) y el service worker (sw.js).
// Todas las fechas son locales, en formato 'YYYY-MM-DD'. La semana empieza el lunes.
// =====================================================================
(function (root) {
  'use strict';

  // ---------- Tipos de tarea ----------
  const TIPOS = {
    riego:       { etiqueta: 'Riego',                 icono: 'droplets',      emoji: '💧', color: '#38bdf8' },
    fertilizar:  { etiqueta: 'Fertilizar / Nutrir',   icono: 'flask-conical', emoji: '🧪', color: '#a3e635' },
    inspeccion:  { etiqueta: 'Revisar plagas / hojas', icono: 'search',        emoji: '🔍', color: '#fbbf24' },
    poda:        { etiqueta: 'Poda / Entrenamiento',  icono: 'scissors',      emoji: '✂️', color: '#f472b6' },
    trasplante:  { etiqueta: 'Trasplante',            icono: 'shovel',        emoji: '🪴', color: '#fb923c' },
    medicion:    { etiqueta: 'Medir pH / EC',         icono: 'gauge',         emoji: '📏', color: '#22d3ee' },
    tratamiento: { etiqueta: 'Tratamiento',           icono: 'shield-plus',   emoji: '🛡️', color: '#f87171' },
    proteccion:  { etiqueta: 'Proteger del clima',    icono: 'umbrella',      emoji: '⛅', color: '#94a3b8' },
    cosecha:     { etiqueta: 'Cosecha / Curado',      icono: 'scissors',      emoji: '🌾', color: '#facc15' },
    otro:        { etiqueta: 'Otra tarea',            icono: 'check-square',  emoji: '📌', color: '#cbd5e1' }
  };

  const ES_CANNABIS = (tipo) => /cannabis/i.test(tipo || '');
  const ES_HONGO = (tipo) => /hongo/i.test(tipo || '');

  // ---------- Fechas ----------
  const pad = (n) => String(n).padStart(2, '0');
  function fechaStr(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
  function hoyStr(ahora = Date.now()) { return fechaStr(new Date(ahora)); }
  function parseFecha(s) {
    const [y, m, d] = String(s).split('-').map(Number);
    return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0); // mediodía: evita saltos por horario de verano
  }
  function sumarDias(s, n) { const d = parseFecha(s); d.setDate(d.getDate() + n); return fechaStr(d); }
  function diffDias(a, b) { return Math.round((parseFecha(a) - parseFecha(b)) / 86400000); }
  // 0 = lunes ... 6 = domingo
  function diaSemanaLunes(s) { return (parseFecha(s).getDay() + 6) % 7; }

  // ---------- Recordatorios ----------
  function nuevoId() { return 'REC-' + Date.now().toString(36).toUpperCase() + Math.floor(Math.random() * 1000); }

  // r: { id, loteId|null, tipo, titulo, notas, proximo, intervaloDias|null, hora, activo, origen, ultimaVez }
  function crearRecordatorio(datos) {
    const tipo = TIPOS[datos.tipo] ? datos.tipo : 'otro';
    return {
      id: datos.id || nuevoId(),
      loteId: datos.loteId || null,
      tipo,
      titulo: (datos.titulo || TIPOS[tipo].etiqueta).trim(),
      notas: (datos.notas || '').trim(),
      proximo: datos.proximo || hoyStr(),
      intervaloDias: datos.intervaloDias ? Math.max(1, parseInt(datos.intervaloDias, 10)) : null,
      hora: /^\d{2}:\d{2}$/.test(datos.hora || '') ? datos.hora : '09:00',
      activo: datos.activo !== false,
      origen: datos.origen || 'manual', // manual | sugerido | ia
      ultimaVez: datos.ultimaVez || null
    };
  }

  // Ocurrencias de un recordatorio dentro de [desde, hasta] (ambos 'YYYY-MM-DD').
  function ocurrencias(rec, desde, hasta) {
    if (!rec.activo || !rec.proximo) return [];
    const out = [];
    let f = rec.proximo;
    if (!rec.intervaloDias) {
      if (f >= desde && f <= hasta) out.push(f);
      return out;
    }
    if (f < desde) {
      const saltos = Math.floor(diffDias(desde, f) / rec.intervaloDias);
      f = sumarDias(f, saltos * rec.intervaloDias);
      if (f < desde) f = sumarDias(f, rec.intervaloDias);
    }
    let guardia = 0;
    while (f <= hasta && guardia++ < 400) { out.push(f); f = sumarDias(f, rec.intervaloDias); }
    return out;
  }

  // Marca como hecho: devuelve la próxima fecha (o null si era única).
  function completar(rec, ahora = Date.now()) {
    const hoy = hoyStr(ahora);
    rec.ultimaVez = hoy;
    if (!rec.intervaloDias) { rec.activo = false; return null; }
    rec.proximo = sumarDias(hoy, rec.intervaloDias);
    return rec.proximo;
  }

  function posponer(rec, dias, ahora = Date.now()) {
    const base = rec.proximo < hoyStr(ahora) ? hoyStr(ahora) : rec.proximo;
    rec.proximo = sumarDias(base, Math.max(1, dias || 1));
    return rec.proximo;
  }

  // Vencidos y de hoy (pendientes), ordenados.
  function pendientes(state, ahora = Date.now()) {
    const hoy = hoyStr(ahora);
    return (state.recordatorios || [])
      .filter(r => r.activo && r.proximo && r.proximo <= hoy)
      .sort((a, b) => a.proximo.localeCompare(b.proximo) || a.hora.localeCompare(b.hora))
      .map(r => Object.assign({}, r, { atrasoDias: diffDias(hoy, r.proximo) }));
  }

  // ---------- Calendario (semana lunes a domingo) ----------
  // Devuelve semanas de 7 días para el mes dado (mes: 0-11).
  function gridMes(anio, mes) {
    const primero = fechaStr(new Date(anio, mes, 1, 12));
    const inicio = sumarDias(primero, -diaSemanaLunes(primero));
    const ultimo = fechaStr(new Date(anio, mes + 1, 0, 12));
    const fin = sumarDias(ultimo, 6 - diaSemanaLunes(ultimo));
    const semanas = [];
    for (let f = inicio; f <= fin; f = sumarDias(f, 7)) {
      const sem = [];
      for (let i = 0; i < 7; i++) {
        const dia = sumarDias(f, i);
        sem.push({ fecha: dia, delMes: parseFecha(dia).getMonth() === mes });
      }
      semanas.push(sem);
    }
    return semanas;
  }

  // Eventos por fecha: recordatorios futuros/hoy + labores ya hechas (bitácora).
  function eventosPorFecha(state, desde, hasta) {
    const mapa = {};
    const add = (f, ev) => { (mapa[f] = mapa[f] || []).push(ev); };
    const lotesPorId = {};
    (state.lotes || []).forEach(l => { lotesPorId[l.id] = l; });
    for (const r of state.recordatorios || []) {
      for (const f of ocurrencias(r, desde, hasta)) {
        const lote = r.loteId ? lotesPorId[r.loteId] : null;
        add(f, { clase: 'pendiente', recId: r.id, tipo: r.tipo, titulo: r.titulo, hora: r.hora,
                 loteId: r.loteId, loteNombre: lote ? lote.nombre : (r.loteId ? '(lote eliminado)' : 'General'), notas: r.notas, origen: r.origen });
      }
    }
    for (const t of state.trazabilidad || []) {
      const f = String(t.fecha || '').slice(0, 10);
      if (f < desde || f > hasta) continue;
      if (t.tipo === 'Creación de Lote') continue;
      add(f, { clase: 'hecho', tipo: t.esRiego ? 'riego' : tipoDesdeBitacora(t.tipo), titulo: t.tipo, hora: String(t.fecha).slice(11, 16),
               loteId: t.loteId, loteNombre: t.loteNombre, notas: t.detalle });
    }
    for (const k of Object.keys(mapa)) mapa[k].sort((a, b) => (a.clase === b.clase ? String(a.hora).localeCompare(String(b.hora)) : (a.clase === 'pendiente' ? -1 : 1)));
    return mapa;
  }

  function tipoDesdeBitacora(t) {
    const s = String(t || '').toLowerCase();
    if (/riego|nutric/.test(s)) return 'riego';
    if (/poda|entren/.test(s)) return 'poda';
    if (/trasplant/.test(s)) return 'trasplante';
    if (/plaga|tratam|foliar|preventiv/.test(s)) return 'tratamiento';
    if (/ph|ec|medic|lectura/.test(s)) return 'medicion';
    if (/cosecha|curado/.test(s)) return 'cosecha';
    return 'otro';
  }

  // ---------- Sugerencias inteligentes ----------
  // Cada sugerencia: { clave, loteId, tipo, titulo, motivo, intervaloDias, proximo, prioridad }
  // weatherInfo: { [salaId]: { actual:{temp,humedad,viento,lluviaAhora}, diario:[{fecha,tmax,tmin,lluvia,probLluvia}] } }
  function diasDesdeUltimo(state, loteId, filtroFn) {
    let ultima = null;
    for (const t of state.trazabilidad || []) {
      if (t.loteId !== loteId || !filtroFn(t)) continue;
      const f = String(t.fecha || '').slice(0, 10);
      if (!ultima || f > ultima) ultima = f;
    }
    return ultima;
  }

  function yaTieneRecordatorio(state, loteId, tipo) {
    return (state.recordatorios || []).some(r => r.activo && r.loteId === loteId && r.tipo === tipo);
  }

  function sugerencias(state, resultadosRiego, weatherInfo, ahora = Date.now()) {
    const hoy = hoyStr(ahora);
    const out = [];
    const rr = {};
    (resultadosRiego || []).forEach(r => { rr[r.loteId] = r; });

    for (const lote of state.lotes || []) {
      const sala = (state.salas || []).find(s => s.id === lote.salaId) || {};
      const exterior = sala.tipoEspacio === 'exterior';
      const clima = (weatherInfo && weatherInfo[sala.id]) || null;
      const etapa = lote.etapa || '';
      const enVeg = /vegetativo/i.test(etapa);
      const enFlora = /floraci|fructif/i.test(etapa);
      const enGerm = /germin/i.test(etapa);
      const cannabis = ES_CANNABIS(lote.tipo);
      const hongo = ES_HONGO(lote.tipo);
      const nombre = lote.nombre;

      // 1) Inspección de plagas: semanal; cada 3 días si hay humedad alta (hongos / botrytis).
      const humedoAlto = clima && clima.actual && clima.actual.humedad >= 80;
      const ultInsp = diasDesdeUltimo(state, lote.id, t => /plaga|inspecc|revis/i.test(t.tipo + ' ' + (t.detalle || '')));
      if (!yaTieneRecordatorio(state, lote.id, 'inspeccion') && !enGerm && !hongo) {
        const dias = ultInsp ? diffDias(hoy, ultInsp) : 999;
        if (dias >= (humedoAlto ? 3 : 7)) {
          out.push({
            clave: `insp-${lote.id}`, loteId: lote.id, tipo: 'inspeccion',
            titulo: `Revisar hojas y plagas: ${nombre}`,
            motivo: (humedoAlto ? `Humedad alta (${clima.actual.humedad}%): más riesgo de hongos${enFlora ? ' y botrytis en flores' : ''}. ` : '') +
                    (ultInsp ? `Última revisión registrada hace ${dias} días.` : 'No hay revisiones registradas.') +
                    ' Mirá el envés de las hojas.',
            intervaloDias: humedoAlto ? 3 : 7, proximo: hoy, prioridad: humedoAlto ? 2 : 1
          });
        }
      }

      // 2) Nutrición: según etapa y último registro con insumo/nutrición.
      if (!yaTieneRecordatorio(state, lote.id, 'fertilizar') && (enVeg || enFlora)) {
        const ultNut = diasDesdeUltimo(state, lote.id, t => /nutric/i.test(t.tipo) && t.insumoId);
        const dias = ultNut ? diffDias(hoy, ultNut) : 999;
        const cada = enFlora ? 7 : 7;
        if (dias >= cada) {
          out.push({
            clave: `fert-${lote.id}`, loteId: lote.id, tipo: 'fertilizar',
            titulo: `Nutrir: ${nombre} (${enFlora ? 'floración' : 'vegetativo'})`,
            motivo: ultNut ? `Última nutrición con insumo hace ${dias} días.` : 'Todavía no registraste nutrición con insumos. Usá la dosis de tu fertilizante.',
            intervaloDias: cada, proximo: hoy, prioridad: 1
          });
        }
      }

      // 3) Poda / entrenamiento (cannabis en vegetativo)
      if (cannabis && enVeg && !yaTieneRecordatorio(state, lote.id, 'poda')) {
        const ultPoda = diasDesdeUltimo(state, lote.id, t => /poda|entren|lst|topping/i.test(t.tipo + ' ' + (t.detalle || '')));
        const dias = ultPoda ? diffDias(hoy, ultPoda) : diffDias(hoy, lote.fechaInicio || hoy);
        if (dias >= 14) {
          out.push({
            clave: `poda-${lote.id}`, loteId: lote.id, tipo: 'poda',
            titulo: `Poda o entrenamiento: ${nombre}`,
            motivo: `Está en vegetativo y pasaron ${dias} días sin poda registrada. Es el momento de topping/LST antes de pasar a floración.`,
            intervaloDias: 14, proximo: hoy, prioridad: 1
          });
        }
      }

      // 4) Trasplante: maceta chica en vegetativo con más de 30 días
      if (lote.contenedor === 'maceta' && Number(lote.macetaLitros) > 0 && Number(lote.macetaLitros) <= 5 && (enVeg || enGerm) && !yaTieneRecordatorio(state, lote.id, 'trasplante')) {
        const edad = diffDias(hoy, lote.fechaInicio || hoy);
        if (edad >= 30) {
          out.push({
            clave: `trasp-${lote.id}`, loteId: lote.id, tipo: 'trasplante',
            titulo: `Evaluar trasplante: ${nombre}`,
            motivo: `Maceta de ${lote.macetaLitros} L y ${edad} días de vida. Si las raíces salen por abajo, pasala a una más grande.`,
            intervaloDias: null, proximo: hoy, prioridad: 1
          });
        }
      }

      // 5) Medición de pH/EC si hace mucho que no hay lectura
      if (!yaTieneRecordatorio(state, lote.id, 'medicion') && (enVeg || enFlora) && lote.sistema && !/living|suelo|tierra/i.test(lote.sistema)) {
        const ult = diasDesdeUltimo(state, lote.id, t => /ph|ec|lectura|medic/i.test(t.tipo));
        const dias = ult ? diffDias(hoy, ult) : 999;
        if (dias >= 7) {
          out.push({
            clave: `med-${lote.id}`, loteId: lote.id, tipo: 'medicion',
            titulo: `Medir pH y EC: ${nombre}`,
            motivo: ult ? `Última medición hace ${dias} días.` : 'No hay mediciones de pH/EC registradas.',
            intervaloDias: 7, proximo: hoy, prioridad: 0
          });
        }
      }

      // 6) Clima exterior: helada, calor extremo, lluvia fuerte, viento
      if (exterior && clima && Array.isArray(clima.diario)) {
        const prox = clima.diario.slice(0, 3);
        const helada = prox.find(d => d.tmin != null && d.tmin <= 3);
        if (helada && !yaTieneRecordatorio(state, lote.id, 'proteccion')) {
          out.push({
            clave: `helada-${lote.id}-${helada.fecha}`, loteId: lote.id, tipo: 'proteccion',
            titulo: `Proteger de helada: ${nombre}`,
            motivo: `Se espera una mínima de ${helada.tmin}°C el ${helada.fecha}. Cubrí las plantas o llevalas a reparo antes del atardecer.`,
            intervaloDias: null, proximo: sumarDias(helada.fecha, -1) < hoy ? hoy : sumarDias(helada.fecha, -1), prioridad: 3
          });
        }
        const calor = prox.find(d => d.tmax != null && d.tmax >= 35);
        if (calor && !yaTieneRecordatorio(state, lote.id, 'proteccion')) {
          out.push({
            clave: `calor-${lote.id}-${calor.fecha}`, loteId: lote.id, tipo: 'proteccion',
            titulo: `Calor extremo: ${nombre}`,
            motivo: `Máxima de ${calor.tmax}°C el ${calor.fecha}. Poné media sombra al mediodía, regá temprano y evitá regar con sol fuerte.`,
            intervaloDias: null, proximo: calor.fecha < hoy ? hoy : calor.fecha, prioridad: 2
          });
        }
        const tormenta = prox.find(d => (d.lluvia != null && d.lluvia >= 25) || (d.probLluvia >= 80 && d.lluvia >= 15));
        if (tormenta && enFlora && !yaTieneRecordatorio(state, lote.id, 'proteccion')) {
          out.push({
            clave: `lluvia-${lote.id}-${tormenta.fecha}`, loteId: lote.id, tipo: 'proteccion',
            titulo: `Lluvia fuerte en floración: ${nombre}`,
            motivo: `Se esperan ${tormenta.lluvia} mm el ${tormenta.fecha}. Cubrí las flores para evitar botrytis y revisalas al día siguiente.`,
            intervaloDias: null, proximo: tormenta.fecha < hoy ? hoy : tormenta.fecha, prioridad: 2
          });
        }
      }

      // 7) Riego: viene del motor de riego (no duplicamos si ya está urgente/pronto)
      const rg = rr[lote.id];
      if (rg && (rg.nivel === 'alta' || rg.nivel === 'media')) {
        out.push({
          clave: `riego-${lote.id}`, loteId: lote.id, tipo: 'riego',
          titulo: `${rg.nivel === 'alta' ? 'Regar hoy' : 'Regar pronto'}: ${nombre}`,
          motivo: rg.recomendacion || 'Según clima y etapa, toca regar.',
          intervaloDias: null, proximo: hoy, prioridad: rg.nivel === 'alta' ? 4 : 2, soloAviso: true
        });
      }
    }
    return out.sort((a, b) => b.prioridad - a.prioridad);
  }

  // ---------- Notificaciones de recordatorios ----------
  // log: { [recId]: 'YYYY-MM-DD' } día en que ya se avisó. Avisa desde la hora configurada.
  function recordatoriosPorNotificar(state, log, ahora = Date.now()) {
    const d = new Date(ahora);
    const hoy = hoyStr(ahora);
    const hhmm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const registro = Object.assign({}, log || {});
    const nuevos = [];
    for (const r of state.recordatorios || []) {
      if (!r.activo || !r.proximo) continue;
      const vencido = r.proximo < hoy || (r.proximo === hoy && hhmm >= r.hora);
      if (!vencido) continue;
      if (registro[r.id] === hoy) continue;
      nuevos.push(r);
      registro[r.id] = hoy;
    }
    // Limpieza de ids que ya no existen
    const ids = new Set((state.recordatorios || []).map(r => r.id));
    Object.keys(registro).forEach(k => { if (!ids.has(k)) delete registro[k]; });
    return { nuevos, registro };
  }

  function textoRecordatorio(r, state) {
    const lote = r.loteId ? (state.lotes || []).find(l => l.id === r.loteId) : null;
    const t = TIPOS[r.tipo] || TIPOS.otro;
    return {
      titulo: `${t.emoji} ${r.titulo}`,
      cuerpo: (lote ? `${lote.nombre}. ` : '') + (r.notas || t.etiqueta)
    };
  }

  // ---------- Exportar a calendario (.ics) ----------
  function icsEscapar(s) { return String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n'); }
  function generarICS(state) {
    const lineas = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Hashishi Grow//Cuidados//ES', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Hashishi Grow'];
    const stamp = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
    for (const r of state.recordatorios || []) {
      if (!r.activo || !r.proximo) continue;
      const lote = r.loteId ? (state.lotes || []).find(l => l.id === r.loteId) : null;
      const ini = r.proximo.replace(/-/g, '') + 'T' + r.hora.replace(':', '') + '00';
      const fin = r.proximo.replace(/-/g, '') + 'T' + pad(Math.min(23, parseInt(r.hora.slice(0, 2), 10) + (r.hora.slice(3) >= '30' ? 1 : 0))) + (r.hora.slice(3) >= '30' ? '00' : '30') + '00';
      lineas.push('BEGIN:VEVENT', `UID:${r.id}@hashishi-grow`, `DTSTAMP:${stamp}`,
        `DTSTART:${ini}`, `DTEND:${fin}`,
        `SUMMARY:${icsEscapar((TIPOS[r.tipo] || TIPOS.otro).emoji + ' ' + r.titulo)}`,
        `DESCRIPTION:${icsEscapar((lote ? lote.nombre + ' — ' : '') + (r.notas || ''))}`);
      if (r.intervaloDias) lineas.push(`RRULE:FREQ=DAILY;INTERVAL=${r.intervaloDias}`);
      lineas.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEscapar(r.titulo)}`, 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT');
    }
    lineas.push('END:VCALENDAR');
    return lineas.join('\r\n');
  }

  // ---------- Identificación y diagnóstico por foto (Gemini) ----------
  const ESQUEMA_IDENTIFICACION = {
    type: 'OBJECT',
    properties: {
      esPlanta: { type: 'BOOLEAN' },
      nombreComun: { type: 'STRING' },
      nombreCientifico: { type: 'STRING' },
      familia: { type: 'STRING' },
      confianza: { type: 'INTEGER' },
      alternativas: { type: 'ARRAY', items: { type: 'STRING' } },
      descripcion: { type: 'STRING' },
      cuidados: {
        type: 'OBJECT',
        properties: {
          luz: { type: 'STRING' }, riego: { type: 'STRING' }, sustrato: { type: 'STRING' },
          temperatura: { type: 'STRING' }, fertilizacion: { type: 'STRING' }, toxicidad: { type: 'STRING' }
        }
      },
      riegoCadaDias: { type: 'INTEGER' },
      fertilizarCadaDias: { type: 'INTEGER' },
      advertencias: { type: 'STRING' }
    },
    required: ['esPlanta', 'confianza']
  };

  const ESQUEMA_DIAGNOSTICO = {
    type: 'OBJECT',
    properties: {
      esPlanta: { type: 'BOOLEAN' },
      estadoGeneral: { type: 'STRING' },
      saludPuntaje: { type: 'INTEGER' },
      confianza: { type: 'INTEGER' },
      problemas: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            nombre: { type: 'STRING' },
            categoria: { type: 'STRING' },
            severidad: { type: 'STRING' },
            confianza: { type: 'INTEGER' },
            evidencia: { type: 'STRING' },
            causas: { type: 'ARRAY', items: { type: 'STRING' } },
            tratamiento: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: {
                  paso: { type: 'STRING' },
                  tipo: { type: 'STRING' },
                  enDias: { type: 'INTEGER' },
                  repetirCadaDias: { type: 'INTEGER' }
                },
                required: ['paso']
              }
            },
            prevencion: { type: 'STRING' }
          },
          required: ['nombre', 'severidad']
        }
      },
      queMasMirar: { type: 'STRING' },
      advertencias: { type: 'STRING' }
    },
    required: ['esPlanta', 'confianza']
  };

  function promptIdentificar(contexto) {
    return `Sos un botánico y agrónomo. Identificá la planta de la foto. Respondé SOLO con el JSON del esquema, en español rioplatense.
- "confianza" es un entero de 0 a 100: sé honesto, si la foto no alcanza (borrosa, falta hoja/flor), bajá la confianza y listá "alternativas".
- Si la imagen NO es una planta, poné esPlanta=false y confianza 0.
- Cuidados concretos y breves. "riegoCadaDias" y "fertilizarCadaDias" son estimaciones orientativas (enteros) para una planta sana de esa especie.
- En "toxicidad" indicá si es tóxica para mascotas o personas.
${contexto ? 'Contexto del usuario: ' + contexto : ''}`;
  }

  function promptDiagnosticar(contexto) {
    return `Sos un fitopatólogo y asesor de cultivo. Analizá la foto de la planta y diagnosticá su estado. Respondé SOLO con el JSON del esquema, en español rioplatense.
- "saludPuntaje" de 0 a 100 (100 = sana). "confianza" de 0 a 100: sé honesto; con una sola foto muchos problemas se confunden (carencias vs. exceso de riego vs. plagas).
- Listá los problemas más probables ordenados por probabilidad. "categoria": carencia, exceso, plaga, hongo, estrés ambiental, daño mecánico, enfermedad viral u otro. "severidad": leve, moderada o grave.
- "evidencia": qué se ve en la foto que lo respalda. "causas": causas posibles.
- "tratamiento": pasos concretos, de lo menos invasivo a lo más fuerte. "enDias" es en cuántos días hacerlo (0 = hoy); "repetirCadaDias" solo si se repite. "tipo": riego, fertilizar, inspeccion, poda, trasplante, medicion, tratamiento, proteccion u otro.
- En "queMasMirar" decí qué revisar para confirmar (envés de hojas, raíces, pH del drenaje, etc.).
- Si no es una planta, esPlanta=false. Si está sana, devolvé problemas vacío y explicalo en estadoGeneral.
${contexto ? 'Contexto del usuario: ' + contexto : ''}`;
  }

  // Convierte los pasos de tratamiento en recordatorios listos para agregar.
  function planDesdeDiagnostico(problema, loteId, ahora = Date.now()) {
    const hoy = hoyStr(ahora);
    return (problema.tratamiento || []).map(p => crearRecordatorio({
      loteId: loteId || null,
      tipo: TIPOS[p.tipo] ? p.tipo : 'tratamiento',
      titulo: `${problema.nombre}: ${p.paso}`.slice(0, 120),
      notas: p.paso,
      proximo: sumarDias(hoy, Math.max(0, p.enDias || 0)),
      intervaloDias: p.repetirCadaDias || null,
      origen: 'ia'
    }));
  }

  // ---------- Guía local de síntomas (funciona sin conexión ni clave) ----------
  const GUIA_SINTOMAS = [
    { id: 'amarillo-abajo', sintoma: 'Hojas de abajo amarillas que se caen', causas: ['Falta de nitrógeno (muy común al final de la etapa vegetativa y en floración)', 'Exceso de riego con raíces sin oxígeno'], accion: 'Tocá el sustrato: si está empapado, espaciá los riegos. Si está seco y la planta viene bien alimentada, subí un poco el nitrógeno.' },
    { id: 'puntas-quemadas', sintoma: 'Puntas de hojas quemadas o marrones', causas: ['Exceso de nutrientes (EC alta)', 'Sol o calor muy fuertes'], accion: 'Regá solo con agua para lavar sales y bajá la dosis de fertilizante 25%.' },
    { id: 'manchas-herrumbre', sintoma: 'Manchas marrones tipo óxido en hojas', causas: ['Falta de calcio o magnesio', 'pH fuera de rango'], accion: 'Medí el pH del agua de riego (suelo 6.2–6.5) y probá un suplemento de Cal-Mag.' },
    { id: 'hojas-enrolladas-arriba', sintoma: 'Hojas con las puntas hacia arriba (forma de canoa)', causas: ['Calor o luz excesiva', 'Exceso de nitrógeno'], accion: 'Alejá la luz o dá sombra al mediodía y revisá la dosis de nitrógeno.' },
    { id: 'hojas-caidas', sintoma: 'Hojas caídas y pesadas (se ven "tristes")', causas: ['Exceso de riego (la causa más común)', 'Falta de agua'], accion: 'Levantá la maceta: pesada = exceso, liviana = falta. Regá solo cuando los 3 cm de arriba estén secos.' },
    { id: 'telaranas', sintoma: 'Puntitos blancos en hojas y finas telarañas', causas: ['Arañuela roja'], accion: 'Aislá la planta. Jabón potásico o aceite de neem foliar al apagar las luces / de tarde, repetido cada 3–4 días por 2 semanas. No aplicar en floración avanzada.' },
    { id: 'polvo-blanco', sintoma: 'Polvo blanco sobre las hojas', causas: ['Oídio (hongo), favorecido por humedad alta y poco aire'], accion: 'Retirá hojas muy afectadas, mejorá la ventilación y aplicá bicarbonato diluido o azufre/leche diluida en etapa vegetativa.' },
    { id: 'bichitos-envés', sintoma: 'Insectos pequeños o pegajosidad en el envés', causas: ['Pulgones, mosca blanca o trips'], accion: 'Lavá con agua a presión suave, aplicá jabón potásico + neem y colocá trampas amarillas pegajosas.' },
    { id: 'flores-grises', sintoma: 'Flores o cogollos con zonas grises o marrones podridas por dentro', causas: ['Botrytis (moho gris), tras lluvia o alta humedad'], accion: 'Cortá la zona afectada con margen y sacala de la zona de cultivo. Mejorá ventilación y cubrí de la lluvia. Revisá a diario.' },
    { id: 'tallo-oscuro', sintoma: 'Base del tallo oscura o plantita doblada (plántulas)', causas: ['Damping off (hongos del sustrato por exceso de humedad)'], accion: 'Regá menos, dá más ventilación y usá sustrato nuevo y limpio para la siguiente tanda.' },
    { id: 'hojas-moradas', sintoma: 'Tallos o hojas moradas', causas: ['Frío en las raíces o genética', 'Falta de fósforo'], accion: 'Si hay frío nocturno, protegé las macetas. Si persiste con clima templado, revisá fósforo y pH.' },
    { id: 'manchas-claras', sintoma: 'Hojas nuevas pálidas con nervaduras verdes', causas: ['Falta de hierro o magnesio, generalmente por pH alto'], accion: 'Ajustá el pH del agua a 6.0–6.5 antes de suplementar.' }
  ];

  root.HashishiCuidados = {
    TIPOS, GUIA_SINTOMAS, ESQUEMA_IDENTIFICACION, ESQUEMA_DIAGNOSTICO,
    fechaStr, hoyStr, parseFecha, sumarDias, diffDias, diaSemanaLunes,
    crearRecordatorio, ocurrencias, completar, posponer, pendientes,
    gridMes, eventosPorFecha, tipoDesdeBitacora, sugerencias,
    recordatoriosPorNotificar, textoRecordatorio, generarICS,
    promptIdentificar, promptDiagnosticar, planDesdeDiagnostico
  };
})(typeof self !== 'undefined' ? self : this);
