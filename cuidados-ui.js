// =====================================================================
// Hashishi Grow — Pantallas de Cuidados: Recordatorios y calendario,
// Diagnóstico y identificación por foto (Gemini), Guía de cuidados y menú móvil.
// Usa las variables y funciones globales de index.html (appState, saveState, esc, ...).
// =====================================================================
'use strict';

const CUIDADOS_LOG_KEY = 'hashishi_grow_cuidados_log';
const SUG_DESCARTADAS_KEY = 'hashishi_grow_sug_descartadas';
const MAX_HISTORIAL_IA = 25;

const _hoy0 = new Date();
let calVista = { y: _hoy0.getFullYear(), m: _hoy0.getMonth() };
let calSeleccion = null; // 'YYYY-MM-DD'
let guiaCat = 'todas';
let analisis = { modo: 'diagnostico', img: null, loteId: '', contexto: '', resultado: null, cargando: false, error: '', idHistorial: null };

const _C = () => window.HashishiCuidados;
const _P = () => window.HashishiPlantas;

function fmtFechaCorta(f) {
  return _C().parseFecha(f).toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric', month: 'short' });
}
function fmtFechaLarga(f) {
  return _C().parseFecha(f).toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' });
}
function loteNombrePorId(id) {
  const l = appState.lotes.find(x => x.id === id);
  return l ? l.nombre : '';
}
function opcionesLotes(seleccionado, textoVacio) {
  return `<option value="">${esc(textoVacio)}</option>` +
    appState.lotes.map(l => `<option value="${esc(l.id)}" ${l.id === seleccionado ? 'selected' : ''}>${esc(l.nombre)}</option>`).join('');
}

// ---------------------------------------------------------------------
// RECORDATORIOS Y CALENDARIO
// ---------------------------------------------------------------------
function cuidadosWeatherInfo() {
  const info = {};
  if (!window.HashishiRiego) return info;
  appState.salas.forEach(s => {
    if (s.tipoEspacio !== 'exterior' || s.lat == null) return;
    const w = weatherByKey[HashishiRiego.locationKey(s.lat, s.lon)];
    if (!w) return;
    info[s.id] = { actual: HashishiRiego.resumenActual(w), diario: HashishiRiego.pronosticoDiario(w) };
  });
  return info;
}

function getSugerenciasActivas() {
  let descartadas = {};
  try { descartadas = JSON.parse(localStorage.getItem(SUG_DESCARTADAS_KEY) || '{}'); } catch (e) { descartadas = {}; }
  const hoy = _C().hoyStr();
  return _C().sugerencias(appState, riegoResultados, cuidadosWeatherInfo())
    .filter(s => !(descartadas[s.clave] && descartadas[s.clave] >= hoy));
}

function itemRecordatorioHTML(ev, opciones = {}) {
  const t = _C().TIPOS[ev.tipo] || _C().TIPOS.otro;
  const pendiente = ev.clase === 'pendiente';
  const atraso = ev.atrasoDias > 0;
  const chip = pendiente
    ? (atraso ? `<span class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30">Atrasado ${ev.atrasoDias} d</span>`
              : `<span class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">${esc(ev.hora || '')}</span>`)
    : `<span class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">Hecho</span>`;
  const acciones = pendiente && ev.recId ? `
    <div class="flex items-center gap-1 shrink-0">
      <button onclick="completarRecordatorio('${esc(ev.recId)}')" class="p-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 cursor-pointer" title="Marcar como hecho"><i data-lucide="check" class="w-4 h-4"></i></button>
      <button onclick="posponerRecordatorio('${esc(ev.recId)}', 1)" class="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer" title="Posponer 1 día"><i data-lucide="alarm-clock-plus" class="w-4 h-4"></i></button>
      <button onclick="openRecordatorioModal('${esc(ev.recId)}')" class="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer" title="Editar"><i data-lucide="pencil" class="w-4 h-4"></i></button>
    </div>` : '';
  return `
    <div class="flex items-center justify-between gap-3 p-3 rounded-2xl bg-slate-950/80 border border-slate-800 ${pendiente ? '' : 'opacity-75'}">
      <div class="flex items-center gap-3 min-w-0">
        <div class="w-10 h-10 rounded-xl flex items-center justify-center shrink-0" style="background:${t.color}22;color:${t.color}">
          <i data-lucide="${t.icono}" class="w-5 h-5"></i>
        </div>
        <div class="min-w-0">
          <p class="text-sm font-semibold text-white truncate">${esc(ev.titulo)}</p>
          <div class="flex flex-wrap items-center gap-1.5 mt-0.5">
            ${chip}
            <span class="text-[11px] text-slate-400 truncate">${esc(ev.loteNombre || 'General')}${ev.intervaloDias ? ' · cada ' + ev.intervaloDias + ' d' : ''}</span>
          </div>
        </div>
      </div>
      ${acciones}
    </div>`;
}

function renderCuidados() {
  updateCuidadosBadges();
  renderDashboardCuidados();
  const view = document.getElementById('view-cuidados');
  if (!view || view.classList.contains('hidden')) return;
  if (!calSeleccion) calSeleccion = _C().hoyStr();

  // --- Para hoy
  const pend = _C().pendientes(appState).map(r => ({
    clase: 'pendiente', recId: r.id, tipo: r.tipo, titulo: r.titulo, hora: r.hora, atrasoDias: r.atrasoDias,
    loteNombre: r.loteId ? loteNombrePorId(r.loteId) : 'General', intervaloDias: r.intervaloDias
  }));
  const hoyEl = document.getElementById('cuidados-hoy');
  hoyEl.innerHTML = pend.length
    ? pend.map(e => itemRecordatorioHTML(e)).join('')
    : `<div class="text-center py-6 text-xs text-slate-400">
         <i data-lucide="party-popper" class="w-7 h-7 mx-auto mb-2 text-emerald-400"></i>
         ${appState.recordatorios.length ? 'No tenés tareas pendientes. ¡Tus plantas están al día!' : 'Todavía no creaste recordatorios. Tocá “Nuevo” o aceptá una sugerencia.'}
       </div>`;
  document.getElementById('cuidados-hoy-count').textContent = pend.length;

  // --- Sugerencias inteligentes
  const sugs = getSugerenciasActivas().slice(0, 8);
  const sugEl = document.getElementById('cuidados-sugerencias');
  sugEl.parentElement.classList.toggle('hidden', sugs.length === 0);
  sugEl.innerHTML = sugs.map(s => {
    const t = _C().TIPOS[s.tipo] || _C().TIPOS.otro;
    const boton = s.soloAviso
      ? `<button onclick="switchTab('riego')" class="shrink-0 text-xs font-semibold bg-emerald-500 hover:bg-emerald-400 text-slate-950 px-3 py-2 rounded-xl cursor-pointer">Ver riego</button>`
      : `<button onclick="aceptarSugerencia('${esc(s.clave)}')" class="shrink-0 text-xs font-semibold bg-emerald-500 hover:bg-emerald-400 text-slate-950 px-3 py-2 rounded-xl cursor-pointer">Agregar</button>
         <button onclick="descartarSugerencia('${esc(s.clave)}')" class="shrink-0 p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 cursor-pointer" title="Descartar 2 semanas"><i data-lucide="x" class="w-4 h-4"></i></button>`;
    return `
      <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5 sm:gap-3 p-3 rounded-2xl bg-slate-950/80 border border-slate-800">
        <div class="flex items-start gap-3 min-w-0">
          <div class="w-9 h-9 rounded-xl flex items-center justify-center shrink-0" style="background:${t.color}22;color:${t.color}"><i data-lucide="${t.icono}" class="w-4 h-4"></i></div>
          <div class="min-w-0">
            <p class="text-sm font-semibold text-white break-words">${esc(s.titulo)}</p>
            <p class="text-[11px] text-slate-400 leading-relaxed">${esc(s.motivo)}${s.intervaloDias ? ` <span class="text-slate-500">Se repetiría cada ${s.intervaloDias} días.</span>` : ''}</p>
          </div>
        </div>
        <div class="flex items-center gap-1.5 shrink-0 pl-12 sm:pl-0">${boton}</div>
      </div>`;
  }).join('');

  renderCalendario();
  renderTodosRecordatorios();
}

