// =====================================================================
// Hashishi Grow — Motor de clima y riego para cultivo de exterior
// Datos meteorológicos: Open-Meteo (gratis, sin clave): https://open-meteo.com
// Este archivo lo usan la app (index.html) y el service worker (sw.js).
// =====================================================================
(function (root) {
  'use strict';

  const WEATHER_TTL_MS = 30 * 60 * 1000; // refrescar clima cada 30 min

  // Coeficiente de cultivo (Kc, FAO-56 aproximado) según etapa.
  const KC_POR_ETAPA = {
    'Germinación / Enraizado': 0.45,
    'Vegetativo': 0.85,
    'Floración / Fructificación': 1.1,
    'Cosecha / Curado': 0.6
  };

  // Superficie de canopia aproximada por planta (m²) según etapa.
  const CANOPIA_M2_POR_ETAPA = {
    'Germinación / Enraizado': 0.05,
    'Vegetativo': 0.35,
    'Floración / Fructificación': 0.7,
    'Cosecha / Curado': 0.7
  };

  const NIVELES = {
    alta: { clave: 'alta', etiqueta: 'Riego URGENTE', orden: 3 },
    media: { clave: 'media', etiqueta: 'Riego pronto', orden: 2 },
    baja: { clave: 'baja', etiqueta: 'Sin urgencia', orden: 1 },
    na: { clave: 'na', etiqueta: 'Sin datos', orden: 0 }
  };

  const WEATHER_CODES = {
    0: 'Despejado', 1: 'Mayormente despejado', 2: 'Parcialmente nublado', 3: 'Nublado',
    45: 'Niebla', 48: 'Niebla con escarcha', 51: 'Llovizna débil', 53: 'Llovizna', 55: 'Llovizna intensa',
    61: 'Lluvia débil', 63: 'Lluvia', 65: 'Lluvia fuerte', 66: 'Lluvia helada', 67: 'Lluvia helada fuerte',
    71: 'Nevada débil', 73: 'Nevada', 75: 'Nevada fuerte', 80: 'Chaparrones', 81: 'Chaparrones fuertes',
    82: 'Chaparrones violentos', 95: 'Tormenta', 96: 'Tormenta con granizo', 99: 'Tormenta con granizo fuerte'
  };

  function round(n, d = 1) {
    const f = Math.pow(10, d);
    return Math.round(Number(n || 0) * f) / f;
  }

  function weatherUrl(lat, lon) {
    const p = new URLSearchParams({
      latitude: String(lat),
      longitude: String(lon),
      current: 'temperature_2m,relative_humidity_2m,precipitation,weather_code,wind_speed_10m',
      hourly: 'temperature_2m,relative_humidity_2m,vapour_pressure_deficit,precipitation,precipitation_probability,et0_fao_evapotranspiration',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,et0_fao_evapotranspiration,sunrise,sunset,daylight_duration,sunshine_duration,uv_index_max',
      past_days: '7',
      forecast_days: '5',
      timezone: 'auto'
    });
    return 'https://api.open-meteo.com/v1/forecast?' + p.toString();
  }

  async function fetchWeather(lat, lon) {
    const res = await fetch(weatherUrl(lat, lon));
    if (!res.ok) throw new Error('Open-Meteo respondió ' + res.status);
    const data = await res.json();
    data._fetchedAt = Date.now();
    return data;
  }

  async function geocode(query) {
    const p = new URLSearchParams({ name: query, count: '6', language: 'es', format: 'json' });
    const res = await fetch('https://geocoding-api.open-meteo.com/v1/search?' + p.toString());
    if (!res.ok) throw new Error('No se pudo buscar la ubicación');
    const data = await res.json();
    return (data.results || []).map(r => ({
      nombre: [r.name, r.admin1, r.country].filter(Boolean).join(', '),
      lat: round(r.latitude, 4),
      lon: round(r.longitude, 4)
    }));
  }

  function locationKey(lat, lon) {
    return round(lat, 3) + ',' + round(lon, 3);
  }

  function isFresh(weather) {
    // Si el caché es de una versión anterior (sin datos de luz solar), se vuelve a pedir
    if (!weather || !weather.daily || !weather.daily.daylight_duration) return false;
    return !!(weather._fetchedAt && Date.now() - weather._fetchedAt < WEATHER_TTL_MS);
  }

  function horaDe(iso) {
    return iso ? String(iso).slice(11, 16) : '';
  }

  function fmtHoras(seg) {
    if (seg == null) return '';
    const min = Math.round(seg / 60);
    return Math.floor(min / 60) + ' h ' + String(min % 60).padStart(2, '0') + ' min';
  }

  // Luz solar del día (índice 7 = hoy, porque se piden 7 días pasados)
  function luzSolar(weather, idx = 7) {
    const d = weather && weather.daily;
    if (!d || !d.daylight_duration || d.daylight_duration[idx] == null) return null;
    const luz = d.daylight_duration[idx];
    const ayer = d.daylight_duration[idx - 1];
    const semana = d.daylight_duration[idx - 7];
    const variacionMin = ayer != null ? Math.round((luz - ayer) / 60 * 10) / 10 : null;
    const horas = luz / 3600;
    const alargan = ayer != null && luz - ayer > 12; // más de ~0,2 min por día
    let fotoperiodoNota;
    if (horas >= 14.5 || (horas >= 13 && alargan)) fotoperiodoNota = 'Días largos' + (alargan ? ' y en aumento' : '') + ': las plantas fotoperiódicas siguen en vegetativo.';
    else if (horas >= 13) fotoperiodoNota = 'Los días se acortan: algunas fotoperiódicas pueden empezar a prefloración.';
    else fotoperiodoNota = 'Días cortos: las plantas fotoperiódicas tienden a florecer. Las automáticas no dependen de la luz.';
    return {
      horasLuz: round(horas, 1),
      textoLuz: fmtHoras(luz),
      amanecer: horaDe(d.sunrise && d.sunrise[idx]),
      atardecer: horaDe(d.sunset && d.sunset[idx]),
      horasSol: d.sunshine_duration ? round((d.sunshine_duration[idx] || 0) / 3600, 1) : null,
      uv: d.uv_index_max ? round(d.uv_index_max[idx], 1) : null,
      variacionMin,                       // + se alargan, − se acortan (min por día)
      tendencia: variacionMin == null ? '' : variacionMin > 0.2 ? 'se alargan' : variacionMin < -0.2 ? 'se acortan' : 'estables',
      variacionSemanaMin: semana != null ? Math.round((luz - semana) / 60) : null,
      fotoperiodoTexto: Math.floor(horas) + '/' + (24 - Math.floor(horas)) + ' h (solar)',
      fotoperiodoNota,
      elevacion: weather.elevation != null ? Math.round(weather.elevation) : null,
      zonaHoraria: weather.timezone || ''
    };
  }

  // Convierte "YYYY-MM-DD HH:MM" (hora local del usuario) a milisegundos.
  function parseLocalDate(str) {
    if (!str) return null;
    const m = String(str).match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/);
    if (!m) return null;
    return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)).getTime();
  }

  // Las horas de Open-Meteo vienen en la zona del lugar; usamos utc_offset_seconds.
  function hourlyTimesMs(weather) {
    const off = (weather.utc_offset_seconds || 0) * 1000;
    return (weather.hourly?.time || []).map(t => Date.parse(t + ':00Z') - off);
  }

  function esRegistroDeRiego(log) {
    if (!log) return false;
    if (log.esRiego) return true;
    if (log.tipo === 'Riego / Nutrición') return true;
    return /\briego\s+\d/i.test(log.detalle || '') || /\bLluvia\b/.test(log.tipo || '');
  }

  function ultimoRiegoMs(lote, trazabilidad) {
    let best = null;
    for (const log of trazabilidad || []) {
      if (log.loteId !== lote.id || !esRegistroDeRiego(log)) continue;
      const t = parseLocalDate(log.fecha);
      if (t && (best === null || t > best)) best = t;
    }
    return best;
  }

  // Modelo de balance hídrico simple:
  //   consumo = ET0 × Kc × canopia (litros por planta)
  //   aporte de lluvia = lluvia × superficie que capta (con 80% de eficiencia)
  //   agua disponible = 25% del volumen de maceta, o 30 mm de suelo × canopia.
  function evaluarLote(lote, sala, weather, trazabilidad, ahora = Date.now()) {
    const base = {
      loteId: lote.id,
      nivel: 'na',
      etiqueta: NIVELES.na.etiqueta,
      deficitPct: null,
      litrosPorPlanta: null,
      litrosTotales: null,
      horasDesdeRiego: null,
      motivo: '',
      recomendacion: '',
      lluvia24h: 0,
      probLluvia24h: 0
    };
    if (!sala || sala.tipoEspacio !== 'exterior') {
      return Object.assign(base, { motivo: 'Espacio interior: el riego no depende del clima exterior.' });
    }
    if (!weather || !weather.hourly) {
      return Object.assign(base, { motivo: 'Sin datos de clima todavía. Configurá la ubicación del espacio.' });
    }
    if (['Cosecha / Curado', 'Cosecha', 'Secado', 'Curado', 'Enfrascado'].includes(lote.etapa)) {
      return Object.assign(base, { nivel: 'baja', etiqueta: 'Cosechado', motivo: 'Lote en cosecha/curado: no requiere riego.' });
    }

    const kc = KC_POR_ETAPA[lote.etapa] ?? 0.85;
    const canopia = Number(lote.canopiaM2) > 0 ? Number(lote.canopiaM2) : (CANOPIA_M2_POR_ETAPA[lote.etapa] ?? 0.35);
    const esMaceta = (lote.contenedor || 'maceta') === 'maceta';
    const volumen = Math.max(1, Number(lote.macetaLitros) || 20);
    const superficieMaceta = 0.03 * Math.cbrt(volumen); // m² aprox. de boca de maceta
    const captacion = esMaceta ? Math.max(superficieMaceta, canopia * 0.5) : canopia;
    const aguaDisponible = esMaceta ? volumen * 0.25 : 30 * canopia; // litros por planta

    const times = hourlyTimesMs(weather);
    const et0 = weather.hourly.et0_fao_evapotranspiration || [];
    const lluvia = weather.hourly.precipitation || [];
    const prob = weather.hourly.precipitation_probability || [];

    const riegoMs = ultimoRiegoMs(lote, trazabilidad);
    const inicioLote = parseLocalDate(lote.fechaInicio);
    const desde = riegoMs || Math.max(inicioLote || 0, ahora - 3 * 24 * 3600 * 1000);
    const sinRegistro = !riegoMs;

    let consumo = 0;
    let aporte = 0;
    let lluvia24 = 0;
    let probMax24 = 0;
    let et0Prox24 = 0;
    for (let i = 0; i < times.length; i++) {
      const t = times[i];
      if (t > desde && t <= ahora) {
        consumo += (et0[i] || 0) * kc * canopia;
        aporte += (lluvia[i] || 0) * captacion * 0.8;
      } else if (t > ahora && t <= ahora + 24 * 3600 * 1000) {
        lluvia24 += lluvia[i] || 0;
        probMax24 = Math.max(probMax24, prob[i] || 0);
        et0Prox24 += (et0[i] || 0) * kc * canopia;
      }
    }

    const deficit = Math.max(0, consumo - aporte);
    let fraccion = deficit / aguaDisponible;
    // Si mañana se consume mucho y ya estamos a mitad, adelantamos la alerta.
    const fraccionManana = (deficit + et0Prox24) / aguaDisponible;

    const tmaxHoy = weather.daily?.temperature_2m_max?.[7] ?? null; // índice 7 = hoy (7 días pasados)
    let nivel = fraccion >= 0.75 ? 'alta' : fraccion >= 0.45 ? 'media' : 'baja';
    const motivos = [];
    let secaManana = false;
    if (nivel === 'baja' && fraccionManana >= 0.75) {
      if (fraccion >= 0.3) {
        nivel = 'media';
        motivos.push('con la demanda prevista para las próximas 24 h se va a secar');
      } else {
        secaManana = true; // recién regado: solo se avisa en el texto, sin notificación
      }
    }
    if (tmaxHoy !== null && tmaxHoy >= 33 && nivel === 'media' && fraccion >= 0.55) {
      nivel = 'alta';
      motivos.push(`máxima de ${round(tmaxHoy)}°C hoy`);
    }

    const lluviaUtil24 = lluvia24 * captacion * 0.8;
    let postergar = false;
    // Solo se posterga si la planta todavía tiene reserva (no si ya está seca).
    if (nivel !== 'baja' && fraccion < 0.9 && probMax24 >= 70 && lluviaUtil24 >= deficit * 0.8 && deficit > 0) {
      postergar = true;
      nivel = nivel === 'alta' ? 'media' : 'baja';
      motivos.push(`se esperan ${round(lluvia24)} mm de lluvia (${probMax24}% prob.)`);
    }

    const horas = Math.round((ahora - desde) / 3600000);
    // Reponer lo consumido sin pasar la capacidad del sustrato (+10% de drenaje en maceta)
    const reponer = Math.min(deficit, aguaDisponible);
    const litrosPlanta = esMaceta
      ? Math.max(reponer * 1.1, volumen * 0.1)
      : Math.max(reponer, canopia * 10);                 // ~10 mm mínimo en suelo
    const cantidad = Math.max(1, Number(lote.cantidad) || 1);

    let recomendacion;
    if (nivel === 'alta') {
      recomendacion = `Regá hoy, cuanto antes: ~${round(litrosPlanta)} L por planta (${round(litrosPlanta * cantidad)} L en total). Mejor temprano o al atardecer.`;
    } else if (nivel === 'media') {
      recomendacion = postergar
        ? `Podés esperar a la lluvia; si no llega, regá ~${round(litrosPlanta)} L por planta.`
        : `Planificá el riego en las próximas 12–24 h: ~${round(litrosPlanta)} L por planta (${round(litrosPlanta * cantidad)} L en total).`;
    } else {
      recomendacion = postergar
        ? 'No riegues: la lluvia prevista alcanza.'
        : secaManana
          ? `No hace falta regar hoy. Con el clima previsto, probablemente necesite ~${round(Math.min(deficit + et0Prox24, aguaDisponible) * (esMaceta ? 1.1 : 1))} L por planta mañana.`
          : 'No hace falta regar todavía. Revisá de nuevo mañana.';
    }

    const pct = Math.min(100, Math.round(fraccion * 100));
    const textoDesde = sinRegistro
      ? 'sin riegos registrados (se estiman las últimas ' + horas + ' h)'
      : 'último riego hace ' + (horas < 48 ? horas + ' h' : Math.round(horas / 24) + ' días');
    const motivo = `Agua consumida: ${pct}% de la disponible • ${textoDesde}` + (motivos.length ? ' • ' + motivos.join(' • ') : '');

    return Object.assign(base, {
      nivel,
      etiqueta: NIVELES[nivel].etiqueta,
      deficitPct: pct,
      litrosPorPlanta: round(litrosPlanta),
      litrosTotales: round(litrosPlanta * cantidad),
      horasDesdeRiego: horas,
      sinRegistro,
      motivo,
      recomendacion,
      lluvia24h: round(lluvia24),
      probLluvia24h: probMax24
    });
  }

  // Valores actuales (temp, HR, VPD) para mostrar en la sala.
  function resumenActual(weather) {
    if (!weather) return null;
    const c = weather.current || {};
    const times = hourlyTimesMs(weather);
    const ahora = Date.now();
    let idx = 0;
    for (let i = 0; i < times.length; i++) if (times[i] <= ahora) idx = i;
    const vpd = weather.hourly?.vapour_pressure_deficit?.[idx];
    return {
      temp: round(c.temperature_2m ?? weather.hourly?.temperature_2m?.[idx]),
      humedad: Math.round(c.relative_humidity_2m ?? weather.hourly?.relative_humidity_2m?.[idx] ?? 0),
      vpd: round(vpd ?? 0, 2),
      viento: round(c.wind_speed_10m ?? 0),
      lluviaAhora: round(c.precipitation ?? 0),
      estado: WEATHER_CODES[c.weather_code] || ''
    };
  }

  // Serie de las últimas 24 h y próximas 24 h para el gráfico.
  function serieGrafico(weather) {
    const times = hourlyTimesMs(weather);
    const ahora = Date.now();
    const labels = [], temp = [], humedad = [], vpd = [];
    for (let i = 0; i < times.length; i++) {
      const t = times[i];
      if (t < ahora - 24 * 3600000 || t > ahora + 24 * 3600000) continue;
      if (((i % 3) + 3) % 3 !== 0) continue; // cada 3 h
      const d = new Date(t);
      const hh = String(d.getHours()).padStart(2, '0');
      labels.push((t > ahora ? '+' : '') + hh + ':00');
      temp.push(weather.hourly.temperature_2m[i]);
      humedad.push(weather.hourly.relative_humidity_2m[i]);
      vpd.push(weather.hourly.vapour_pressure_deficit?.[i] ?? null);
    }
    return { labels, temp, humedad, vpd };
  }

  function pronosticoDiario(weather) {
    const d = weather?.daily;
    if (!d) return [];
    const out = [];
    for (let i = 7; i < d.time.length; i++) {
      out.push({
        fecha: d.time[i],
        estado: WEATHER_CODES[d.weather_code?.[i]] || '',
        tmax: round(d.temperature_2m_max?.[i]),
        tmin: round(d.temperature_2m_min?.[i]),
        lluvia: round(d.precipitation_sum?.[i]),
        probLluvia: d.precipitation_probability_max?.[i] ?? 0,
        et0: round(d.et0_fao_evapotranspiration?.[i]),
        horasLuz: d.daylight_duration ? round((d.daylight_duration[i] || 0) / 3600, 1) : null,
        horasSol: d.sunshine_duration ? round((d.sunshine_duration[i] || 0) / 3600, 1) : null,
        uv: d.uv_index_max ? round(d.uv_index_max[i], 1) : null,
        amanecer: horaDe(d.sunrise?.[i]),
        atardecer: horaDe(d.sunset?.[i])
      });
    }
    return out;
  }

  // Evalúa todos los lotes; weatherByKey: { 'lat,lon': weather }
  function evaluarTodo(state, weatherByKey, ahora = Date.now()) {
    const resultados = [];
    for (const lote of state.lotes || []) {
      const sala = (state.salas || []).find(s => s.id === lote.salaId);
      const w = sala && sala.lat != null ? weatherByKey[locationKey(sala.lat, sala.lon)] : null;
      const r = evaluarLote(lote, sala, w, state.trazabilidad || [], ahora);
      r.loteNombre = lote.nombre;
      r.salaNombre = sala ? sala.nombre : '';
      r.esExterior = !!(sala && sala.tipoEspacio === 'exterior');
      resultados.push(r);
    }
    return resultados;
  }

  // Decide qué alertas notificar (sin repetir el mismo nivel en 6 h).
  function alertasANotificar(resultados, registroPrevio, ahora = Date.now()) {
    const registro = Object.assign({}, registroPrevio || {});
    const nuevas = [];
    for (const r of resultados) {
      if (r.nivel !== 'alta' && r.nivel !== 'media') {
        delete registro[r.loteId];
        continue;
      }
      const prev = registro[r.loteId];
      const repetir = !prev || NIVELES[r.nivel].orden > NIVELES[prev.nivel].orden || ahora - prev.at > 6 * 3600000;
      if (repetir) {
        nuevas.push(r);
        registro[r.loteId] = { nivel: r.nivel, at: ahora };
      }
    }
    return { nuevas, registro };
  }

  function textoNotificacion(r) {
    const titulo = (r.nivel === 'alta' ? '💧 Riego URGENTE: ' : '💧 Riego pronto: ') + r.loteNombre;
    const cuerpo = r.recomendacion + (r.salaNombre ? ' (' + r.salaNombre + ')' : '');
    return { titulo, cuerpo };
  }

  root.HashishiRiego = {
    WEATHER_TTL_MS, NIVELES, KC_POR_ETAPA, CANOPIA_M2_POR_ETAPA,
    fetchWeather, geocode, locationKey, isFresh, parseLocalDate, esRegistroDeRiego,
    evaluarLote, evaluarTodo, resumenActual, serieGrafico, pronosticoDiario, luzSolar,
    alertasANotificar, textoNotificacion
  };
})(typeof self !== 'undefined' ? self : this);
