/* Hashishi Grow · Asistente de voz y campana de avisos
   - "Hablar": consultas y pedidos por voz o escritos. Lee las respuestas en voz alta (se puede silenciar).
     Entiende lo del cultivo sin internet ni clave; si hay clave de Gemini, las preguntas libres van a la IA.
     Nunca cambia datos solo: propone y espera la confirmación (botón o decir "sí").
   - "Avisos": la campana. Junta lo que hay que atender ahora y el historial de los avisos que ya pasaron. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const VOZ_KEY = 'hashishi_grow_asis_voz', SOLO_KEY = 'hashishi_grow_asis_solo';
  const MAX_HIST = 60;
  const E = { abierto: false, tab: 'hablar', chat: [], propuesta: null, oye: false, parcial: '', pensando: false, dueno: null, rec: null };
  const h = (v) => esc(v == null ? '' : v);
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[¿?¡!"']/g, '').replace(/\s+/g, ' ').trim();
  const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
  const nf = (n) => String(Math.round(n * 10) / 10).replace('.', ',');

  // ==================== Campana: lo que hay que atender ====================
  const sufijo = () => (STORAGE_KEY.includes('__') ? '__' + STORAGE_KEY.split('__')[1] : '');
  const leer = (k, def) => { try { return JSON.parse(localStorage.getItem(k + sufijo()) || 'null') || def; } catch (e) { return def; } };
  const guardar = (k, v) => { try { localStorage.setItem(k + sufijo(), JSON.stringify(v)); } catch (e) {} };
  const HIST_KEY = 'hashishi_grow_avisos', POSP_KEY = 'hashishi_grow_avisos_luego';

  function calcular() {
    if (!activeOperator) return [];
    const out = [], hoy = HashishiCiclo.hoyStr();
    riegoResultados.filter((r) => r.esExterior && (r.nivel === 'alta' || r.nivel === 'media')).forEach((r) => out.push({
      clave: `riego:${r.loteId}:${r.nivel}`, orden: r.nivel === 'alta' ? 0 : 2, tag: r.nivel === 'alta' ? 'Urgente' : 'Pronto', icono: 'droplets',
      titulo: `Regar ${r.loteNombre}`, texto: r.recomendacion, riego: r.loteId,
      accion: { t: 'Ya regué', fn: () => pedirConfirmacion(propuestaRiego([r.loteId], null)) }
    }));
    HashishiCuidados.pendientes(appState).forEach((r) => {
      const l = appState.lotes.find((x) => x.id === r.loteId);
      out.push({ clave: 'rec:' + r.id + r.proximo, orden: 1, tag: r.atrasoDias > 0 ? 'Atrasado' : 'Para hoy', icono: 'alarm-clock', titulo: r.titulo,
        texto: [l ? l.nombre : '', r.atrasoDias > 0 ? `atrasado ${plural(r.atrasoDias, 'día', 'días')}` : `hoy a las ${r.hora}`, r.notas].filter(Boolean).join(' · '),
        accion: { t: 'Hecho', fn: () => completarRecordatorio(r.id) } });
    });
    HashishiCiclo.eventos(appState).filter((e) => e.fecha <= hoy).forEach((e) => out.push({
      clave: 'ciclo:' + e.clave, orden: /^(inc|hr|venc)/.test(e.clave) ? 1 : 3, tag: /^(inc|hr|venc)/.test(e.clave) ? 'Atención' : 'Ciclo', icono: e.loteId ? 'sprout' : 'package',
      titulo: e.titulo.replace(/^[^\p{L}\d]+/u, ''), texto: e.cuerpo,
      accion: e.loteId ? { t: 'Ver planta', fn: () => { cerrar(); openLoteDetail(e.loteId, 'ciclo'); } } : { t: 'Ver stock', fn: () => { cerrar(); switchTab('stock'); } }
    }));
    appState.productos.filter((p) => Number(p.minimo) > 0 && Number(p.stock) <= Number(p.minimo)).forEach((p) => out.push({
      clave: `stock:${p.id}:${p.stock}`, orden: 3, tag: 'Stock', icono: 'package', titulo: `Queda poco: ${p.nombre}`, texto: `Hay ${p.stock} ${p.unidad} y el mínimo es ${p.minimo}.`,
      accion: { t: 'Ver stock', fn: () => { cerrar(); switchTab('stock'); } }
    }));
    const luego = leer(POSP_KEY, {}), ahora = Date.now();
    return out.filter((a) => !(luego[a.clave] > ahora)).sort((a, b) => a.orden - b.orden);
  }
  function posponer(clave, horas = 4) {
    const l = leer(POSP_KEY, {}), ahora = Date.now();
    Object.keys(l).forEach((k) => { if (l[k] < ahora) delete l[k]; });
    l[clave] = ahora + horas * 3600e3;
    guardar(POSP_KEY, l);
  }
  // Historial: todo aviso que pasa por pantalla queda acá para verlo después
  function registrar(texto, tipo) {
    if (!activeOperator) return;
    const l = leer(HIST_KEY, []);
    l.unshift({ ts: Date.now(), texto: String(texto).slice(0, 300), tipo, nuevo: !(E.abierto && E.tab === 'avisos') });
    guardar(HIST_KEY, l.slice(0, MAX_HIST));
    pintarCampana();
  }
  function pintarCampana(pulso) {
    const b = $('campana-num'); if (!b) return;
    const L = calcular(), n = L.length, urg = L.some((a) => a.orden === 0);
    const nuevos = leer(HIST_KEY, []).some((x) => x.nuevo);
    b.textContent = n > 9 ? '9+' : (n || '');
    b.className = 'absolute -top-1.5 -right-1.5 rounded-full text-[10px] font-bold leading-none flex items-center justify-center ' +
      (n ? `min-w-[1.15rem] h-[1.15rem] px-1 ${urg ? 'campana-urgente' : 'campana-normal'}` : nuevos ? 'w-2.5 h-2.5 campana-normal' : 'hidden');
    $('btn-campana').setAttribute('aria-label', n ? `Avisos: ${n} para atender` : 'Avisos');
    if (pulso) { const c = $('btn-campana'); c.classList.remove('campana-pulso'); void c.offsetWidth; c.classList.add('campana-pulso'); }
  }
  // Riego, ciclo y recordatorios nuevos: van directo a la campana, sin tapar la pantalla
  function avisoSistema() {
    pintarCampana(true);
    const u = calcular().filter((a) => a.orden === 0);
    if (u.length && localStorage.getItem(SOLO_KEY) === '1' && !E.oye && document.visibilityState === 'visible') decir(u.length === 1 ? `Hay un aviso urgente. ${u[0].titulo}.` : `Hay ${u.length} avisos urgentes.`, null, true);
    if (E.abierto && E.tab === 'avisos') pintar(); }

  // ==================== Voz ====================
  const conVoz = () => localStorage.getItem(VOZ_KEY) !== '0';
  const SR = () => window.SpeechRecognition || window.webkitSpeechRecognition;
  function hablado(t) {
    return String(t).replace(/\*+/g, '').replace(/[\p{Extended_Pictographic}\uFE0F]/gu, '').replace(/~\s*(\d)/g, 'unos $1')
      .replace(/(\d)\.(\d)/g, '$1,$2').replace(/(\d)\s*L\b/g, '$1 litros').replace(/\b1 litros/g, '1 litro').replace(/°C/g, ' grados').replace(/\bmm\b/g, 'milímetros')
      .replace(/%\s*HR|\bHR\b/g, ' de humedad').replace(/\s*[•·—–]\s*/g, ', ').replace(/\n+/g, '. ').replace(/([.:,])\s*[,.]+/g, '$1').trim();
  }
  function callar() { try { speechSynthesis.cancel(); } catch (e) {} }
  function decir(t, alTerminar, siempre) {
    if ((!conVoz() && !siempre) || !('speechSynthesis' in window)) return;
    callar();
    const voces = speechSynthesis.getVoices();
    const voz = voces.find((v) => /es[-_]AR/i.test(v.lang)) || voces.find((v) => /es[-_](419|US|MX|UY|CL)/i.test(v.lang)) || voces.find((v) => /^es/i.test(v.lang));
    const partes = (hablado(t).slice(0, 700).match(/[^.!?]+[.!?]*/g) || []).map((x) => x.trim()).filter(Boolean);
    partes.forEach((p, i) => {
      const u = new SpeechSynthesisUtterance(p);
      u.lang = 'es-AR'; if (voz) u.voice = voz; u.rate = 1.04;
      if (i === partes.length - 1 && alTerminar) u.onend = alTerminar;
      speechSynthesis.speak(u);
    });
  }
  // auto: volvió a escuchar solo después de una pregunta; si no se habla, se queda callado. mantener: Alt + V apretado.
  function escuchar(auto, mantener) {
    if (E.oye) { try { E.rec.stop(); } catch (e) {} return; }
    const C = SR();
    if (!C) { aviso('Este navegador no reconoce la voz. En Chrome sí funciona; mientras tanto podés escribir.'); return; }
    callar();
    const r = E.rec = new C();
    let versiones = [], fallo = null;
    r.lang = 'es-AR'; r.interimResults = true; r.continuous = !!mantener; r.maxAlternatives = 5;
    r.onresult = (ev) => {
      const R = Array.from(ev.results), texto = R.map((x) => x[0].transcript).join(' ').trim();
      versiones = R.length === 1 ? Array.from(R[0]).map((y) => String(y.transcript).trim()).filter(Boolean) : [texto];
      E.parcial = texto; const p = $('asis-parcial'); if (p) p.textContent = texto;
    };
    r.onerror = (ev) => { fallo = ev.error || 'error'; };
    r.onend = () => {
      if (E.rec !== r) return;
      E.oye = false; E.parcial = ''; E.rec = null; E.mantiene = false;
      if (versiones.length) { preguntar(elegirVersion(versiones), true); return; }
      pintar();
      if (!E.abierto || fallo === 'aborted' || (auto && (!fallo || fallo === 'no-speech'))) return;
      if (fallo && fallo !== 'no-speech') { diagnostico(fallo).then(aviso); return; }
      const m = 'No te escuché bien. ¿Me lo repetís?'; aviso(m); decir(m);
    };
    try { r.start(); E.oye = true; E.parcial = ''; E.mantiene = !!mantener; } catch (e) { E.oye = false; E.rec = null; aviso('No pude encender el micrófono. Podés escribir.'); }
    pintar();
  }
  function cortarEscucha() { const r = E.rec; E.rec = null; E.oye = false; E.parcial = ''; if (r) { try { r.abort(); } catch (e) {} } }

  // ==================== Entender ====================
  const NUM = { medio: 0.5, un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, doce: 12, quince: 15, veinte: 20 };
  const N = '(\\d+(?:[.,]\\d+)?|' + Object.keys(NUM).join('|') + ')';
  const aNum = (x) => (NUM[x] != null ? NUM[x] : parseFloat(String(x).replace(',', '.')));
  // «treinta y seis» → 36, «veintidós» → 22. «un» y «una» sueltos quedan como palabra.
  const UNI = { dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19, veinte: 20, veintiun: 21, veintiuno: 21, veintiuna: 21, veintidos: 22, veintitres: 23, veinticuatro: 24, veinticinco: 25, veintiseis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29 };
  const DEC = { treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90 };
  function numeros(q) {
    return q.replace(new RegExp(`\\b(${Object.keys(DEC).join('|')})(?: y (un|uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve))?\\b`, 'g'), (m, d, u) => DEC[d] + (u ? UNI[u] || 1 : 0))
      .replace(new RegExp(`\\b(${Object.keys(UNI).join('|')})\\b`, 'g'), (m) => UNI[m])
      .replace(/\b(\d+|un|una?) (litros?) y medio\b/g, (m, n, l) => `${(/^u/.test(n) ? 1 : +n) + 0.5} ${l}`).replace(/\bmedio litro\b/g, '0.5 litros')
      .replace(/\b(\d+) (?:coma|punto) (\d+)\b/g, '$1.$2');
  }
  const pegado = (s) => norm(s).replace(/\b(primer|primero|1ro|1er)\b/g, '1').replace(/\b(segundo|2do)\b/g, '2').replace(/\b(tercer|tercero|3ro)\b/g, '3').replace(/\b(cuarto|4to)\b/g, '4').replace(/\b(quinto|5to)\b/g, '5').replace(/[^a-z0-9]/g, '');
  function distancia(a, b) {
    let f = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) { const g = [i]; for (let j = 1; j <= b.length; j++) g[j] = Math.min(f[j] + 1, g[j - 1] + 1, f[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); f = g; }
    return f[b.length];
  }
  // Busca nombres de plantas aunque el dictado los escriba parecido ("florida gas pack" → Florida Gaspack)
  function buscarLotes(q) {
    const pal = norm(q).split(' '), out = [];
    appState.lotes.forEach((l) => {
      if (norm(q).includes(norm(l.id))) { out.push({ l, p: 0, n: 99 }); return; }
      const n = pegado(l.nombre); if (n.length < 3) { if (pal.includes(norm(l.nombre))) out.push({ l, p: 0, n: n.length }); return; }
      let mejor = 1;
      for (let i = 0; i < pal.length; i++) for (let j = i + 1; j <= Math.min(pal.length, i + 6); j++) {
        const v = pegado(pal.slice(i, j).join(' '));
        if (Math.abs(v.length - n.length) > Math.max(1, n.length * 0.3)) continue;
        mejor = Math.min(mejor, distancia(v, n) / n.length);
      }
      if (mejor <= (n.length < 6 ? 0.17 : 0.25)) out.push({ l, p: mejor, n: n.length });
    });
    if (out.length) return out.sort((a, b) => a.p - b.p).map((x) => x.l);
    // Si no, por una palabra propia de una sola planta ("la boss")
    const cuenta = {};
    appState.lotes.forEach((l) => new Set(norm(l.nombre).split(' ')).forEach((w) => { if (w.length >= 4) (cuenta[w] = cuenta[w] || []).push(l); }));
    const w = pal.find((x) => cuenta[x] && cuenta[x].length === 1);
    return w ? cuenta[w] : [];
  }

  const riegoDe = (id) => riegoResultados.find((r) => r.loteId === id);
  function propuestaRiego(ids, litros) {
    const items = ids.map((id) => { const l = appState.lotes.find((x) => x.id === id), r = riegoDe(id); return l && { l, litros: litros != null ? litros : (r && r.litrosTotales) || null }; }).filter(Boolean);
    const uno = items.length === 1;
    return {
      t: uno ? `¿Registro el riego de **${items[0].l.nombre}**${items[0].litros ? ` con **${nf(items[0].litros)} L**` : ''}?`
        : `¿Registro el riego de estas ${items.length} plantas?\n${items.map((x) => `• **${x.l.nombre}**${x.litros ? `: ${nf(x.litros)} L` : ''}`).join('\n')}`,
      voz: uno ? null : `¿Registro el riego de ${items.length} plantas?`,
      editable: uno ? items[0].litros || '' : null,
      hacer(v) {
        if (uno && v != null) items[0].litros = v > 0 ? v : null;
        items.forEach(({ l, litros: lt }) => appState.trazabilidad.unshift({
          id: newLogId(), fecha: getFormattedNow(), loteId: l.id, loteNombre: l.nombre, tipo: 'Riego / Nutrición', detalle: lt ? `Riego ${lt} L` : 'Riego registrado',
          esRiego: true, litros: lt, insumoId: null, insumoNombre: null, cantidadInsumo: 0, unidadInsumo: '', origenRegistro: 'Asistente'
        }));
        saveState(uno ? `riego en ${items[0].l.nombre}` : `riego de ${items.length} plantas`);
        return uno ? `Listo, registré el riego de ${items[0].l.nombre}.` : `Listo, registré el riego de ${items.length} plantas.`;
      }
    };
  }

  const DIAS = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
  function propuestaRecordatorio(orig, q, lote) {
    const C = HashishiCuidados, hoy = C.hoyStr();
    let fecha = hoy, m, resto = ' ' + q + ' ';
    const saca = (re) => { const x = resto.match(re); if (x) resto = resto.replace(re, ' '); return x; };
    saca(/\b(recorda(me|r)?|recordatorio|haceme acordar|hace acordar|agenda(me|r)?|avisame|acordate)\b/);
    let cada = null;
    if ((m = saca(new RegExp(`\\bcada ${N} (dia|semana)s?\\b`)))) cada = aNum(m[1]) * (m[2] === 'semana' ? 7 : 1);
    else if (saca(/\btodos los dias\b/)) cada = 1; else if (saca(/\bcada dia\b/)) cada = 1; else if (saca(/\b(cada semana|todas las semanas)\b/)) cada = 7;
    let hora = null;
    if ((m = saca(new RegExp(`\\ba las? ${N}(?::(\\d{2})| (y media|y cuarto|menos cuarto|y \\d{1,2}))?(?: (?:hs?|horas))?(?: (?:de|por) la (manana|tarde|noche))?\\b`)))) {
      let hh = Math.floor(aNum(m[1])), mm = m[2] ? +m[2] : !m[3] ? 0 : m[3] === 'y media' ? 30 : m[3] === 'y cuarto' ? 15 : m[3] === 'menos cuarto' ? -15 : +m[3].slice(2);
      if (/tarde|noche/.test(m[4] || '') && hh < 12) hh += 12;
      const tot = hh * 60 + mm; if (tot >= 0 && tot < 1440) hora = `${String(Math.floor(tot / 60)).padStart(2, '0')}:${String(tot % 60).padStart(2, '0')}`;
    }
    const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
    if ((m = saca(new RegExp(`\\b(?:el )?(?:dia )?(\\d{1,2}) de (${MESES.join('|')})\\b`)))) {
      const d = new Date(), y = d.getFullYear(), f = (a) => `${a}-${String(MESES.indexOf(m[2]) + 1).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`;
      fecha = f(y) < hoy ? f(y + 1) : f(y);
    } else if (saca(/\bpasado manana\b/)) fecha = C.sumarDias(hoy, 2);
    else if (saca(/\bmanana( a la manana)?\b/)) fecha = C.sumarDias(hoy, 1);
    else if ((m = saca(new RegExp(`\\b(?:en|dentro de) ${N} (dia|semana)s?\\b`)))) fecha = C.sumarDias(hoy, Math.round(aNum(m[1]) * (m[2] === 'semana' ? 7 : 1)));
    else if ((m = saca(new RegExp(`\\b(?:el |este |proximo )*(${DIAS.join('|')})\\b`)))) { const d = (DIAS.indexOf(m[1]) - new Date().getDay() + 7) % 7 || 7; fecha = C.sumarDias(hoy, d); }
    saca(/\bhoy\b/);
    const tipo = /\breg(ar|ue|o)|riego/.test(q) ? 'riego' : /fertili|nutri|abon/.test(q) ? 'fertilizar' : /plaga|revis|hoja/.test(q) ? 'inspeccion' : /pod|defolia|entren/.test(q) ? 'poda'
      : /trasplant/.test(q) ? 'trasplante' : /\bph\b|\bec\b|medir/.test(q) ? 'medicion' : /neem|jabon|trat|fumig/.test(q) ? 'tratamiento' : /cosech|curad|frasco/.test(q) ? 'cosecha' : 'otro';
    let titulo = resto.replace(/\s+/g, ' ').trim().replace(/^((un|que|de|a|para|y)\s+)+/, '').replace(/\s+(el|la|a|de|para|y)$/, '');
    // Recuperar las tildes y mayúsculas de como se dijo
    const mapa = {}; orig.replace(/[¿?¡!"',.]/g, '').split(/\s+/).forEach((w) => { if (!mapa[norm(w)]) mapa[norm(w)] = w; });
    titulo = titulo.split(' ').map((w) => mapa[w] || w).join(' ') || C.TIPOS[tipo].etiqueta;
    titulo = titulo.charAt(0).toUpperCase() + titulo.slice(1);
    const cuando = fecha === hoy ? 'hoy' : fecha === C.sumarDias(hoy, 1) ? 'mañana' : `el ${fmtFecha(fecha)}`;
    return { t: `¿Creo el recordatorio **${titulo}** para **${cuando} a las ${hora || '09:00'}**${cada ? `, cada ${plural(cada, 'día', 'días')}` : ''}?`,
      hacer() { appState.recordatorios.push(C.crearRecordatorio({ tipo, titulo, loteId: lote ? lote.id : null, proximo: fecha, hora: hora || '09:00', intervaloDias: cada })); saveState(`nuevo recordatorio ${titulo}`); return `Listo, te lo recuerdo ${cuando}.`; } };
  }

  function propuestaNota(orig, lote) {
    let txt = orig.includes(':') ? orig.split(':').slice(1).join(':').trim() : orig.replace(/^\s*(anot[aá](me|r)?|apunt[aá](r)?|registr[aá](r)?|agreg[aá](r)?|nota)\s*(una nota|nota|que)?\s*/i, '').trim();
    const n = lote.nombre.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    txt = txt.replace(new RegExp(`\\s*\\b(en|para|de|a)?\\s*(la|el)?\\s*${n}\\s*(que)?\\s*`, 'i'), ' ').trim() || orig;
    txt = txt.charAt(0).toUpperCase() + txt.slice(1);
    return { t: `¿Anoto en **${lote.nombre}**: «${txt}»?`, hacer() { appState.trazabilidad.unshift(nuevoRegistro(lote, 'Nota', txt, { registro: 'nota' }, null, { origenRegistro: 'Asistente' })); saveState(`nota en ${lote.nombre}`); return `Anotado en ${lote.nombre}.`; } };
  }

  function fichaLote(l) {
    const plan = HashishiCiclo.planCiclo(l), act = plan.find((p) => p.estado === 'actual'), cos = plan.find((p) => p.k === 'cosecha'), r = riegoDe(l.id);
    const ult = appState.trazabilidad.find((t) => t.loteId === l.id && (t.esRiego || /^Riego/.test(t.tipo))), inc = incidenciasAbiertas(l.id);
    return [`**${l.nombre}**: ${act ? `${act.nombre.toLowerCase()}, día ${act.diasEnFase}${act.dias ? ` de ${act.dias}` : ''}` : l.etapa}.`,
      act && ['germinacion', 'vegetativo', 'floracion'].includes(act.k) && cos && cos.diasParaInicio > 0 ? `Cosecha estimada en ${plural(cos.diasParaInicio, 'día', 'días')}, el ${fmtFecha(cos.inicio)}.` : '',
      ult ? `Último riego: ${haceCuanto(ult.fecha)}.` : 'Todavía no tiene riegos registrados.',
      r && r.esExterior && r.recomendacion ? r.recomendacion : '',
      inc.length ? `Tiene ${plural(inc.length, 'incidencia abierta', 'incidencias abiertas')}: ${inc.map((t) => t.datos.categoria).join(', ')}.` : ''].filter(Boolean).join('\n');
  }
  function haceCuanto(f) { const d = HashishiCiclo.diffDias(HashishiCiclo.hoyStr(), String(f).slice(0, 10)); return d <= 0 ? 'hoy' : d === 1 ? 'ayer' : `hace ${d} días`; }
  function resumenAvisos() {
    const L = calcular();
    if (!L.length) return { m: 'Está todo al día: no hay nada pendiente.' };
    const u = L.filter((a) => a.orden === 0), o = L.filter((a) => a.orden !== 0);
    return { m: `Tenés ${plural(L.length, 'aviso', 'avisos')}.${u.length ? `\nHay que regar hoy: ${u.map((a) => `**${a.titulo.replace(/^Regar /, '')}**`).join(', ')}.` : ''}${o.length ? '\n' + o.slice(0, 5).map((a) => `• ${a.titulo}`).join('\n') + (o.length > 5 ? `\n• y ${o.length - 5} más` : '') : ''}`,
      b: [{ t: 'Ver avisos', fn: () => ver('avisos') }].concat(u.length > 1 ? [{ t: 'Ya las regué', fn: () => pedirConfirmacion(propuestaRiego(u.map((a) => a.riego), null)) }] : []) };
  }
  const RUTAS = [[/calendario|recordatorio|tarea/, 'cuidados', 'las tareas'], [/stock|insumo|inventario/, 'stock', 'el stock'], [/bitacora|historial|trazabilidad/, 'trazabilidad', 'la bitácora'], [/auditoria/, 'auditoria', 'la auditoría'],
    [/clima|riego/, 'riego', 'clima y riego'], [/diagnostic/, 'diagnostico', 'el diagnóstico'], [/identific/, 'identificar', 'identificar plantas'], [/guia/, 'guia', 'la guía'], [/planta|sala/, 'cultivos', 'tus plantas'], [/panel|inicio/, 'dashboard', 'el panel']];

  // Devuelve { m, b } (respuesta), { p } (propuesta) o null (va a la IA)
  function reglas(orig) {
    const q0 = norm(orig).replace(/[,.;:](?=\s|$)/g, ''), L = buscarLotes(q0), l = L[0], q = numeros(q0);
    if (/^(ayuda|que (podes|sabes) hacer|que te puedo (pedir|preguntar)|como te uso)\b/.test(q)) return { m: 'Podés preguntarme:\n• Qué tengo para hoy, qué hay que regar o si va a llover\n• Cómo viene una planta o cuánto falta para la cosecha\n• Qué queda en el stock\nY pedirme:\n• Regué la ' + ((appState.lotes[0] || {}).nombre || 'planta 1') + ' con 5 litros\n• Anotá en una planta: lo que viste\n• Recordame algo en 3 días a las 6 de la tarde\n• Deshacé lo último, o abrí el stock' };
    if (/^(repeti|repetime|repetilo|que dijiste|no te (escuche|entendi))\b/.test(q)) { const u = E.chat.filter((x) => !x.u).pop(); return { m: u ? u.m : 'Todavía no dije nada.' }; }
    if (/^(deshace|deshacer|deshaz|volve atras)\b/.test(q)) {
      const u = undoStack[undoStack.length - 1];
      return u ? { p: { t: `¿Deshago **${u.label}**?`, hacer() { undoLast(); return 'Listo, deshecho.'; } } } : { m: 'No hay cambios para deshacer.' };
    }
    if (/\b(recorda(me|r)?|recordatorio nuevo|haceme acordar|agendame|agenda)\b/.test(q) && !/^(que|cuales|ver|mostra)/.test(q)) return { p: propuestaRecordatorio(orig, q, l) };
    if (/\b(ya )?(regue|regamos|registra(r)? (el |un )?riego|le puse agua|les puse agua)\b/.test(q) && !/^(cuando|cuanto|que|cuales)\b/.test(q)) {
      const m = q.match(new RegExp(`\\b${N} (?:litros?|l|lts?)\\b`)), litros = m ? aNum(m[1]) : null;
      const ext = riegoResultados.filter((r) => r.esExterior && r.nivel !== 'na');
      const ids = /\b(todas|todo|todos)\b/.test(q) ? (/urgent/.test(q) ? ext.filter((r) => r.nivel === 'alta') : ext).map((r) => r.loteId) : L.map((x) => x.id);
      if (!ids.length) return { m: '¿Qué planta regaste? También podés decir «todas».', sigue: (t) => reglas(`regué ${t}${litros != null && !/litro/.test(t) ? ` con ${litros} litros` : ''}`) };
      return { p: propuestaRiego(ids, litros) };
    }
    if (/^(anota|anotame|anotar|apunta|nota|registra)\b/.test(q)) return l ? { p: propuestaNota(orig, l) } : { m: '¿En qué planta lo anoto?', sigue: (t) => { const x = buscarLotes(t)[0]; return x ? { p: propuestaNota(orig, x) } : { m: 'No encontré esa planta. No anoté nada.' }; } };
    if (/\b(agrega|agregar|carga|cargar|nueva)\b.*\bplantas?\b/.test(q)) { setTimeout(() => { cerrar(); openNewLoteModal(); }, 500); return { m: 'Abro el formulario para agregar plantas.' }; }
    if (/^(abri|abrir|anda|ir|llevame|mostrame|mostra|ver)\b/.test(q)) {
      if (/aviso|notifica|campana/.test(q)) { setTimeout(() => ver('avisos'), 300); return { m: 'Te muestro los avisos.' }; }
      if (l) { setTimeout(() => { cerrar(); openLoteDetail(l.id); }, 400); return { m: `Abro la ficha de ${l.nombre}.` }; }
      const r = RUTAS.find((x) => x[0].test(q)); if (r) { setTimeout(() => { cerrar(); switchTab(r[1]); }, 400); return { m: `Abro ${r[2]}.` }; }
    }
    const abierta = /\b(por que|como (curo|trato|soluciono|combato|hago|puedo)|conviene|deberia|que le pasa|amarill|mancha|plaga|hongo|arana|trips|carencia|exceso)\b/.test(q);
    if (abierta) return null;
    if (l && L.length === 1) return { m: fichaLote(l), b: [{ t: 'Abrir ficha', fn: () => { cerrar(); openLoteDetail(l.id); } }] };
    if (L.length > 1) return { m: L.slice(0, 4).map(fichaLote).join('\n\n') };
    if (/\b(cosech\w*|floracion|flora|cuanto (falta|les falta))\b/.test(q) && appState.lotes.length) {
      const f = appState.lotes.map((x) => { const pl = HashishiCiclo.planCiclo(x), a = pl.find((p) => p.estado === 'actual'), c = pl.find((p) => p.k === 'cosecha'); return { x, a, d: c && c.diasParaInicio }; })
        .filter((z) => z.a && ['germinacion', 'vegetativo', 'floracion'].includes(z.a.k)).sort((a, b) => (a.d ?? 999) - (b.d ?? 999));
      if (f.length) return { m: f.slice(0, 10).map((z) => `• **${z.x.nombre}**: ${z.a.nombre.toLowerCase()}, día ${z.a.diasEnFase}${z.d > 0 ? `. Cosecha en ${plural(z.d, 'día', 'días')}` : z.d != null ? '. Ya está en fecha de cosecha' : ''}`).join('\n') };
    }
    if (/\b(regar|riego|riegan|agua|sed)\b/.test(q)) {
      const e = riegoResultados.filter((r) => r.esExterior && r.nivel !== 'na'), u = e.filter((r) => r.nivel === 'alta'), p = e.filter((r) => r.nivel === 'media');
      if (e.length) return { m: (u.length ? `Hoy hay que regar:\n${u.map((r) => `• **${r.loteNombre}**${r.litrosTotales ? `: ${nf(r.litrosTotales)} L` : ''}`).join('\n')}` : 'Hoy no hay riegos urgentes.') + (p.length ? `\nPronto: ${p.map((r) => r.loteNombre).join(', ')}.` : '') + (e.length - u.length - p.length > 0 ? `\nLas otras ${e.length - u.length - p.length} pueden esperar.` : ''),
        b: u.length ? [{ t: u.length > 1 ? 'Ya las regué' : 'Ya la regué', fn: () => pedirConfirmacion(propuestaRiego(u.map((r) => r.loteId), null)) }] : [] };
    }
    if (/\b(clima|lluvia|llueve|llover|calor|frio|viento|helada|pronostico|temperatura|humedad|sol|luz)\b/.test(q)) {
      const c = appState.salas.filter((s) => s.tipoEspacio === 'exterior' && s.lat != null).map((s) => {
        const w = weatherByKey[HashishiRiego.locationKey(s.lat, s.lon)]; if (!w) return null;
        const d = HashishiRiego.pronosticoDiario(w), man = /manana/.test(q), x = d[man ? 1 : 0], a = HashishiRiego.resumenActual(w), luz = HashishiRiego.luzSolar(w);
        return x && `**${s.nombre}**: ${man ? 'mañana' : 'hoy'} ${x.estado.toLowerCase()}, entre ${Math.round(x.tmin)} y ${Math.round(x.tmax)}°C. Lluvia ${x.lluvia} mm, ${x.probLluvia}% de probabilidad.${!man && a ? ` Ahora hay ${Math.round(a.temp)}°C y ${a.humedad}% de humedad.` : ''}${/\b(luz|sol)\b/.test(q) && luz ? ` Tenés ${luz.textoLuz} de luz.` : ''}`;
      }).filter(Boolean);
      if (c.length) return { m: c.join('\n') };
    }
    if (/\b(stock|insumos?|queda|quedan|falta comprar|comprar)\b/.test(q)) {
      const P = appState.productos.filter((p) => norm(p.nombre).split(' ').some((w) => w.length > 3 && q.includes(w)));
      if (P.length) return { m: P.slice(0, 6).map((p) => `**${p.nombre}**: ${p.stock} ${p.unidad}.`).join('\n') };
      const b = appState.productos.filter((p) => Number(p.stock) <= Number(p.minimo));
      return { m: !appState.productos.length ? 'Todavía no cargaste productos en el stock.' : b.length ? `Queda poco de:\n${b.map((p) => `• **${p.nombre}**: ${p.stock} ${p.unidad}`).join('\n')}` : 'El stock está bien: nada por debajo del mínimo.' };
    }
    if (/\b(avisos?|notificacion\w*|pendientes?|tareas?|novedades|resumen|que (tengo|hay) (que|para)|como (estan|vienen|andan|viene|va))\b/.test(q)) return resumenAvisos();
    if (/^(hola|buenas|buen dia|buenas tardes|buenas noches|gracias)\b/.test(q)) return /gracias/.test(q) ? { m: 'De nada.' } : resumenAvisos();
    return null;
  }

  // El dictado da varias versiones: se queda con la que nombra una planta o un pedido conocido
  const PEDIDO = /\b(regu\w+|regar|riego|anota\w*|recorda\w*|avisos?|cosecha|clima|lluvia|llov\w+|stock|deshac\w+|abri\w*|mostra\w*|floracion|planta\w*|si|no|confirma\w*|cancela\w*|hoy|ayuda)\b/;
  function elegirVersion(V) {
    const nota = (t) => (buscarLotes(t).length ? 2 : 0) + (PEDIDO.test(norm(t)) ? 1 : 0);
    return V.slice().sort((a, b) => nota(b) - nota(a))[0];
  }
  // Por qué no anda el micrófono, en palabras (permiso, servicio de voz, app equivocada, ocupado)
  async function diagnostico(err) {
    const u = navigator.userAgent, ios = /iPhone|iPad|iPod/.test(u) || (/Macintosh/.test(u) && navigator.maxTouchPoints > 1), and = /Android/i.test(u);
    if (/; wv\)|FBAN|FBAV|FB_IAB|Instagram|WhatsApp|GSA\//.test(u)) return `Estás dentro de otra aplicación y ahí no funciona la voz. Abrí la página en ${ios ? 'Safari' : 'Chrome'}.`;
    if (err === 'network') return 'El servicio de voz no respondió. Revisá internet y probá de nuevo.';
    let mic = '';
    if (err !== 'audio-capture') try { const x = await navigator.mediaDevices.getUserMedia({ audio: true }); x.getTracks().forEach((t) => t.stop()); mic = 'ok'; } catch (e) { mic = (e && e.name) || 'error'; }
    if (err === 'audio-capture' || /NotReadable|NotFound|Abort/.test(mic)) return 'Otra aplicación está usando el micrófono, o no hay uno conectado. Cerrá llamadas y grabadores y probá de nuevo.';
    if (mic !== 'ok') return `El micrófono está bloqueado para esta página. ${ios ? 'En el iPhone: Ajustes, Apps, Safari, Micrófono, Permitir.' : 'Tocá el ícono a la izquierda de la dirección, Permisos, Micrófono, Permitir.'} Después recargá la página.`;
    if (/SamsungBrowser|Firefox|FxiOS/.test(u)) return 'Este navegador no reconoce la voz. Abrí la página en Chrome.';
    if (ios) return 'El permiso está bien, pero el iPhone no dio la voz. Activá el dictado en Ajustes, General, Teclado, y abrí la página en Safari.';
    if (and) return 'Falta el permiso del servicio de voz del teléfono: Ajustes, Aplicaciones, Google, Permisos, Micrófono, Permitir.';
    return 'El permiso está bien, pero este navegador no dio la voz. Usá Chrome o Edge.';
  }

  // ==================== Conversación ====================
  function push(x) { E.chat.push(x); if (E.chat.length > 40) E.chat.shift(); }
  function aviso(m) { push({ m }); pintar(); }
  function pedirConfirmacion(p, voz) {
    E.propuesta = p; E.tab = 'hablar'; push({ m: p.t, p });
    if (!E.abierto) abrir('hablar'); else pintar();
    if (voz) decir(p.voz || p.t, () => { if (E.abierto && E.propuesta === p && !E.oye) escuchar(true); });
  }
  function resolver(ok, voz) {
    const p = E.propuesta; if (!p) return;
    let v = null; const inp = $('asis-litros');
    if (inp) { v = parseFloat(inp.value.replace(',', '.')); if (Number.isNaN(v)) v = 0; }
    E.propuesta = null;
    let m = 'Bueno, no cambié nada.';
    if (ok) { try { m = p.hacer(v); } catch (e) { console.warn(e); m = 'No pude hacerlo. Probá desde la pantalla.'; } }
    push({ m, b: ok && undoStack.length && m !== 'Listo, deshecho.' ? [{ t: 'Deshacer', fn: () => { undoLast(); aviso('Listo, deshecho.'); } }] : [] });
    pintar(); if (voz) decir(m);
  }
  async function preguntar(texto, voz) {
    push({ u: 1, m: texto }); E.tab = 'hablar';
    const q = norm(texto);
    if (E.propuesta) {
      if (/^(si|dale|ok|okey|confirma\w*|hacelo|listo|correcto|perfecto|claro)\b/.test(q)) return resolver(true, voz);
      if (/^(no|cancela\w*|deja|dejalo|mejor no)\b/.test(q)) return resolver(false, voz);
      E.propuesta = null;
    }
    let r = null;
    const sigue = E.sigue; E.sigue = null;
    if (sigue && /^(no|nada|cancela\w*|dejalo|ninguna)\b/.test(q)) { push({ m: 'Bueno, no cambié nada.' }); pintar(); if (voz) decir('Bueno, no cambié nada.'); return; }
    try { r = (sigue && sigue(texto)) || reglas(texto); } catch (e) { console.warn('Asistente', e); }
    if (r && r.p) return pedirConfirmacion(r.p, voz);
    if (!r) {
      if (getGeminiApiKey()) {
        E.pensando = true; pintar();
        try { r = { m: await queryGeminiAssistant(texto + (voz ? '\n\n(Respondé en no más de 4 oraciones cortas, sin listas: se va a leer en voz alta.)' : '\n\n(Respondé breve.)')) }; }
        catch (e) { r = { m: navigator.onLine === false ? 'Sin internet no puedo consultar a la IA. Sí puedo decirte cómo están tus plantas, el riego y los avisos.' : generateSmartLocalFallback(texto) }; }
        E.pensando = false;
      } else {
        const g = generateSmartLocalFallback(texto);
        r = /^Analicé el estado/.test(g) ? { m: 'Eso todavía no lo sé responder. Puedo contarte cómo están tus plantas, qué regar, el clima, el stock y los avisos. También registrar riegos, notas y recordatorios.\nPara preguntas libres hay que conectar la IA con una clave gratuita de Gemini.', b: [{ t: 'Conectar IA', fn: () => configureGeminiKey() }] } : { m: g };
      }
    }
    push(r); E.sigue = r.sigue || null; pintar();
    if (voz) decir(r.m, r.sigue ? () => { if (E.abierto && E.sigue === r.sigue && !E.oye) escuchar(true); } : null);
  }

  // ==================== Ventana ====================
  const EJEMPLOS = ['¿Qué tengo para hoy?', '¿Qué hay que regar?', '¿Cuánto falta para la cosecha?', '¿Va a llover mañana?', '¿Qué podés hacer?'];
  function abrir(tab, oir) {
    if (!activeOperator) return;
    const quien = STORAGE_KEY + activeOperator;
    if (E.dueno !== quien) { E.dueno = quien; E.chat = []; E.propuesta = null; E.sigue = null; }
    E.abierto = true; E.tab = tab || 'hablar';
    if (window.cerrarMenuMovil) cerrarMenuMovil();
    pintar();
    if (E.tab === 'avisos') marcarLeidos();
    if (oir) escuchar();
  }
  function ver(tab) { E.tab = tab; if (tab === 'avisos') { cortarEscucha(); callar(); } pintar(); if (tab === 'avisos') marcarLeidos(); }
  function cerrar() { E.abierto = false; cortarEscucha(); callar(); const p = $('asistente-panel'); if (p) p.classList.add('hidden'); }
  function marcarLeidos() { const l = leer(HIST_KEY, []); if (l.some((x) => x.nuevo)) { l.forEach((x) => { x.nuevo = false; }); guardar(HIST_KEY, l); } pintarCampana(); }

  const acciones = [];
  const btn = (b, cls) => { acciones.push(b.fn); return `<button type="button" data-asis="${acciones.length - 1}" class="${cls || 'px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-xs font-semibold cursor-pointer'}"${b.i ? ` aria-label="${h(b.t)}"` : ''}>${b.i ? `<i data-lucide="${b.i}" class="w-4 h-4"></i>` : h(b.t)}</button>`; };
  const BTN_OK = 'px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-semibold cursor-pointer';

  function htmlHablar() {
    const cuerpo = E.chat.length ? E.chat.map((x) => x.u
      ? `<div class="flex justify-end"><p class="max-w-[85%] px-3.5 py-2.5 rounded-2xl rounded-br-md bg-emerald-500/15 border border-emerald-500/30 text-sm text-slate-100">${h(x.m)}</p></div>`
      : `<div class="max-w-[92%]"><div class="px-3.5 py-2.5 rounded-2xl rounded-bl-md bg-slate-950 border border-slate-800 text-sm text-slate-200 leading-relaxed">${formatAiMarkdown(x.m)}
          ${x.p && x.p === E.propuesta ? `${x.p.editable != null ? `<label class="flex items-center gap-2 mt-2.5 text-xs text-slate-400">Litros <input id="asis-litros" inputmode="decimal" value="${h(x.p.editable === '' ? '' : nf(x.p.editable))}" class="w-20 bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-sm text-white text-center" /></label>` : ''}
          <div class="flex gap-2 mt-3">${btn({ t: 'Confirmar', fn: () => resolver(true) }, BTN_OK)}${btn({ t: 'Cancelar', fn: () => resolver(false) })}</div>` : ''}</div>
          ${x.b && x.b.length ? `<div class="flex flex-wrap gap-2 mt-2">${x.b.map((b) => btn(b)).join('')}</div>` : ''}</div>`).join('')
      : `<p class="text-sm text-slate-300 leading-relaxed">Preguntame por tus plantas o pedime que registre algo. Antes de guardar un cambio, siempre te pido que confirmes.</p>
`;
    return `<div id="asis-log" class="flex-1 min-h-0 overflow-y-auto p-4 space-y-3" aria-live="polite">${cuerpo}
        ${E.oye ? `<div class="flex justify-end"><p class="max-w-[85%] px-3.5 py-2.5 rounded-2xl rounded-br-md border border-dashed border-emerald-500/50 text-sm text-slate-300"><span id="asis-parcial">${h(E.parcial) || 'Te escucho…'}</span></p></div>` : ''}
        </div>
      ${E.propuesta ? '' : `<div class="asis-chips shrink-0 flex gap-2 overflow-x-auto px-3 pb-2">${EJEMPLOS.map((e) => btn({ t: e, fn: () => preguntar(e, false) }, 'shrink-0 px-3 py-2 rounded-full border border-slate-700 text-slate-200 text-xs font-medium cursor-pointer')).join('')}</div>`}
      <form id="asis-form" class="shrink-0 flex items-center gap-2 p-3 border-t border-slate-800">
        <input id="asis-input" autocomplete="off" maxlength="300" aria-label="Escribí tu pedido" placeholder="Escribí o hablá" class="flex-1 min-w-0 h-12 bg-slate-950 border border-slate-700 rounded-2xl px-4 text-sm text-white" />
        <button type="submit" class="w-11 h-12 shrink-0 rounded-2xl bg-slate-800 border border-slate-700 text-slate-200 flex items-center justify-center cursor-pointer" aria-label="Enviar"><i data-lucide="send" class="w-4 h-4"></i></button>
        <button type="button" id="asis-mic" aria-pressed="${E.oye}" class="w-12 h-12 shrink-0 rounded-full flex items-center justify-center cursor-pointer ${E.oye ? 'asis-oye' : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'}" aria-label="${E.oye ? 'Dejar de escuchar' : 'Hablar'}"><i data-lucide="${E.oye ? 'square' : 'mic'}" class="w-5 h-5"></i></button>
      </form>`;
  }
  function htmlAvisos() {
    const L = calcular(), H = leer(HIST_KEY, []), urg = L.filter((a) => a.orden === 0 && a.riego);
    const color = (a) => (a.orden === 0 ? 'text-rose-300' : a.orden === 1 ? 'text-amber-300' : 'text-emerald-300');
    return `<div id="asis-log" class="flex-1 min-h-0 overflow-y-auto p-4">
      ${L.length ? `<div class="flex items-center justify-between gap-3 mb-2.5"><p class="text-sm font-semibold text-white">Para atender</p>${urg.length > 1 ? btn({ t: `Regué las ${urg.length} urgentes`, fn: () => pedirConfirmacion(propuestaRiego(urg.map((a) => a.riego), null)) }, BTN_OK) : ''}</div>
      <div class="space-y-2">${L.map((a) => `<article class="p-3 rounded-2xl bg-slate-950 border border-slate-800">
        <div class="flex items-start gap-3"><i data-lucide="${a.icono}" class="w-4 h-4 mt-0.5 shrink-0 ${color(a)}"></i><div class="min-w-0 flex-1">
          <p class="text-sm font-semibold text-white break-words">${h(a.titulo)} <span class="text-xs font-medium ${color(a)}">${h(a.tag)}</span></p>
          <p class="text-xs text-slate-400 leading-relaxed mt-0.5 break-words">${h(a.texto)}</p>
          <div class="flex flex-wrap items-center gap-2 mt-2.5">${btn(a.accion)}${/^(ciclo|stock):/.test(a.clave) ? btn({ t: 'Listo', fn: () => { posponer(a.clave, 45 * 24); auditar('Aviso resuelto', a.titulo); pintarCampana(); pintar(); } }) : ''}${btn({ t: 'Más tarde', fn: () => { posponer(a.clave); pintarCampana(); pintar(); } }, 'px-2 py-2 text-slate-400 text-xs font-semibold cursor-pointer')}${'speechSynthesis' in window ? btn({ i: 'volume-2', t: 'Escuchar aviso', fn: () => decir(`${a.titulo}. ${a.texto}`, null, true) }, 'ml-auto p-2 rounded-xl text-slate-400 cursor-pointer') : ''}</div>
        </div></div></article>`).join('')}</div>` : '<div class="text-center py-8"><i data-lucide="check-circle-2" class="w-7 h-7 mx-auto mb-2 text-emerald-400"></i><p class="text-sm text-slate-300">Nada pendiente por ahora.</p></div>'}
      ${H.length ? `<div class="flex items-center justify-between gap-3 mt-6 mb-1"><p class="text-sm font-semibold text-white">Lo que pasó</p>${btn({ t: 'Borrar', fn: () => { guardar(HIST_KEY, []); pintarCampana(); pintar(); } }, 'py-2 text-xs text-slate-400 cursor-pointer')}</div>
      <div class="divide-y divide-slate-800">${H.map((x) => `<div class="py-2.5 flex items-baseline gap-3"><p class="flex-1 min-w-0 text-sm ${x.nuevo ? 'text-white font-medium' : 'text-slate-300'} break-words">${h(x.texto)}</p><span class="shrink-0 text-xs text-slate-500">${h(cuando(x.ts))}</span></div>`).join('')}</div>` : ''}
      <label class="flex items-center gap-2.5 mt-5 text-sm text-slate-300 cursor-pointer"><input type="checkbox" id="asis-solo" class="w-4 h-4 accent-emerald-500" ${localStorage.getItem(SOLO_KEY) === '1' ? 'checked' : ''} /> Decir en voz alta los avisos urgentes</label></div>`;
  }
  function cuando(ts) {
    const m = Math.floor((Date.now() - ts) / 60000);
    return m < 1 ? 'recién' : m < 60 ? `${m} min` : m < 1440 && new Date(ts).getDate() === new Date().getDate() ? new Date(ts).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }) : new Date(ts).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' });
  }
  function pintar() {
    if (!E.abierto) return;
    let p = $('asistente-panel');
    if (!p) {
      p = document.createElement('div'); p.id = 'asistente-panel';
      p.className = 'asis-fondo themed fixed inset-0 z-[65] flex items-end sm:justify-end sm:p-5';
      p.onclick = (e) => {
        if (e.target === p) return cerrar();
        const b = e.target.closest('[data-asis]'); if (b) acciones[+b.dataset.asis]();
      };
      document.body.appendChild(p);
    }
    const escrito = $('asis-input') ? $('asis-input').value : '', foco = document.activeElement && document.activeElement.id === 'asis-input';
    const scroll = E.tab === 'avisos' && $('asis-log') && p.dataset.tab === 'avisos' ? $('asis-log').scrollTop : 0;
    p.dataset.tab = E.tab;
    acciones.length = 0;
    const n = calcular().length;
    const tab = (k, t) => `<button type="button" role="tab" aria-selected="${E.tab === k}" data-tab="${k}" class="flex-1 py-2 rounded-xl text-sm font-semibold cursor-pointer ${E.tab === k ? 'bg-slate-900 text-white shadow' : 'text-slate-400'}">${t}</button>`;
    p.innerHTML = `<div role="dialog" aria-label="Asistente" class="w-full sm:w-[25rem] h-[86dvh] sm:h-[min(40rem,88dvh)] flex flex-col bg-slate-900 border border-slate-800 rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl" style="padding-bottom:env(safe-area-inset-bottom)">
      <div class="shrink-0 flex items-center gap-2 px-4 pt-3.5 pb-3">
        <img src="icons/logo-mark.png" alt="" class="w-8 h-8 rounded-lg bg-[#07120f] p-1" />
        <div class="flex-1 min-w-0"><p class="text-base font-bold text-white leading-tight">Asistente</p><p role="status" class="text-xs ${E.oye ? 'text-rose-300' : 'text-slate-400'}">${E.oye ? 'Te escucho…' : E.pensando ? 'Pensando…' : 'Listo'}</p></div>
        <button type="button" id="asis-voz" aria-pressed="${conVoz()}" class="p-2.5 rounded-xl bg-slate-800 text-slate-300 cursor-pointer" aria-label="${conVoz() ? 'Silenciar las respuestas' : 'Leer las respuestas en voz alta'}"><i data-lucide="${conVoz() ? 'volume-2' : 'volume-x'}" class="w-4 h-4"></i></button>
        <button type="button" id="asis-x" class="p-2.5 rounded-xl bg-slate-800 text-slate-300 cursor-pointer" aria-label="Cerrar"><i data-lucide="x" class="w-4 h-4"></i></button>
      </div>
      <div role="tablist" class="shrink-0 mx-4 mb-1 p-1 flex gap-1 rounded-2xl bg-slate-950">${tab('hablar', 'Hablar')}${tab('avisos', `Avisos${n ? ` (${n})` : ''}`)}</div>
      ${E.tab === 'avisos' ? htmlAvisos() : htmlHablar()}</div>`;
    p.classList.remove('hidden');
    $('asis-x').onclick = cerrar;
    if ($('asis-solo')) $('asis-solo').onchange = (e) => localStorage.setItem(SOLO_KEY, e.target.checked ? '1' : '0');
    $('asis-voz').onclick = () => { localStorage.setItem(VOZ_KEY, conVoz() ? '0' : '1'); if (!conVoz()) callar(); pintar(); };
    p.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => ver(b.dataset.tab); });
    if ($('asis-form')) {
      $('asis-input').value = escrito; if (foco) $('asis-input').focus();
      $('asis-form').onsubmit = (e) => { e.preventDefault(); const t = $('asis-input').value.trim(); if (!t) return; $('asis-input').value = ''; cortarEscucha(); preguntar(t, false); };
      $('asis-mic').onclick = () => escuchar();
      $('asis-log').scrollTop = $('asis-log').scrollHeight;
    }
    if (E.tab === 'avisos') $('asis-log').scrollTop = scroll;
    if (window.lucide) lucide.createIcons();
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && E.abierto) cerrar();
    if (e.altKey && e.code === 'KeyV' && activeOperator) { e.preventDefault(); if (!e.repeat && !E.oye) { if (!E.abierto) abrir('hablar'); else if (E.tab !== 'hablar') ver('hablar'); escuchar(false, true); } }
  });
  // Alt + V mantenido: al soltar, responde
  document.addEventListener('keyup', (e) => { if (E.mantiene && (e.code === 'KeyV' || e.key === 'Alt')) { e.preventDefault(); E.mantiene = false; setTimeout(() => { try { E.rec && E.rec.stop(); } catch (x) {} }, 250); } });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible') { cortarEscucha(); callar(); } });

  window.HashishiAsistente = { abrir, cerrar, registrar, pintarCampana, avisoSistema, abierto: () => E.abierto, alRefrescar() { pintarCampana(); if (E.abierto && !activeOperator) cerrar(); else if (E.abierto && E.tab === 'avisos') pintar(); }, _reglas: reglas, _buscar: buscarLotes, _hablado: hablado, _estado: E };
  window.addEventListener('load', () => pintarCampana());
})();