function renderCalendario() {
  const el = document.getElementById('cuidados-calendario');
  if (!el) return;
  const C = _C();
  const grid = C.gridMes(calVista.y, calVista.m);
  const desde = grid[0][0].fecha, hasta = grid[grid.length - 1][6].fecha;
  const eventos = C.eventosPorFecha(appState, desde, hasta);
  const hoy = C.hoyStr();
  const titulo = new Date(calVista.y, calVista.m, 1).toLocaleDateString('es-AR', { month: 'long', year: 'numeric' });
  const dias = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
  el.innerHTML = `
    <div class="flex items-center justify-between mb-3">
      <button onclick="calMesAnterior()" class="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer" aria-label="Mes anterior"><i data-lucide="chevron-left" class="w-4 h-4"></i></button>
      <div class="text-center">
        <p class="text-sm font-bold text-white capitalize">${esc(titulo)}</p>
        <button onclick="calIrAHoy()" class="text-[11px] text-emerald-400 hover:underline cursor-pointer">Ir a hoy</button>
      </div>
      <button onclick="calMesSiguiente()" class="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer" aria-label="Mes siguiente"><i data-lucide="chevron-right" class="w-4 h-4"></i></button>
    </div>
    <div class="grid grid-cols-7 gap-1 text-center mb-1">
      ${dias.map((d, i) => `<span class="text-[10px] font-semibold ${i >= 5 ? 'text-slate-500' : 'text-slate-400'}">${d}</span>`).join('')}
    </div>
    <div class="grid grid-cols-7 gap-1">
      ${grid.flat().map(c => {
        const evs = eventos[c.fecha] || [];
        const pends = evs.filter(e => e.clase === 'pendiente');
        const hechos = evs.filter(e => e.clase === 'hecho');
        const esHoy = c.fecha === hoy, esSel = c.fecha === calSeleccion;
        const puntos = pends.slice(0, 3).map(e => `<span class="w-1.5 h-1.5 rounded-full" style="background:${(C.TIPOS[e.tipo] || C.TIPOS.otro).color}"></span>`).join('') +
          (hechos.length ? `<span class="w-1.5 h-1.5 rounded-full border border-emerald-400"></span>` : '');
        return `<button onclick="seleccionarDiaCalendario('${c.fecha}')" class="relative aspect-square rounded-xl flex flex-col items-center justify-center gap-0.5 text-xs cursor-pointer transition
          ${esSel ? 'bg-emerald-500 text-slate-950 font-bold' : (esHoy ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40 font-semibold' : (c.delMes ? 'bg-slate-950/70 text-slate-200 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-900'))}">
          <span>${parseInt(c.fecha.slice(8), 10)}</span>
          <span class="flex items-center gap-0.5 h-1.5">${puntos}</span>
        </button>`;
      }).join('')}
    </div>
    <p class="mt-3 text-[11px] text-slate-500 flex items-center gap-3"><span class="flex items-center gap-1"><span class="w-1.5 h-1.5 rounded-full bg-sky-400"></span> pendiente</span><span class="flex items-center gap-1"><span class="w-1.5 h-1.5 rounded-full border border-emerald-400"></span> ya hecho (bitácora)</span></p>`;

  // Detalle del día
  const diaEl = document.getElementById('cuidados-dia');
  const evsDia = eventos[calSeleccion] || [];
  diaEl.innerHTML = `
    <div class="flex items-center justify-between gap-2 mb-2">
      <h4 class="text-sm font-semibold text-white capitalize">${esc(fmtFechaLarga(calSeleccion))}</h4>
      <button onclick="openRecordatorioModal(null, { fecha: '${calSeleccion}' })" class="text-xs font-semibold text-emerald-300 hover:underline cursor-pointer flex items-center gap-1"><i data-lucide="plus" class="w-3.5 h-3.5"></i> Agregar</button>
    </div>
    <div class="space-y-2">
      ${evsDia.length ? evsDia.map(e => itemRecordatorioHTML(e)).join('') : '<p class="text-xs text-slate-500 py-3">Nada programado este día.</p>'}
    </div>`;
}


function renderTodosRecordatorios() {
  const el = document.getElementById('cuidados-todos');
  if (!el) return;
  const lista = appState.recordatorios.slice().sort((a, b) => (a.activo === b.activo ? a.proximo.localeCompare(b.proximo) : (a.activo ? -1 : 1)));
  document.getElementById('cuidados-todos-count').textContent = lista.length;
  el.innerHTML = lista.length ? lista.map(r => {
    const t = _C().TIPOS[r.tipo] || _C().TIPOS.otro;
    return `
      <div class="flex items-center justify-between gap-3 p-3 rounded-2xl bg-slate-950/80 border border-slate-800 ${r.activo ? '' : 'opacity-50'}">
        <div class="min-w-0">
          <p class="text-sm font-semibold text-white truncate">${t.emoji} ${esc(r.titulo)}</p>
          <p class="text-[11px] text-slate-400">${esc(r.loteId ? loteNombrePorId(r.loteId) || 'Lote eliminado' : 'General')} · ${r.activo ? 'próximo ' + esc(fmtFechaCorta(r.proximo)) + ' ' + esc(r.hora) : 'completado'}${r.intervaloDias ? ' · cada ' + r.intervaloDias + ' d' : ''}${r.origen !== 'manual' ? ' · ' + (r.origen === 'ia' ? 'plan IA' : 'sugerido') : ''}</p>
        </div>
        <div class="flex items-center gap-1 shrink-0">
          <button onclick="openRecordatorioModal('${esc(r.id)}')" class="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer" title="Editar"><i data-lucide="pencil" class="w-4 h-4"></i></button>
          <button onclick="eliminarRecordatorio('${esc(r.id)}')" class="p-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/30 cursor-pointer" title="Eliminar"><i data-lucide="trash-2" class="w-4 h-4"></i></button>
        </div>
      </div>`;
  }).join('') : '<p class="text-xs text-slate-500 py-3">No hay recordatorios.</p>';
}

function updateCuidadosBadges() {
  if (!window.HashishiCuidados) return;
  const n = _C().pendientes(appState).length;
  const b = document.getElementById('badge-cuidados');
  if (b) { b.textContent = n; b.classList.toggle('hidden', n === 0); }
  const m = document.getElementById('badge-cuidados-mobile');
  if (m) m.classList.toggle('hidden', n === 0);
}

function renderDashboardCuidados() {
  const el = document.getElementById('dashboard-cuidados');
  if (!el || !window.HashishiCuidados) return;
  const pend = _C().pendientes(appState);
  const sugs = getSugerenciasActivas().filter(s => !s.soloAviso);
  if (!appState.recordatorios.length && !sugs.length) { el.classList.add('hidden'); return; }
  el.classList.remove('hidden');
  const top = pend.slice(0, 4).map(r => ({
    clase: 'pendiente', recId: r.id, tipo: r.tipo, titulo: r.titulo, hora: r.hora, atrasoDias: r.atrasoDias,
    loteNombre: r.loteId ? loteNombrePorId(r.loteId) : 'General', intervaloDias: r.intervaloDias
  }));
  el.innerHTML = `
    <div class="flex items-center justify-between">
      <h3 class="text-sm font-semibold text-white flex items-center gap-2"><i data-lucide="alarm-clock" class="w-4 h-4 text-emerald-400"></i> Para hoy
        <span class="text-[11px] font-mono text-slate-400">${pend.length} pendiente${pend.length === 1 ? '' : 's'}</span></h3>
      <button onclick="switchTab('cuidados')" class="text-xs text-emerald-400 hover:underline cursor-pointer">Ver calendario</button>
    </div>
    <div class="space-y-2">
      ${top.length ? top.map(e => itemRecordatorioHTML(e)).join('') : '<p class="text-xs text-slate-400 py-2">No tenés tareas pendientes.</p>'}
    </div>
    ${sugs.length ? `<button onclick="switchTab('cuidados')" class="w-full text-left text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2 cursor-pointer"><i data-lucide="sparkles" class="w-3.5 h-3.5 inline -mt-0.5"></i> ${sugs.length} sugerencia${sugs.length === 1 ? '' : 's'} inteligente${sugs.length === 1 ? '' : 's'} para tus plantas</button>` : ''}`;
}

function calMesAnterior() { calVista.m--; if (calVista.m < 0) { calVista.m = 11; calVista.y--; } renderCuidados(); lucide.createIcons(); }
function calMesSiguiente() { calVista.m++; if (calVista.m > 11) { calVista.m = 0; calVista.y++; } renderCuidados(); lucide.createIcons(); }
function calIrAHoy() { const d = new Date(); calVista = { y: d.getFullYear(), m: d.getMonth() }; calSeleccion = _C().hoyStr(); renderCuidados(); lucide.createIcons(); }
function seleccionarDiaCalendario(f) {
  calSeleccion = f;
  const d = _C().parseFecha(f);
  if (d.getMonth() !== calVista.m) calVista = { y: d.getFullYear(), m: d.getMonth() };
  renderCuidados(); lucide.createIcons();
}

// --- Modal de recordatorio
function openRecordatorioModal(id = null, preset = {}) {
  const r = id ? appState.recordatorios.find(x => x.id === id) : null;
  const C = _C();
  const tipoSel = r ? r.tipo : (preset.tipo || 'riego');
  document.getElementById('rec-id').value = r ? r.id : '';
  document.getElementById('rec-modal-title').textContent = r ? 'Editar recordatorio' : 'Nuevo recordatorio';
  document.getElementById('rec-tipo').innerHTML = Object.entries(C.TIPOS).map(([k, t]) => `<option value="${k}" ${k === tipoSel ? 'selected' : ''}>${t.emoji} ${t.etiqueta}</option>`).join('');
  document.getElementById('rec-titulo').value = r ? r.titulo : (preset.titulo || '');
  document.getElementById('rec-lote').innerHTML = opcionesLotes(r ? r.loteId : (preset.loteId || ''), 'General (sin lote)');
  document.getElementById('rec-fecha').value = r ? r.proximo : (preset.fecha || C.hoyStr());
  document.getElementById('rec-hora').value = r ? r.hora : '09:00';
  document.getElementById('rec-intervalo').value = r && r.intervaloDias ? r.intervaloDias : '';
  document.getElementById('rec-notas').value = r ? r.notas : (preset.notas || '');
  document.getElementById('rec-delete').classList.toggle('hidden', !r);
  document.getElementById('modal-recordatorio').classList.remove('hidden');
  lucide.createIcons();
}

function guardarRecordatorio(e) {
  e.preventDefault();
  const C = _C();
  const id = document.getElementById('rec-id').value;
  const datos = {
    tipo: document.getElementById('rec-tipo').value,
    titulo: document.getElementById('rec-titulo').value,
    loteId: document.getElementById('rec-lote').value || null,
    proximo: document.getElementById('rec-fecha').value || C.hoyStr(),
    hora: document.getElementById('rec-hora').value || '09:00',
    intervaloDias: parseInt(document.getElementById('rec-intervalo').value, 10) || null,
    notas: document.getElementById('rec-notas').value
  };
  if (id) {
    const r = appState.recordatorios.find(x => x.id === id);
    if (!r) return;
    const nuevo = C.crearRecordatorio(Object.assign({}, r, datos, { id, activo: true, origen: r.origen, ultimaVez: r.ultimaVez }));
    Object.assign(r, nuevo);
    closeModal('modal-recordatorio');
    saveState(`editar recordatorio ${r.titulo}`);
    showToast('Recordatorio actualizado', 'success', undoAction());
  } else {
    const r = C.crearRecordatorio(datos);
    appState.recordatorios.push(r);
    closeModal('modal-recordatorio');
    calSeleccion = r.proximo;
    saveState(`nuevo recordatorio ${r.titulo}`);
    showToast('Recordatorio creado', 'success', undoAction());
  }
}

function eliminarRecordatorio(id) {
  const r = appState.recordatorios.find(x => x.id === id);
  if (!r) return;
  appState.recordatorios = appState.recordatorios.filter(x => x.id !== id);
  closeModal('modal-recordatorio');
  saveState(`eliminar recordatorio ${r.titulo}`);
  showToast('Recordatorio eliminado', 'info', undoAction());
}

function completarRecordatorio(id) {
  const r = appState.recordatorios.find(x => x.id === id);
  if (!r) return;
  const C = _C();
  const lote = r.loteId ? appState.lotes.find(l => l.id === r.loteId) : null;
  if (lote) {
    const esRiego = r.tipo === 'riego';
    appState.trazabilidad.unshift({
      id: newLogId(), fecha: getFormattedNow(), loteId: lote.id, loteNombre: lote.nombre,
      tipo: esRiego ? 'Riego / Nutrición' : `Cuidado: ${(C.TIPOS[r.tipo] || C.TIPOS.otro).etiqueta}`,
      detalle: r.titulo + (r.notas ? ' • ' + r.notas : ''),
      esRiego, litros: null, insumoId: null, insumoNombre: null, cantidadInsumo: 0, unidadInsumo: '',
      origenRegistro: 'Recordatorio'
    });
  }
  const prox = C.completar(r);
  saveState(`cuidado: ${r.titulo}`);
  showToast(prox ? `¡Listo! Próxima vez: ${fmtFechaCorta(prox)}` : '¡Listo! Tarea completada', 'success', undoAction());
}

function posponerRecordatorio(id, dias) {
  const r = appState.recordatorios.find(x => x.id === id);
  if (!r) return;
  const nueva = _C().posponer(r, dias);
  saveState(`posponer ${r.titulo}`);
  showToast(`Pospuesto para el ${fmtFechaCorta(nueva)}`, 'info', undoAction());
}

function aceptarSugerencia(clave) {
  const s = getSugerenciasActivas().find(x => x.clave === clave);
  if (!s) return;
  const r = _C().crearRecordatorio({ tipo: s.tipo, titulo: s.titulo, loteId: s.loteId, proximo: s.proximo, intervaloDias: s.intervaloDias, notas: s.motivo, origen: 'sugerido' });
  appState.recordatorios.push(r);
  saveState(`sugerencia ${s.titulo}`);
  showToast('Sugerencia agregada a tus recordatorios', 'success', undoAction());
}

function descartarSugerencia(clave) {
  let d = {};
  try { d = JSON.parse(localStorage.getItem(SUG_DESCARTADAS_KEY) || '{}'); } catch (e) { d = {}; }
  const hoy = _C().hoyStr();
  d[clave] = _C().sumarDias(hoy, 14);
  Object.keys(d).forEach(k => { if (d[k] < hoy) delete d[k]; });
  localStorage.setItem(SUG_DESCARTADAS_KEY, JSON.stringify(d));
  renderCuidados(); lucide.createIcons();
  showToast('Sugerencia descartada por 2 semanas', 'info');
}

function exportarCalendarioICS() {
  if (!appState.recordatorios.some(r => r.activo)) { showToast('No hay recordatorios activos para exportar', 'warning'); return; }
  const blob = new Blob([_C().generarICS(appState)], { type: 'text/calendar;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'hashishi-grow-cuidados.ics';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  showToast('Calendario descargado: abrilo para importarlo a Google Calendar, Apple o Outlook', 'success');
}

// --- Avisos (app abierta o en segundo plano). El service worker repite esta revisión.
async function checkCuidadosAlerts() {
  if (!window.HashishiCuidados || !appState || !appState.recordatorios) return;
  let log = {};
  try { log = JSON.parse(localStorage.getItem(CUIDADOS_LOG_KEY) || '{}'); } catch (e) { log = {}; }
  const { nuevos, registro } = _C().recordatoriosPorNotificar(appState, log);
  localStorage.setItem(CUIDADOS_LOG_KEY, JSON.stringify(registro));
  for (const r of nuevos) {
    const { titulo, cuerpo } = _C().textoRecordatorio(r, appState);
    if (notificationsActive()) await showLocalNotification(titulo, cuerpo, 'cuidado-' + r.id, './#cuidados');
    if (activeOperator && document.visibilityState === 'visible') showToast(`${titulo}. ${cuerpo}`, 'warning');
  }
}

// ---------------------------------------------------------------------
// MIS PLANTAS: Plantas | Sitios
// ---------------------------------------------------------------------
let cultivosModo = 'sitios';
function setCultivosModo(m) {
  cultivosModo = m;
  renderCultivosModo();
  lucide.createIcons();
}
function renderCultivosModo() {
  const seg = document.getElementById('cultivos-seg');
  if (!seg) return;
  const on = 'bg-slate-100 text-slate-900 shadow font-semibold';
  const off = 'text-slate-400 hover:text-slate-200';
  seg.innerHTML = `
    <button onclick="setCultivosModo('plantas')" class="flex-1 py-2 rounded-xl text-sm cursor-pointer transition ${cultivosModo === 'plantas' ? on : off}">Plantas (${appState.lotes.length})</button>
    <button onclick="setCultivosModo('sitios')" class="flex-1 py-2 rounded-xl text-sm cursor-pointer transition ${cultivosModo === 'sitios' ? on : off}">Sitios (${appState.salas.length})</button>`;
  const sitios = document.getElementById('salas-container');
  const pills = document.getElementById('sala-filter-pills');
  const plantas = document.getElementById('plantas-container');
  const esSitios = cultivosModo === 'sitios';
  sitios.classList.toggle('hidden', !esSitios);
  if (pills) pills.classList.toggle('hidden', !esSitios);
  plantas.classList.toggle('hidden', esSitios);
  if (!esSitios) {
    plantas.innerHTML = appState.lotes.length
      ? `<div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">${appState.lotes.map(l => renderLoteCard(l)).join('')}</div>`
      : `<div class="text-center py-14 px-4 bg-slate-900/60 border border-dashed border-slate-700 rounded-2xl space-y-3">
           <i data-lucide="sprout" class="w-8 h-8 text-slate-500 mx-auto"></i>
           <p class="text-sm text-slate-300 font-medium">Todavía no agregaste plantas</p>
           <button onclick="switchTab('identificar')" class="inline-flex items-center gap-1.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs px-4 py-2 rounded-xl cursor-pointer"><i data-lucide="camera" class="w-4 h-4"></i> Identificar una planta</button>
         </div>`;
  }
}

// ---------------------------------------------------------------------
// GUÍA DE CUIDADOS E IDENTIFICAR (catálogo local)
// ---------------------------------------------------------------------
function tarjetaPlantaHTML(p) {
  const cat = _P().CATEGORIAS.find(c => c.id === p.cat) || {};
  return `
    <button onclick="abrirPlantaGuia('${esc(p.id)}')" class="text-left rounded-2xl overflow-hidden border border-slate-800 bg-slate-900/80 hover:border-emerald-500/40 transition cursor-pointer">
      <div class="h-28 bg-gradient-to-br ${cat.color || 'from-slate-700 to-slate-900'} flex items-center justify-center text-5xl">${p.emoji}</div>
      <div class="p-3">
        <p class="text-sm font-bold text-white">${esc(p.nombre)}</p>
        <p class="text-[11px] italic text-slate-400 truncate">${esc(p.cientifico)}</p>
        <span class="inline-block mt-1.5 text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">${p.lecciones} lecciones</span>
      </div>
    </button>`;
}

function renderGuia() {
  const el = document.getElementById('guia-lista');
  if (!el || !window.HashishiPlantas) return;
  const q = (document.getElementById('guia-buscar') || {}).value || '';
  const cats = [{ id: 'todas', nombre: 'Todas', emoji: '✨' }].concat(_P().CATEGORIAS);
  document.getElementById('guia-cats').innerHTML = cats.map(c => `
    <button onclick="setGuiaCat('${c.id}')" class="shrink-0 px-3 py-1.5 rounded-full text-xs cursor-pointer transition border ${guiaCat === c.id ? 'bg-emerald-500 text-slate-950 border-emerald-500 font-semibold' : 'bg-slate-900 text-slate-300 border-slate-700 hover:border-slate-500'}">${c.emoji} ${esc(c.nombre)}</button>`).join('');
  const lista = _P().buscar(q, guiaCat);
  el.innerHTML = lista.length ? lista.map(tarjetaPlantaHTML).join('') : '<p class="col-span-full text-center text-xs text-slate-500 py-10">No encontramos esa planta en la guía. Probá sacándole una foto en “Identificar”.</p>';
}
function setGuiaCat(c) { guiaCat = c; renderGuia(); lucide.createIcons(); }
function irAGuia(cat) { guiaCat = cat || 'todas'; const i = document.getElementById('guia-buscar'); if (i) i.value = ''; switchTab('guia'); }

function renderIdentificar() {
  const el = document.getElementById('ident-categorias');
  if (!el || !window.HashishiPlantas) return;
  el.innerHTML = _P().CATEGORIAS.map(c => `
    <button onclick="irAGuia('${c.id}')" class="flex flex-col items-center gap-2 cursor-pointer group">
      <span class="w-20 h-20 sm:w-24 sm:h-24 rounded-full bg-gradient-to-br ${c.color} border border-slate-700 group-hover:border-emerald-500/50 flex items-center justify-center text-4xl transition">${c.emoji}</span>
      <span class="text-xs text-slate-200 text-center leading-tight">${esc(c.nombre)}</span>
    </button>`).join('');
  const q = (document.getElementById('ident-buscar') || {}).value || '';
  const resEl = document.getElementById('ident-resultados');
  if (q.trim()) {
    const lista = _P().buscar(q).slice(0, 6);
    resEl.classList.remove('hidden');
    resEl.innerHTML = lista.length
      ? lista.map(p => `<button onclick="abrirPlantaGuia('${esc(p.id)}')" class="w-full flex items-center gap-3 p-3 rounded-2xl bg-slate-900/80 border border-slate-800 hover:border-emerald-500/40 text-left cursor-pointer"><span class="text-2xl">${p.emoji}</span><span><span class="block text-sm font-semibold text-white">${esc(p.nombre)}</span><span class="block text-[11px] italic text-slate-400">${esc(p.cientifico)}</span></span></button>`).join('')
      : '<p class="text-xs text-slate-500 text-center py-3">Sin resultados en el catálogo. Probá con una foto.</p>';
  } else {
    resEl.classList.add('hidden');
    resEl.innerHTML = '';
  }
  renderHistorialIA('ident-historial', 'identificacion');
}

function abrirPlantaGuia(id) {
  const p = _P().PLANTAS.find(x => x.id === id);
  if (!p) return;
  const cat = _P().CATEGORIAS.find(c => c.id === p.cat) || {};
  document.getElementById('planta-detalle-contenido').innerHTML = `
    <div class="rounded-2xl bg-gradient-to-br ${cat.color || ''} p-5 flex items-center gap-4">
      <span class="text-6xl">${p.emoji}</span>
      <div><h3 class="text-xl font-extrabold text-white">${esc(p.nombre)}</h3><p class="text-xs italic text-slate-300">${esc(p.cientifico)}</p></div>
    </div>
    ${p.toxica ? `<div class="flex items-start gap-2 text-xs text-amber-200 bg-amber-500/10 border border-amber-500/30 rounded-xl p-3"><i data-lucide="triangle-alert" class="w-4 h-4 shrink-0 mt-0.5"></i><span>${esc(p.toxica)}</span></div>` : ''}
    <div class="space-y-2">
      ${p.secciones.map(s => `<div class="p-3 rounded-2xl bg-slate-950/80 border border-slate-800"><p class="text-xs font-semibold text-emerald-300 flex items-center gap-1.5 mb-1"><i data-lucide="${s.icono}" class="w-3.5 h-3.5"></i> ${s.t}</p><p class="text-xs text-slate-300 leading-relaxed">${esc(s.x)}</p></div>`).join('')}
      <div class="p-3 rounded-2xl bg-slate-950/80 border border-slate-800"><p class="text-xs font-semibold text-rose-300 flex items-center gap-1.5 mb-2"><i data-lucide="bug" class="w-3.5 h-3.5"></i> Problemas comunes</p>
        <ul class="space-y-2">${p.problemas.map(x => `<li class="text-xs text-slate-300 leading-relaxed"><b class="text-white">${esc(x.n)}:</b> ${esc(x.t)}</li>`).join('')}</ul></div>
      <div class="p-3 rounded-2xl bg-slate-950/80 border border-slate-800"><p class="text-xs font-semibold text-sky-300 flex items-center gap-1.5 mb-2"><i data-lucide="lightbulb" class="w-3.5 h-3.5"></i> Consejos</p>
        <ul class="space-y-1.5 list-disc pl-4">${p.tips.map(x => `<li class="text-xs text-slate-300 leading-relaxed">${esc(x)}</li>`).join('')}</ul></div>
    </div>
    <p class="text-[11px] text-slate-500">Datos generales y orientativos. Ajustalos a tu clima y a cómo responde tu planta.</p>
    <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
      <button onclick="agregarPlantaComoLote('${esc(p.id)}')" class="flex items-center justify-center gap-1.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm px-4 py-2.5 rounded-xl cursor-pointer"><i data-lucide="plus" class="w-4 h-4"></i> Agregar a mis plantas</button>
      <button onclick="crearRecordatoriosDePlanta('${esc(p.id)}')" class="flex items-center justify-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 font-semibold text-sm px-4 py-2.5 rounded-xl cursor-pointer"><i data-lucide="alarm-clock-plus" class="w-4 h-4"></i> Crear recordatorios</button>
    </div>`;
  document.getElementById('modal-planta-detalle').classList.remove('hidden');
  lucide.createIcons();
}

function agregarPlantaComoLote(id) {
  const p = _P().PLANTAS.find(x => x.id === id);
  if (!p) return;
  if (!appState.salas.length) { showToast('Primero creá un espacio (sala o exterior) para tu planta', 'warning'); closeModal('modal-planta-detalle'); openNewSalaModal(); return; }
  closeModal('modal-planta-detalle');
  openNewLoteModal();
  const nom = document.getElementById('new-lote-nombre'); if (nom) nom.value = p.nombre;
  const tipo = document.getElementById('new-lote-tipo');
  if (tipo && [...tipo.options].some(o => o.value === p.tipoLote)) tipo.value = p.tipoLote;
}

function crearRecordatoriosDePlanta(id) {
  const p = _P().PLANTAS.find(x => x.id === id);
  if (!p) return;
  const C = _C();
  const nuevos = [];
  if (p.riegoCadaDias) nuevos.push(C.crearRecordatorio({ tipo: 'riego', titulo: `Regar ${p.nombre}`, proximo: C.hoyStr(), intervaloDias: p.riegoCadaDias, notas: `Orientativo: ${p.riego}`, origen: 'sugerido' }));
  if (p.fertilizarCadaDias) nuevos.push(C.crearRecordatorio({ tipo: 'fertilizar', titulo: `Fertilizar ${p.nombre}`, proximo: C.sumarDias(C.hoyStr(), 7), intervaloDias: p.fertilizarCadaDias, notas: p.fertilizacion, origen: 'sugerido' }));
  appState.recordatorios.push(...nuevos);
  closeModal('modal-planta-detalle');
  saveState(`recordatorios de ${p.nombre}`);
  showToast(`${nuevos.length} recordatorio(s) creados para ${p.nombre}`, 'success', undoAction());
  switchTab('cuidados');
}

// ---------------------------------------------------------------------
// DIAGNÓSTICO: enfermedades comunes (guía local) e historial
// ---------------------------------------------------------------------
const PARTES_DIAGNOSTICO = [
  { id: 'planta', nombre: 'Planta entera', emoji: '🪴', ids: ['hojas-caidas', 'amarillo-abajo', 'tallo-oscuro', 'hojas-moradas'] },
  { id: 'hojas', nombre: 'Hojas', emoji: '🍃', ids: ['amarillo-abajo', 'puntas-quemadas', 'manchas-herrumbre', 'hojas-enrolladas-arriba', 'polvo-blanco', 'manchas-claras', 'hojas-moradas'] },
  { id: 'tallos', nombre: 'Tallos', emoji: '🌿', ids: ['tallo-oscuro', 'hojas-moradas'] },
  { id: 'flores', nombre: 'Flores y frutos', emoji: '🌸', ids: ['flores-grises'] },
  { id: 'plagas', nombre: 'Plagas', emoji: '🐛', ids: ['telaranas', 'bichitos-envés', 'polvo-blanco'] },
  { id: 'todo', nombre: 'Todos los síntomas', emoji: '📋', ids: null }
];

function renderDiagnostico() {
  const el = document.getElementById('diag-comunes');
  if (!el || !window.HashishiCuidados) return;
  el.innerHTML = PARTES_DIAGNOSTICO.map(p => `
    <button onclick="abrirSintomas('${p.id}')" class="rounded-2xl overflow-hidden border border-slate-800 bg-slate-900/80 hover:border-emerald-500/40 transition text-left cursor-pointer">
      <div class="h-20 bg-gradient-to-br from-emerald-500/20 to-slate-900 flex items-center justify-center text-4xl">${p.emoji}</div>
      <p class="p-3 text-sm font-semibold text-white">${esc(p.nombre)}</p>
    </button>`).join('');
  renderHistorialIA('diag-historial', 'diagnostico');
}

function abrirSintomas(parteId) {
  const parte = PARTES_DIAGNOSTICO.find(p => p.id === parteId);
  if (!parte) return;
  const lista = _C().GUIA_SINTOMAS.filter(s => !parte.ids || parte.ids.includes(s.id));
  document.getElementById('planta-detalle-contenido').innerHTML = `
    <div class="rounded-2xl bg-gradient-to-br from-emerald-500/20 to-slate-900 p-5 flex items-center gap-4">
      <span class="text-5xl">${parte.emoji}</span>
      <div><h3 class="text-lg font-extrabold text-white">${esc(parte.nombre)}</h3><p class="text-xs text-slate-300">Guía de síntomas sin conexión</p></div>
    </div>
    <div class="space-y-2">
      ${lista.map(s => `
        <details class="rounded-2xl bg-slate-950/80 border border-slate-800 p-3 group">
          <summary class="text-sm font-semibold text-white cursor-pointer list-none flex items-center justify-between gap-2">${esc(s.sintoma)}<i data-lucide="chevron-down" class="w-4 h-4 text-slate-400 shrink-0"></i></summary>
          <div class="mt-2 space-y-2 text-xs text-slate-300 leading-relaxed">
            <p><b class="text-amber-300">Causas posibles:</b></p>
            <ul class="list-disc pl-4 space-y-1">${s.causas.map(c => `<li>${esc(c)}</li>`).join('')}</ul>
            <p><b class="text-emerald-300">Qué hacer:</b> ${esc(s.accion)}</p>
          </div>
        </details>`).join('')}
    </div>
    <button onclick="closeModal('modal-planta-detalle'); abrirFotoPlanta('diagnostico')" class="w-full flex items-center justify-center gap-1.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm px-4 py-2.5 rounded-xl cursor-pointer"><i data-lucide="camera" class="w-4 h-4"></i> No lo encuentro: diagnosticar con foto</button>
    <p class="text-[11px] text-slate-500">Orientativo. Con una sola mirada muchos problemas se parecen: confirmá revisando el envés de las hojas, las raíces y el pH.</p>`;
  document.getElementById('modal-planta-detalle').classList.remove('hidden');
  lucide.createIcons();
}

function renderHistorialIA(containerId, modo) {
  const el = document.getElementById(containerId);
  if (!el) return;
  const lista = appState.diagnosticos.filter(d => d.modo === modo);
  el.parentElement.classList.toggle('hidden', lista.length === 0);
  el.innerHTML = lista.slice(0, 12).map(d => {
    const r = d.resultado || {};
    const titulo = modo === 'identificacion' ? (r.nombreComun || 'Sin identificar') : (r.problemas && r.problemas[0] ? r.problemas[0].nombre : (r.saludPuntaje >= 80 ? 'Se ve sana' : 'Sin problema claro'));
    const sub = modo === 'identificacion' ? (r.nombreCientifico || '') : (r.saludPuntaje != null ? `Salud ${r.saludPuntaje}/100` : '');
    return `
      <button onclick="verHistorialIA('${esc(d.id)}')" class="flex items-center gap-3 p-2 pr-3 rounded-2xl bg-slate-900/80 border border-slate-800 hover:border-emerald-500/40 text-left cursor-pointer">
        <img src="${esc(d.thumb)}" alt="" class="w-14 h-14 rounded-xl object-cover shrink-0" />
        <span class="min-w-0"><span class="block text-sm font-semibold text-white truncate">${esc(titulo)}</span>
        <span class="block text-[11px] text-slate-400 truncate">${esc(sub)}${sub ? ' · ' : ''}${esc(String(d.fecha).slice(0, 10))}${d.loteId ? ' · ' + esc(loteNombrePorId(d.loteId)) : ''}</span></span>
      </button>`;
  }).join('');
}

function verHistorialIA(id) {
  const d = appState.diagnosticos.find(x => x.id === id);
  if (!d) return;
  analisis = { modo: d.modo, img: { thumb: d.thumb, full: d.thumb, base64: null }, loteId: d.loteId || '', contexto: '', resultado: d.resultado, cargando: false, error: '', idHistorial: d.id };
  document.getElementById('modal-analisis').classList.remove('hidden');
  renderAnalisis();
}

// ---------------------------------------------------------------------
// FOTO → IDENTIFICAR / DIAGNOSTICAR (Gemini con visión)
// ---------------------------------------------------------------------
function abrirFotoPlanta(modo, desdeGaleria = false) {
  analisis = { modo, img: null, loteId: '', contexto: '', resultado: null, cargando: false, error: '', idHistorial: null };
  const input = document.getElementById(desdeGaleria ? 'input-foto-galeria' : 'input-foto-camara');
  input.value = '';
  input.click();
}

function prepararImagen(file, max = 1280) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const redim = (lado, calidad) => {
        const factor = Math.min(1, lado / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * factor); c.height = Math.round(img.height * factor);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        return c.toDataURL('image/jpeg', calidad);
      };
      const full = redim(max, 0.85);
      const thumb = redim(160, 0.7);
      URL.revokeObjectURL(url);
      resolve({ full, thumb, base64: full.split(',')[1] });
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('No se pudo leer la imagen. Probá con otra foto (JPG o PNG).')); };
    img.src = url;
  });
}

