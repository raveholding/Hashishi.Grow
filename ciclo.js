// =====================================================================
// Hashishi Grow Labs — Motor del ciclo de cultivo, post-cosecha,
// balance de masa, vencimientos y eventos con avisos.
// Lo usan la app (index.html) y el service worker (sw.js). Sin DOM.
// Fechas locales en formato 'YYYY-MM-DD'.
// =====================================================================
(function (root) {
  'use strict';

  // ---------- Fases del ciclo ----------
  // dias: duración planificada por defecto (editable por lote)
  const FASES = [
    { k: 'germinacion', nombre: 'Germinación', etapa: 'Germinación / Enraizado', dias: 7, icono: 'sprout' },
    { k: 'vegetativo', nombre: 'Vegetativo', etapa: 'Vegetativo', dias: 35, icono: 'leaf' },
    { k: 'floracion', nombre: 'Floración', etapa: 'Floración / Fructificación', dias: 63, icono: 'flower-2' },
    { k: 'cosecha', nombre: 'Cosecha', etapa: 'Cosecha', dias: 1, icono: 'scissors' },
    { k: 'secado', nombre: 'Secado', etapa: 'Secado', dias: 10, icono: 'wind' },
    { k: 'curado', nombre: 'Curado', etapa: 'Curado', dias: 28, icono: 'timer' },
    { k: 'enfrascado', nombre: 'Enfrascado', etapa: 'Enfrascado', dias: 0, icono: 'package-check' }
  ];
  const ETAPAS = FASES.map(f => f.etapa);
  const POST_COSECHA = ['Cosecha', 'Secado', 'Curado', 'Enfrascado', 'Cosecha / Curado'];

  // Duraciones sugeridas según el tipo de cultivo
  function duracionesPorTipo(tipo) {
    const t = String(tipo || '').toLowerCase();
    if (/auto/.test(t)) return { germinacion: 5, vegetativo: 21, floracion: 49, cosecha: 1, secado: 10, curado: 28, enfrascado: 0 };
    if (/cannabis/.test(t)) return { germinacion: 7, vegetativo: 35, floracion: 63, cosecha: 1, secado: 10, curado: 28, enfrascado: 0 };
    if (/hongo/.test(t)) return { germinacion: 14, vegetativo: 14, floracion: 10, cosecha: 1, secado: 3, curado: 0, enfrascado: 0 };
    return { germinacion: 7, vegetativo: 30, floracion: 45, cosecha: 1, secado: 0, curado: 0, enfrascado: 0 };
  }

  const pad = n => String(n).padStart(2, '0');
  function fechaStr(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
  function hoyStr(ahora = Date.now()) { return fechaStr(new Date(ahora)); }
  function parseFecha(s) { const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; }
  function sumarDias(s, n) { const d = parseFecha(s); if (!d) return null; d.setDate(d.getDate() + n); return fechaStr(d); }
  function diffDias(a, b) { const da = parseFecha(a), db = parseFecha(b); return (da && db) ? Math.round((da - db) / 86400000) : null; }

  function faseDeEtapa(etapa) {
    if (etapa === 'Cosecha / Curado') return 'cosecha';
    const f = FASES.find(x => x.etapa === etapa);
    return f ? f.k : null;
  }

  // Crea o completa lote.ciclo a partir de la etapa, la fecha de inicio y la bitácora.
  function asegurarCiclo(lote, trazabilidad) {
    if (lote.etapa === 'Cosecha / Curado') lote.etapa = 'Cosecha';
    const dur = duracionesPorTipo(lote.tipo);
    const c = (lote.ciclo && typeof lote.ciclo === 'object') ? lote.ciclo : {};
    FASES.forEach(f => {
      if (!c[f.k] || typeof c[f.k] !== 'object') c[f.k] = {};
      if (c[f.k].dias == null) c[f.k].dias = dur[f.k];
    });
    const tieneInicios = FASES.some(f => c[f.k].inicio);
    if (!tieneInicios) {
      // Fechas reales desde la bitácora (cambios de etapa ya registrados)
      (trazabilidad || []).filter(t => t.loteId === lote.id).forEach(t => {
        const m = String(t.detalle || '').match(/Etapa actualizada a: ([^•]+)/);
        const k = m ? faseDeEtapa(m[1].trim()) : (t.datos && t.datos.fase);
        if (k && c[k] && !c[k].inicio) c[k].inicio = String(t.fecha).slice(0, 10);
      });
      const kAct = faseDeEtapa(lote.etapa) || 'germinacion';
      if (!c[kAct].inicio && lote.fechaInicio) c[kAct].inicio = String(lote.fechaInicio).slice(0, 10);
    }
    lote.ciclo = c;
    return c;
  }

  // Plan del ciclo: fechas reales y estimadas de cada fase.
  function planCiclo(lote, ahora = Date.now()) {
    const hoy = hoyStr(ahora);
    const c = lote.ciclo || {};
    const kAct = faseDeEtapa(lote.etapa);
    const idxAct = FASES.findIndex(f => f.k === kAct);
    let cursor = null; // fecha estimada de inicio de la siguiente fase
    return FASES.map((f, i) => {
      const reg = c[f.k] || {};
      const dias = reg.dias != null ? Number(reg.dias) : f.dias;
      const real = reg.inicio || null;
      const inicio = real || cursor;
      const fin = inicio && dias ? sumarDias(inicio, dias) : inicio;
      let estado = 'pendiente';
      if (idxAct >= 0) estado = i < idxAct ? 'hecha' : i === idxAct ? 'actual' : 'pendiente';
      else if (real) estado = 'hecha';
      const diasEnFase = estado === 'actual' && inicio ? diffDias(hoy, inicio) : null;
      cursor = fin || cursor;
      return {
        k: f.k, nombre: f.nombre, etapa: f.etapa, icono: f.icono, dias,
        inicioReal: real, inicio, fin, estimado: !real, estado, diasEnFase,
        progreso: estado === 'actual' && dias ? Math.max(0, Math.min(100, Math.round((diasEnFase / dias) * 100))) : (estado === 'hecha' ? 100 : 0),
        diasParaInicio: !real && inicio ? diffDias(inicio, hoy) : null
      };
    });
  }

  // ---------- Balance de masa (desde la bitácora) ----------
  function balanceMasa(lote, trazabilidad) {
    const logs = (trazabilidad || []).filter(t => t.loteId === lote.id && t.datos);
    const suma = (tipo, campo) => logs.filter(t => t.datos.registro === tipo).reduce((a, t) => a + (Number(t.datos[campo]) || 0), 0);
    let humedo = suma('cosecha', 'humedoG');
    let seco = suma('secado', 'secoG');
    // Compatibilidad con registros anteriores ("Cosecha / Pesaje")
    if (!humedo && lote.pesoHumedo) humedo = Number(lote.pesoHumedo) || 0;
    if (!seco && lote.pesoSeco) seco = Number(lote.pesoSeco) || 0;
    const descartesLogs = logs.filter(t => t.datos.registro === 'descarte');
    const descartes = descartesLogs.reduce((a, t) => a + (Number(t.datos.g) || 0), 0);
    const porMotivo = {};
    descartesLogs.forEach(t => { const k = t.datos.motivo || 'Otro'; porMotivo[k] = (porMotivo[k] || 0) + (Number(t.datos.g) || 0); });
    const enfrascado = suma('enfrascado', 'gramos');
    const frascos = suma('enfrascado', 'frascos');
    const plantas = Math.max(1, Number(lote.cantidad) || 1);
    const mermaPct = humedo > 0 && seco > 0 ? Math.round(((humedo - seco) / humedo) * 1000) / 10 : null;
    let nota = '';
    if (mermaPct != null) {
      if (mermaPct < 70) nota = 'Merma baja: puede que el secado no haya terminado. Probá doblar un tallo: debe quebrarse.';
      else if (mermaPct > 85) nota = 'Merma alta: el secado pudo ser muy rápido o excesivo. Revisá temperatura y humedad del secadero.';
      else nota = 'Merma dentro de lo esperado (70–85 %).';
    }
    // Por planta (si se registró el número de planta)
    const porPlanta = {};
    logs.forEach(t => {
      const p = t.datos.planta;
      if (!p) return;
      porPlanta[p] = porPlanta[p] || { humedo: 0, seco: 0 };
      if (t.datos.registro === 'cosecha') porPlanta[p].humedo += Number(t.datos.humedoG) || 0;
      if (t.datos.registro === 'secado') porPlanta[p].seco += Number(t.datos.secoG) || 0;
    });
    return {
      humedo, seco, descartes, porMotivo, enfrascado, frascos, mermaPct, nota, porPlanta,
      secoPorPlanta: seco ? Math.round((seco / plantas) * 10) / 10 : null,
      humedoPorPlanta: humedo ? Math.round((humedo / plantas) * 10) / 10 : null
    };
  }

  // ---------- Curado: humedad de frascos ----------
  function estadoCurado(lote, trazabilidad) {
    const ctrl = (trazabilidad || []).filter(t => t.loteId === lote.id && t.datos && t.datos.registro === 'curado')
      .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
    const porFrasco = {};
    ctrl.forEach(t => { const f = t.datos.frasco || 'Frasco'; if (!porFrasco[f]) porFrasco[f] = t; });
    const ultimos = Object.values(porFrasco).map(t => {
      const hr = Number(t.datos.hr);
      let consejo = '';
      if (hr > 70) consejo = 'Muy húmedo: abrí el frasco 30–60 min o sacá las flores a airear; riesgo de moho.';
      else if (hr > 65) consejo = 'Húmedo: abrí el frasco más tiempo (15–30 min) hasta bajar a 58–62 %.';
      else if (hr < 55) consejo = 'Seco: cerrá más tiempo; podés usar un sobre regulador de humedad (58–62 %).';
      else consejo = 'Humedad ideal para curar (55–65 %).';
      return { frasco: t.datos.frasco, hr, aperturaMin: t.datos.aperturaMin, fecha: t.fecha, consejo, alerta: hr > 65 || hr < 55 };
    });
    return { controles: ctrl.length, ultimos };
  }

  // ---------- Vencimientos de stock ----------
  function estadoVencimiento(prod, ahora = Date.now()) {
    if (!prod || !prod.vencimiento) return null;
    const dias = diffDias(prod.vencimiento, hoyStr(ahora));
    if (dias == null) return null;
    return { dias, vencido: dias < 0, porVencer: dias >= 0 && dias <= 30 };
  }

  // ---------- Eventos (para calendario y avisos) ----------
  // Devuelve [{ clave, fecha, titulo, cuerpo, tipo, loteId, url }]
  function eventos(state, ahora = Date.now()) {
    const hoy = hoyStr(ahora);
    const out = [];
    const add = ev => out.push(ev);
    for (const lote of state.lotes || []) {
      if (!lote.ciclo) continue;
      const plan = planCiclo(lote, ahora);
      const actual = plan.find(p => p.estado === 'actual');
      // Cambios de fase estimados (próxima fase)
      const idx = plan.findIndex(p => p.estado === 'actual');
      const prox = idx >= 0 ? plan[idx + 1] : null;
      if (prox && prox.inicio && !prox.inicioReal) {
        add({ clave: `fase:${lote.id}:${prox.k}`, fecha: prox.inicio < hoy ? hoy : prox.inicio, tipo: prox.k === 'cosecha' ? 'cosecha' : 'otro',
              titulo: `${prox.k === 'cosecha' ? '🌾' : '🌱'} ${lote.nombre}: pasar a ${prox.nombre}`,
              cuerpo: prox.inicio < hoy ? `Estaba previsto para el ${prox.inicio}. Registrá el cambio de etapa o ajustá el plan.` : `Según el plan, hoy empieza ${prox.nombre}.`,
              loteId: lote.id, atrasada: prox.inicio < hoy });
        if (prox.k === 'cosecha') {
          const aviso = sumarDias(prox.inicio, -3);
          if (aviso >= hoy) add({ clave: `precosecha:${lote.id}`, fecha: aviso, tipo: 'cosecha', titulo: `🌾 ${lote.nombre}: cosecha en 3 días`,
            cuerpo: 'Revisá tricomas con lupa, cortá el riego con nutrientes (lavado) y prepará el secadero.', loteId: lote.id });
        }
      }
      if (!actual || !actual.inicio) continue;
      const d = actual.diasEnFase;
      if (actual.k === 'secado') {
        [7, 10, 14].forEach(n => {
          const f = sumarDias(actual.inicio, n);
          if (f >= hoy || (n === 7 && d >= 7 && d < 10)) add({ clave: `secado:${lote.id}:${n}`, fecha: f < hoy ? hoy : f, tipo: 'cosecha',
            titulo: `🌬️ ${lote.nombre}: control de secado (día ${n})`,
            cuerpo: 'Doblá un tallo chico: si quiebra, está listo para pesar en seco y pasar a curado.', loteId: lote.id });
        });
      }
      if (actual.k === 'curado') {
        // Primeras 2 semanas: abrir frascos todos los días; después, una vez por semana hasta el día 56
        for (let n = 0; n <= 56; n += (n < 14 ? 1 : 7)) {
          const f = sumarDias(actual.inicio, n);
          if (f < hoy) continue;
          if (diffDias(f, hoy) > 35) break;
          add({ clave: `curado:${lote.id}:${f}`, fecha: f, tipo: 'cosecha',
            titulo: `🫙 ${lote.nombre}: abrir frascos (curado día ${n})`,
            cuerpo: n < 14 ? 'Abrí cada frasco 10–15 min y anotá la humedad del higrómetro (ideal 58–62 %).' : 'Control semanal: abrí unos minutos y anotá la humedad.',
            loteId: lote.id });
        }
      }
    }
    // Curado fuera de rango
    for (const lote of state.lotes || []) {
      const cur = estadoCurado(lote, state.trazabilidad);
      cur.ultimos.filter(u => u.alerta).forEach(u => add({ clave: `hr:${lote.id}:${u.frasco}:${String(u.fecha).slice(0, 10)}`, fecha: hoy, tipo: 'cosecha',
        titulo: `🫙 ${lote.nombre}: frasco ${u.frasco} al ${u.hr}% HR`, cuerpo: u.consejo, loteId: lote.id }));
    }
    // Incidencias abiertas hace más de 3 días
    for (const t of state.trazabilidad || []) {
      if (!t.datos || t.datos.registro !== 'incidencia' || t.datos.estado !== 'abierta') continue;
      const dias = diffDias(hoy, String(t.fecha).slice(0, 10));
      if (dias >= 3) add({ clave: `inc:${t.id}:${Math.floor(dias / 3)}`, fecha: hoy, tipo: 'tratamiento',
        titulo: `⚠️ Incidencia abierta: ${t.datos.categoria || 'incidencia'} (${t.loteNombre})`,
        cuerpo: `Lleva ${dias} días sin resolver. Revisá la planta y registrá cómo se resolvió.`, loteId: t.loteId });
    }
    // Vencimientos de productos
    for (const p of state.productos || []) {
      const v = estadoVencimiento(p, ahora);
      if (!v) continue;
      if (v.vencido) add({ clave: `venc:${p.id}:vencido`, fecha: hoy, tipo: 'otro', titulo: `⛔ Vencido: ${p.nombre}`, cuerpo: `Venció el ${p.vencimiento}. Retiralo o descartalo del stock.`, url: './#stock' });
      else if (v.porVencer) add({ clave: `venc:${p.id}:${v.dias <= 7 ? '7' : '30'}`, fecha: hoy, tipo: 'otro', titulo: `⏳ ${p.nombre} vence en ${v.dias} días`, cuerpo: `Vencimiento: ${p.vencimiento}. Usalo primero.`, url: './#stock' });
    }
    return out;
  }

  // Avisos de hoy no notificados todavía (cada clave una sola vez por día)
  function avisosPorNotificar(state, log, ahora = Date.now()) {
    const hoy = hoyStr(ahora);
    const registro = Object.assign({}, log || {});
    const nuevos = eventos(state, ahora).filter(e => e.fecha <= hoy && registro[e.clave] !== hoy);
    nuevos.forEach(e => { registro[e.clave] = hoy; });
    // Limpiar registros viejos (más de 60 días)
    Object.keys(registro).forEach(k => { if (diffDias(hoy, registro[k]) > 60) delete registro[k]; });
    return { nuevos, registro };
  }

  root.HashishiCiclo = {
    FASES, ETAPAS, POST_COSECHA, duracionesPorTipo, faseDeEtapa, asegurarCiclo, planCiclo,
    balanceMasa, estadoCurado, estadoVencimiento, eventos, avisosPorNotificar,
    hoyStr, sumarDias, diffDias
  };
})(typeof self !== 'undefined' ? self : this);