async function onFotoElegida(input) {
  const file = input.files && input.files[0];
  if (!file) return;
  try {
    analisis.img = await prepararImagen(file);
    analisis.resultado = null; analisis.error = ''; analisis.idHistorial = null;
    document.getElementById('modal-analisis').classList.remove('hidden');
    renderAnalisis();
  } catch (e) {
    showToast(e.message, 'warning');
  }
  input.value = '';
}

function contextoParaIA() {
  const partes = [];
  const lote = analisis.loteId ? appState.lotes.find(l => l.id === analisis.loteId) : null;
  if (lote) {
    const sala = appState.salas.find(s => s.id === lote.salaId);
    partes.push(`Lote "${lote.nombre}": ${lote.tipo}, etapa ${lote.etapa}, ${lote.contenedor === 'maceta' ? 'maceta de ' + lote.macetaLitros + ' L' : 'suelo directo'}, sistema ${lote.sistema || 'n/d'}.`);
    if (sala) {
      partes.push(`Espacio ${sala.tipoEspacio}.`);
      if (sala.tipoEspacio === 'exterior' && sala.lat != null && window.HashishiRiego) {
        const w = weatherByKey[HashishiRiego.locationKey(sala.lat, sala.lon)];
        const a = w && HashishiRiego.resumenActual(w);
        if (a) partes.push(`Clima actual: ${a.temp}°C, humedad ${a.humedad}%, ${a.estado}.`);
      }
    }
    const ult = appState.trazabilidad.filter(t => t.loteId === lote.id).slice(0, 3).map(t => `${String(t.fecha).slice(0, 10)} ${t.tipo}: ${t.detalle}`);
    if (ult.length) partes.push('Últimas labores: ' + ult.join(' | '));
  }
  if (analisis.contexto.trim()) partes.push('Nota del usuario: ' + analisis.contexto.trim());
  return partes.join(' ');
}

async function llamarGeminiVision(modo, base64, contexto) {
  const apiKey = getGeminiApiKey();
  if (!apiKey) throw new Error('SIN_CLAVE');
  const model = localStorage.getItem(GEMINI_MODEL_STORAGE_KEY) || DEFAULT_GEMINI_MODEL;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const C = _C();
  const payload = {
    contents: [{ parts: [
      { text: modo === 'identificacion' ? C.promptIdentificar(contexto) : C.promptDiagnosticar(contexto) },
      { inlineData: { mimeType: 'image/jpeg', data: base64 } }
    ] }],
    generationConfig: {
      temperature: 0.3,
      responseMimeType: 'application/json',
      responseSchema: modo === 'identificacion' ? C.ESQUEMA_IDENTIFICACION : C.ESQUEMA_DIAGNOSTICO
    }
  };
  const resp = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey }, body: JSON.stringify(payload) });
  if (!resp.ok) {
    if (resp.status === 400 || resp.status === 403) throw new Error('La clave de Gemini no es válida o no tiene permiso. Revisala en “API Gemini”.');
    if (resp.status === 429) throw new Error('Llegaste al límite de uso de Gemini por ahora. Probá de nuevo en un rato.');
    throw new Error('Gemini no pudo analizar la foto (' + resp.status + '). Probá de nuevo.');
  }
  const data = await resp.json();
  let texto = data?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
  texto = texto.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  if (!texto) throw new Error('La IA no devolvió una respuesta. Probá con otra foto.');
  try { return JSON.parse(texto); } catch (e) { throw new Error('No pude interpretar la respuesta de la IA. Probá de nuevo.'); }
}

async function analizarFoto() {
  if (!analisis.img || !analisis.img.base64 || analisis.cargando) return;
  analisis.loteId = (document.getElementById('analisis-lote') || {}).value || '';
  analisis.contexto = (document.getElementById('analisis-contexto') || {}).value || '';
  analisis.cargando = true; analisis.error = ''; analisis.resultado = null;
  renderAnalisis();
  try {
    const res = await llamarGeminiVision(analisis.modo, analisis.img.base64, contextoParaIA());
    analisis.resultado = res;
    const entrada = { id: 'IA-' + Date.now().toString(36).toUpperCase(), fecha: getFormattedNow(), modo: analisis.modo, loteId: analisis.loteId || null, thumb: analisis.img.thumb, resultado: res };
    appState.diagnosticos.unshift(entrada);
    if (appState.diagnosticos.length > MAX_HISTORIAL_IA) appState.diagnosticos.length = MAX_HISTORIAL_IA;
    analisis.idHistorial = entrada.id;
    analisis.cargando = false;
    saveState(analisis.modo === 'identificacion' ? 'identificación por foto' : 'diagnóstico por foto');
  } catch (e) {
    analisis.cargando = false;
    analisis.error = e.message === 'SIN_CLAVE' ? 'SIN_CLAVE' : (navigator.onLine === false ? 'Sin conexión: la IA necesita internet. Mientras tanto podés usar la guía de síntomas.' : e.message);
  }
  renderAnalisis();
}

function barraConfianza(valor) {
  const v = Math.max(0, Math.min(100, Number(valor) || 0));
  const color = v >= 75 ? 'bg-emerald-400' : (v >= 45 ? 'bg-amber-400' : 'bg-rose-400');
  return `<div class="flex items-center gap-2"><div class="flex-1 h-2 rounded-full bg-slate-800 overflow-hidden"><div class="h-full ${color}" style="width:${v}%"></div></div><span class="text-[11px] font-mono text-slate-300">${v}%</span></div>`;
}

function renderAnalisis() {
  const el = document.getElementById('analisis-contenido');
  if (!el) return;
  const esIdent = analisis.modo === 'identificacion';
  document.getElementById('analisis-titulo').textContent = esIdent ? 'Identificar planta' : 'Diagnóstico de la planta';
  const A = analisis;
  let html = '';
  if (A.img) html += `<img src="${esc(A.img.full)}" alt="Foto de la planta" class="w-full max-h-64 object-contain rounded-2xl bg-slate-950 border border-slate-800" />`;

  if (!A.resultado && !A.cargando) {
    html += `
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div><label class="block text-[11px] text-slate-400 mb-1">¿A qué planta pertenece? (opcional)</label>
          <select id="analisis-lote" class="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white">${opcionesLotes(A.loteId, 'Planta suelta / sin lote')}</select></div>
        <div><label class="block text-[11px] text-slate-400 mb-1">${esIdent ? 'Pista (opcional)' : 'Qué notás (opcional)'}</label>
          <input id="analisis-contexto" type="text" value="${esc(A.contexto)}" placeholder="${esIdent ? 'Ej: la compré en vivero' : 'Ej: hojas de abajo amarillas hace 3 días'}" class="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white" /></div>
      </div>
      ${A.error === 'SIN_CLAVE' ? `
        <div class="rounded-2xl bg-amber-500/10 border border-amber-500/30 p-3 text-xs text-amber-100 space-y-2">
          <p>Para analizar fotos necesitás tu clave gratuita de Gemini (Google AI Studio). Se guarda solo en este dispositivo.</p>
          <button onclick="configureGeminiKey()" class="bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold px-3 py-1.5 rounded-lg cursor-pointer">Configurar clave</button>
        </div>` : (A.error ? `<div class="rounded-2xl bg-rose-500/10 border border-rose-500/30 p-3 text-xs text-rose-200">${esc(A.error)}</div>` : '')}
      <p class="text-[11px] text-slate-500">La foto se envía a Gemini (Google) para analizarla; no se guarda en ningún servidor nuestro. En tu dispositivo queda solo una miniatura en el historial.</p>
      <div class="flex gap-2">
        <button onclick="abrirFotoPlanta('${A.modo}', true)" class="px-4 py-2.5 rounded-xl text-sm bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer flex items-center gap-1.5"><i data-lucide="image" class="w-4 h-4"></i> Otra foto</button>
        <button onclick="analizarFoto()" class="flex-1 px-4 py-2.5 rounded-xl text-sm font-semibold bg-emerald-500 hover:bg-emerald-400 text-slate-950 cursor-pointer flex items-center justify-center gap-1.5"><i data-lucide="sparkles" class="w-4 h-4"></i> ${esIdent ? 'Identificar' : 'Diagnosticar'}</button>
      </div>`;
  } else if (A.cargando) {
    html += `<div class="py-8 text-center space-y-3"><div class="w-10 h-10 mx-auto rounded-full border-4 border-emerald-500/30 border-t-emerald-400 animate-spin"></div><p class="text-sm text-slate-300">${esIdent ? 'Identificando la planta…' : 'Analizando hojas, manchas y plagas…'}</p></div>`;
  } else {
    html += esIdent ? resultadoIdentificacionHTML(A.resultado) : resultadoDiagnosticoHTML(A.resultado);
    html += `<div class="pt-1"><button onclick="abrirFotoPlanta('${A.modo}')" class="w-full px-4 py-2.5 rounded-xl text-sm bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer flex items-center justify-center gap-1.5"><i data-lucide="camera" class="w-4 h-4"></i> Analizar otra foto</button></div>`;
  }
  el.innerHTML = html;
  lucide.createIcons();
}

function resultadoIdentificacionHTML(r) {
  if (!r.esPlanta) return `<div class="rounded-2xl bg-amber-500/10 border border-amber-500/30 p-4 text-sm text-amber-100">No parece una planta en esta foto. Acercate a las hojas o flores con buena luz y probá de nuevo.</div>`;
  const c = r.cuidados || {};
  const items = [['sun', 'Luz', c.luz], ['droplets', 'Riego', c.riego], ['layers', 'Sustrato', c.sustrato], ['thermometer', 'Temperatura', c.temperatura], ['flask-conical', 'Fertilización', c.fertilizacion]].filter(i => i[2]);
  return `
    <div class="rounded-2xl bg-slate-950/80 border border-slate-800 p-4 space-y-3">
      <div><h4 class="text-xl font-extrabold text-white">${esc(r.nombreComun || 'Planta sin nombre')}</h4>
      <p class="text-xs italic text-slate-400">${esc(r.nombreCientifico || '')}${r.familia ? ' · ' + esc(r.familia) : ''}</p></div>
      <div><p class="text-[11px] text-slate-400 mb-1">Confianza de la identificación</p>${barraConfianza(r.confianza)}</div>
      ${(r.confianza || 0) < 60 ? '<p class="text-[11px] text-amber-300">Confianza baja: probá con otra foto de las hojas o flores, o revisá las alternativas.</p>' : ''}
      ${r.alternativas && r.alternativas.length ? `<div class="flex flex-wrap gap-1.5">${r.alternativas.map(a => `<span class="text-[11px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300">${esc(a)}</span>`).join('')}</div>` : ''}
      ${r.descripcion ? `<p class="text-xs text-slate-300 leading-relaxed">${esc(r.descripcion)}</p>` : ''}
    </div>
    ${c.toxicidad ? `<div class="flex items-start gap-2 text-xs text-amber-200 bg-amber-500/10 border border-amber-500/30 rounded-xl p-3"><i data-lucide="triangle-alert" class="w-4 h-4 shrink-0 mt-0.5"></i><span>${esc(c.toxicidad)}</span></div>` : ''}
    <div class="space-y-2">${items.map(i => `<div class="p-3 rounded-2xl bg-slate-950/80 border border-slate-800"><p class="text-xs font-semibold text-emerald-300 flex items-center gap-1.5 mb-1"><i data-lucide="${i[0]}" class="w-3.5 h-3.5"></i> ${i[1]}</p><p class="text-xs text-slate-300 leading-relaxed">${esc(i[2])}</p></div>`).join('')}</div>
    ${r.advertencias ? `<p class="text-[11px] text-slate-500">${esc(r.advertencias)}</p>` : ''}
    <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
      <button onclick="agregarIdentificadaComoLote()" class="flex items-center justify-center gap-1.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm px-4 py-2.5 rounded-xl cursor-pointer"><i data-lucide="plus" class="w-4 h-4"></i> Agregar a mis plantas</button>
      <button onclick="crearRecordatoriosIdentificada()" class="flex items-center justify-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 font-semibold text-sm px-4 py-2.5 rounded-xl cursor-pointer"><i data-lucide="alarm-clock-plus" class="w-4 h-4"></i> Crear recordatorios</button>
    </div>
    ${analisis.loteId ? `<button onclick="guardarAnalisisEnBitacora()" class="w-full text-xs text-slate-300 hover:text-white underline cursor-pointer">Guardar en la bitácora de ${esc(loteNombrePorId(analisis.loteId))}</button>` : ''}`;
}

const SEVERIDAD_ESTILO = {
  leve: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  moderada: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  grave: 'bg-rose-500/15 text-rose-300 border-rose-500/30'
};

function resultadoDiagnosticoHTML(r) {
  if (!r.esPlanta) return `<div class="rounded-2xl bg-amber-500/10 border border-amber-500/30 p-4 text-sm text-amber-100">No parece una planta en esta foto. Acercate al sector afectado con buena luz y probá de nuevo.</div>`;
  const problemas = r.problemas || [];
  const puntaje = r.saludPuntaje;
  return `
    <div class="rounded-2xl bg-slate-950/80 border border-slate-800 p-4 space-y-3">
      <div class="flex items-center justify-between gap-3">
        <h4 class="text-lg font-extrabold text-white">${problemas.length ? 'Posibles problemas' : 'Se ve sana'}</h4>
        ${puntaje != null ? `<span class="text-xs font-mono px-2 py-1 rounded-lg bg-slate-800 text-white">Salud ${esc(String(puntaje))}/100</span>` : ''}
      </div>
      ${r.estadoGeneral ? `<p class="text-xs text-slate-300 leading-relaxed">${esc(r.estadoGeneral)}</p>` : ''}
      <div><p class="text-[11px] text-slate-400 mb-1">Confianza del diagnóstico</p>${barraConfianza(r.confianza)}</div>
      ${(r.confianza || 0) < 60 ? '<p class="text-[11px] text-amber-300">Con esta foto la certeza es baja. Sacá otra más cerca y con buena luz, y fijate qué más revisar abajo.</p>' : ''}
    </div>
    ${problemas.map((p, i) => `
      <div class="rounded-2xl bg-slate-950/80 border border-slate-800 p-4 space-y-3">
        <div class="flex flex-wrap items-center gap-2">
          <h5 class="text-sm font-bold text-white">${esc(p.nombre)}</h5>
          <span class="text-[10px] px-2 py-0.5 rounded-full border ${SEVERIDAD_ESTILO[p.severidad] || SEVERIDAD_ESTILO.moderada}">${esc(p.severidad || '')}</span>
          ${p.categoria ? `<span class="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300">${esc(p.categoria)}</span>` : ''}
          ${p.confianza != null ? `<span class="text-[10px] font-mono text-slate-400">${esc(String(p.confianza))}%</span>` : ''}
        </div>
        ${p.evidencia ? `<p class="text-xs text-slate-300"><b class="text-slate-200">Lo que se ve:</b> ${esc(p.evidencia)}</p>` : ''}
        ${p.causas && p.causas.length ? `<div><p class="text-[11px] font-semibold text-amber-300 mb-1">Causas posibles</p><ul class="list-disc pl-4 space-y-0.5 text-xs text-slate-300">${p.causas.map(c => `<li>${esc(c)}</li>`).join('')}</ul></div>` : ''}
        ${p.tratamiento && p.tratamiento.length ? `<div><p class="text-[11px] font-semibold text-emerald-300 mb-1">Qué hacer, paso a paso</p><ol class="list-decimal pl-4 space-y-1 text-xs text-slate-300">${p.tratamiento.map(t => `<li>${esc(t.paso)}${t.enDias ? ` <span class="text-slate-500">(en ${t.enDias} d)</span>` : ''}${t.repetirCadaDias ? ` <span class="text-slate-500">(repetir cada ${t.repetirCadaDias} d)</span>` : ''}</li>`).join('')}</ol></div>` : ''}
        ${p.prevencion ? `<p class="text-xs text-slate-400"><b class="text-slate-300">Prevención:</b> ${esc(p.prevencion)}</p>` : ''}
        ${p.tratamiento && p.tratamiento.length ? `<button onclick="crearPlanDeTratamiento(${i})" class="w-full flex items-center justify-center gap-1.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm px-4 py-2.5 rounded-xl cursor-pointer"><i data-lucide="alarm-clock-plus" class="w-4 h-4"></i> Crear plan de recordatorios</button>` : ''}
      </div>`).join('')}
    ${r.queMasMirar ? `<div class="rounded-2xl bg-sky-500/10 border border-sky-500/30 p-3 text-xs text-sky-100"><b>Para confirmar, revisá:</b> ${esc(r.queMasMirar)}</div>` : ''}
    <p class="text-[11px] text-slate-500">${esc(r.advertencias || 'Diagnóstico orientativo hecho por IA a partir de una foto. No reemplaza mirar la planta de cerca ni consultar a un especialista si el problema avanza.')}</p>
    ${analisis.loteId ? `<button onclick="guardarAnalisisEnBitacora()" class="w-full text-xs text-slate-300 hover:text-white underline cursor-pointer">Guardar en la bitácora de ${esc(loteNombrePorId(analisis.loteId))}</button>` : ''}`;
}

function crearPlanDeTratamiento(idx) {
  const p = analisis.resultado && analisis.resultado.problemas && analisis.resultado.problemas[idx];
  if (!p) return;
  const plan = _C().planDesdeDiagnostico(p, analisis.loteId || null);
  if (!plan.length) return;
  appState.recordatorios.push(...plan);
  saveState(`plan de tratamiento: ${p.nombre}`);
  showToast(`${plan.length} recordatorio(s) creados para “${p.nombre}”`, 'success', undoAction());
  closeModal('modal-analisis');
  switchTab('cuidados');
}

function guardarAnalisisEnBitacora() {
  const lote = appState.lotes.find(l => l.id === analisis.loteId);
  const r = analisis.resultado;
  if (!lote || !r) return;
  const esIdent = analisis.modo === 'identificacion';
  const detalle = esIdent
    ? `Identificada como ${r.nombreComun || 'n/d'} (${r.nombreCientifico || 'n/d'}), confianza ${r.confianza}%`
    : (r.problemas && r.problemas.length
        ? `Posibles problemas: ${r.problemas.map(p => `${p.nombre} (${p.severidad})`).join(', ')} • Salud ${r.saludPuntaje ?? 'n/d'}/100`
        : `Sin problemas detectados • Salud ${r.saludPuntaje ?? 'n/d'}/100`);
  appState.trazabilidad.unshift({
    id: newLogId(), fecha: getFormattedNow(), loteId: lote.id, loteNombre: lote.nombre,
    tipo: esIdent ? 'Identificación IA' : 'Diagnóstico IA', detalle, esRiego: false, litros: null,
    insumoId: null, insumoNombre: null, cantidadInsumo: 0, unidadInsumo: '', origenRegistro: 'Foto IA'
  });
  saveState(`bitácora ${esIdent ? 'identificación' : 'diagnóstico'} ${lote.nombre}`);
  showToast('Guardado en la bitácora del lote', 'success', undoAction());
}

function agregarIdentificadaComoLote() {
  const r = analisis.resultado;
  if (!r) return;
  if (!appState.salas.length) { showToast('Primero creá un espacio (sala o exterior) para tu planta', 'warning'); closeModal('modal-analisis'); openNewSalaModal(); return; }
  closeModal('modal-analisis');
  openNewLoteModal();
  const nom = document.getElementById('new-lote-nombre'); if (nom) nom.value = r.nombreComun || '';
}

function crearRecordatoriosIdentificada() {
  const r = analisis.resultado;
  if (!r) return;
  const C = _C();
  const nombre = r.nombreComun || 'planta';
  const nuevos = [];
  if (r.riegoCadaDias > 0) nuevos.push(C.crearRecordatorio({ tipo: 'riego', titulo: `Regar ${nombre}`, loteId: analisis.loteId || null, proximo: C.hoyStr(), intervaloDias: r.riegoCadaDias, notas: `Orientativo: ${(r.cuidados && r.cuidados.riego) || ''}`, origen: 'ia' }));
  if (r.fertilizarCadaDias > 0) nuevos.push(C.crearRecordatorio({ tipo: 'fertilizar', titulo: `Fertilizar ${nombre}`, loteId: analisis.loteId || null, proximo: C.sumarDias(C.hoyStr(), 7), intervaloDias: r.fertilizarCadaDias, notas: (r.cuidados && r.cuidados.fertilizacion) || '', origen: 'ia' }));
  if (!nuevos.length) { showToast('La IA no sugirió una frecuencia: creá el recordatorio a mano', 'info'); return; }
  appState.recordatorios.push(...nuevos);
  saveState(`recordatorios de ${nombre}`);
  showToast(`${nuevos.length} recordatorio(s) creados`, 'success', undoAction());
  closeModal('modal-analisis');
  switchTab('cuidados');
}

// ---------------------------------------------------------------------
// MENÚ MÓVIL (cajón lateral con el resto de las secciones)
// ---------------------------------------------------------------------
function abrirMenuMovil() { document.getElementById('modal-menu-movil').classList.remove('hidden'); lucide.createIcons(); }
function cerrarMenuMovil() { document.getElementById('modal-menu-movil').classList.add('hidden'); }
function irDesdeMenu(tab) { cerrarMenuMovil(); switchTab(tab); }

// ---------------------------------------------------------------------
// ARRANQUE: revisión periódica de recordatorios
// ---------------------------------------------------------------------
window.addEventListener('load', () => {
  setInterval(checkCuidadosAlerts, 5 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { checkCuidadosAlerts(); renderCuidados(); } });
  setTimeout(checkCuidadosAlerts, 2500);
});
