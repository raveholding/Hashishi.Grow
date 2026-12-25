/* Hashishi Grow · Nube privada (Firebase)
   - Cada persona entra con Google o con email y contraseña. Lo de cada uno es privado: usuarios/{uid}/...
   - En cada dispositivo: "¿Quién sos?", PIN propio y huella / rostro para abrir rápido.
   - Los datos se guardan primero en el dispositivo (funciona sin internet) y se sincronizan con la nube.
   - Sin cuenta, la app sigue funcionando como antes (solo en ese dispositivo).
   Firestore: usuarios/{uid}            → ficha (nombre, apellido, celular, email)
              usuarios/{uid}/items/{c}__{id} → { c, j (JSON del registro), t, dev }
              usuarios/{uid}/auditoria/{id}  → registros de auditoría (solo se agregan) */
(function () {
  'use strict';

  const FIREBASE_CONFIG = {
    apiKey: 'AIzaSyC6pkkO-ituSgaQxos37zE7BUw04KhGhq0',
    authDomain: 'hashishi-grow.firebaseapp.com',
    projectId: 'hashishi-grow',
    storageBucket: 'hashishi-grow.firebasestorage.app',
    messagingSenderId: '910061061884',
    appId: '1:910061061884:web:104cc97f8157d4b2e5b979'
  };
  const SDK_VERSION = '12.19.0';
  const COLECCIONES = ['salas', 'lotes', 'productos', 'trazabilidad', 'recordatorios', 'diagnosticos'];
  const CUENTAS_KEY = 'hashishi_grow_cuentas';
  const SOMBRA_PREFIX = 'hashishi_grow_nube_sombra__';
  const MIGRADO_PREFIX = 'hashishi_grow_migrado__';
  const INTENTO_KEY = 'hashishi_grow_nube_intento';
  const DEV_KEY = 'hashishi_grow_dispositivo';
  const MAX_INTENTOS_PIN = 5;

  let A = null;            // adaptador de Firebase (real o de prueba)
  let fbListo = null;      // promesa de carga
  let usuarioFB = null;    // usuario de Firebase con sesión
  let authResuelto = false;
  let uidActivo = null;    // cuenta abierta en la app
  let desbloqueoUid = null; // cuenta elegida en "¿Quién sos?" esperando PIN / huella
  let cancelarEscucha = null;
  let listo = false;       // ya se hizo la primera unión con el servidor
  let ultimoRemoto = null; // último mapa de la nube recibido
  let aplicandoRemoto = false;
  let pendientes = 0;
  let enLinea = navigator.onLine !== false;
  let auditoriaDescargada = false;

  const $ = (id) => document.getElementById(id);
  const escH = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m, t) => { try { showToast(m, t || 'info'); } catch (e) { console.log(m); } };
  const iconos = () => { try { lucide.createIcons(); } catch (e) {} };

  function idDispositivo() {
    let d = localStorage.getItem(DEV_KEY);
    if (!d) { d = 'D' + Math.random().toString(36).slice(2, 8).toUpperCase(); localStorage.setItem(DEV_KEY, d); }
    return d;
  }
  function hash(str) { // FNV-1a (alcanza para comparar versiones)
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16) + ':' + str.length;
  }
  async function sha256(txt) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(txt));
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const desdeB64 = (s) => { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); };

  // ==================== Cuentas guardadas en este dispositivo ====================
  function cuentas() { try { return JSON.parse(localStorage.getItem(CUENTAS_KEY) || '[]') || []; } catch (e) { return []; } }
  function guardarCuentas(l) { localStorage.setItem(CUENTAS_KEY, JSON.stringify(l)); }
  function cuenta(uid) { return cuentas().find((c) => c.uid === uid) || null; }
  function guardarCuenta(c) { const l = cuentas().filter((x) => x.uid !== c.uid); l.unshift(c); guardarCuentas(l); }
  const nombreDe = (c) => [c && c.nombre, c && c.apellido].filter(Boolean).join(' ') || (c && c.email) || 'Mi cuenta';
  const iniciales = (c) => (nombreDe(c).split(/\s+/).map((p) => p[0]).join('').slice(0, 2) || '?').toUpperCase();

  // ==================== Adaptador de Firebase ====================
  function mensajeAuth(e) {
    const m = {
      'auth/invalid-credential': 'Email o contraseña incorrectos', 'auth/wrong-password': 'Contraseña incorrecta',
      'auth/user-not-found': 'No existe una cuenta con ese email', 'auth/too-many-requests': 'Demasiados intentos. Esperá unos minutos o restablecé la contraseña',
      'auth/email-already-in-use': 'Ese email ya tiene cuenta: tocá «Ingresar»', 'auth/weak-password': 'La contraseña debe tener al menos 6 caracteres',
      'auth/invalid-email': 'Email inválido', 'auth/missing-password': 'Escribí la contraseña', 'auth/popup-closed-by-user': 'Se cerró la ventana de Google antes de terminar',
      'auth/network-request-failed': 'Sin conexión a internet', 'auth/unauthorized-domain': 'Esta dirección todavía no está autorizada para ingresar con Google'
    };
    return m[e && e.code] || (e && e.message) || String(e);
  }

  async function crearAdaptadorReal() {
    const B = `https://www.gstatic.com/firebasejs/${SDK_VERSION}/`;
    const [appM, authM, fs] = await Promise.all([import(B + 'firebase-app.js'), import(B + 'firebase-auth.js'), import(B + 'firebase-firestore.js')]);
    const app = appM.initializeApp(FIREBASE_CONFIG);
    const auth = authM.getAuth(app);
    auth.languageCode = 'es';
    let db;
    try { db = fs.initializeFirestore(app, { ignoreUndefinedProperties: true, localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() }) }); }
    catch (e) { db = fs.getFirestore(app); }
    authM.getRedirectResult(auth).catch((e) => mostrarMsg(mensajeAuth(e), true));
    const items = (uid) => fs.collection(db, 'usuarios', uid, 'items');
    return {
      onAuth: (cb) => authM.onAuthStateChanged(auth, cb),
      async google() {
        const p = new authM.GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' });
        try { await authM.signInWithPopup(auth, p); }
        catch (e) {
          if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment', 'auth/cancelled-popup-request'].includes(e.code)) return authM.signInWithRedirect(auth, p);
          throw e;
        }
      },
      email: (em, pw) => authM.signInWithEmailAndPassword(auth, em, pw),
      async crear(em, pw) { const r = await authM.createUserWithEmailAndPassword(auth, em, pw); try { await authM.sendEmailVerification(r.user); } catch (e) {} },
      restablecer: (em) => authM.sendPasswordResetEmail(auth, em),
      salir: () => authM.signOut(auth),
      async leerFicha(uid) { const d = await fs.getDoc(fs.doc(db, 'usuarios', uid)); return d.exists() ? d.data() : null; },
      guardarFicha: (uid, f) => fs.setDoc(fs.doc(db, 'usuarios', uid), Object.assign({}, f, { actualizado: fs.serverTimestamp() }), { merge: true }),
      escuchar(uid, cb, err) {
        return fs.onSnapshot(items(uid), { includeMetadataChanges: true }, (snap) => {
          const mapa = {};
          snap.docs.forEach((d) => { const x = d.data(); if (x && typeof x.j === 'string') mapa[d.id] = x.j; });
          cb({ mapa, desdeCache: snap.metadata.fromCache, pendiente: snap.metadata.hasPendingWrites });
        }, err);
      },
      async escribir(uid, ops) {
        for (let i = 0; i < ops.length; i += 400) {
          const b = fs.writeBatch(db);
          ops.slice(i, i + 400).forEach((o) => {
            const ref = fs.doc(items(uid), o.k);
            if (o.borrar) b.delete(ref); else b.set(ref, { c: o.c, j: o.j, t: Date.now(), dev: idDispositivo() });
          });
          await b.commit();
        }
      },
      async auditoria(uid, entradas) {
        for (let i = 0; i < entradas.length; i += 400) {
          const b = fs.writeBatch(db);
          entradas.slice(i, i + 400).forEach((e) => b.set(fs.doc(db, 'usuarios', uid, 'auditoria', idAuditoria(e)), Object.assign({}, e, { dev: idDispositivo() })));
          await b.commit();
        }
      },
      async leerAuditoria(uid) {
        const q = fs.query(fs.collection(db, 'usuarios', uid, 'auditoria'), fs.orderBy('ts'), fs.limitToLast(5000));
        const s = await fs.getDocs(q);
        return s.docs.map((d) => { const x = d.data(); delete x.dev; delete x.origen; return x; });
      }
    };
  }
  const idAuditoria = (e) => String(e.ts).replace(/[^0-9TZ]/g, '') + '_' + e.hash;

  function cargarFirebase() {
    if (fbListo) return fbListo;
    fbListo = (window.__HASHISHI_FBA_STUB ? Promise.resolve(window.__HASHISHI_FBA_STUB) : crearAdaptadorReal())
      .then((a) => {
        A = a;
        A.onAuth((u) => { usuarioFB = u || null; authResuelto = true; alCambiarAuth(); });
        return A;
      })
      .catch((e) => { console.warn('La nube no cargó', e); A = null; authResuelto = true; actualizarEstado(); pintarLogin(); return null; });
    return fbListo;
  }

  // ==================== Sincronización ====================
  const sanear = (id) => String(id).replace(/[\/\s]/g, '_').slice(0, 300);
  function mapaLocal() {
    const m = {};
    COLECCIONES.forEach((c) => (appState[c] || []).forEach((it) => {
      if (!it || typeof it !== 'object') return;
      if (it.id == null || it.id === '') it.id = c.slice(0, 3).toUpperCase() + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      m[c + '__' + sanear(it.id)] = JSON.stringify(it);
    }));
    m['config__app'] = JSON.stringify(appState.config || {});
    return m;
  }
  function sombra() { try { return JSON.parse(localStorage.getItem(SOMBRA_PREFIX + uidActivo) || '{}') || {}; } catch (e) { return {}; } }
  function guardarSombra(s) { try { localStorage.setItem(SOMBRA_PREFIX + uidActivo, JSON.stringify(s)); } catch (e) {} }

  // Unión de tres vías: dispositivo, nube y la última versión que ambos compartían.
  function unir(remoto) {
    const L = mapaLocal(), S = sombra();
    const subir = [], cambiosLocales = {};
    const claves = new Set([...Object.keys(L), ...Object.keys(remoto), ...Object.keys(S)]);
    claves.forEach((k) => {
      const l = L[k], r = remoto[k], s = S[k];
      const hl = l != null ? hash(l) : null, hr = r != null ? hash(r) : null;
      if (l != null && r != null) {
        if (hl === hr) S[k] = hl;
        else if (hl === s) { cambiosLocales[k] = r; S[k] = hr; }      // cambió en la nube
        else { subir.push({ k, j: l }); S[k] = hl; }                    // cambió acá (o en los dos: gana lo último hecho acá)
      } else if (l != null) {
        if (s && hl === s) { cambiosLocales[k] = null; delete S[k]; } // se borró en otro dispositivo
        else { subir.push({ k, j: l }); S[k] = hl; }                    // nuevo acá
      } else if (r != null) {
        if (s && hr === s) { subir.push({ k, borrar: true }); delete S[k]; } // se borró acá
        else { cambiosLocales[k] = r; S[k] = hr; }                      // nuevo en la nube
      } else delete S[k];
    });
    guardarSombra(S);
    if (Object.keys(cambiosLocales).length) aplicarCambios(cambiosLocales);
    if (subir.length) enviar(subir);
  }

  function aplicarCambios(cambios) {
    const st = JSON.parse(JSON.stringify(appState));
    Object.keys(cambios).forEach((k) => {
      const i = k.indexOf('__'), col = k.slice(0, i), id = k.slice(i + 2), val = cambios[k];
      if (col === 'config') { if (val != null) st.config = JSON.parse(val); return; }
      if (!COLECCIONES.includes(col)) return;
      const arr = Array.isArray(st[col]) ? st[col] : (st[col] = []);
      const pos = arr.findIndex((x) => x && sanear(x.id) === id);
      if (val == null) { if (pos >= 0) arr.splice(pos, 1); }
      else if (pos >= 0) arr[pos] = JSON.parse(val);
      else arr.unshift(JSON.parse(val));
    });
    aplicandoRemoto = true;
    try { applyStateJSON(JSON.stringify(st)); } finally { aplicandoRemoto = false; }
  }

  function enviar(ops) {
    if (!A || !uidActivo) return;
    const uid = uidActivo;
    ops.forEach((o) => { if (!o.c) o.c = o.k.split('__')[0]; });
    pendientes++; actualizarEstado();
    A.escribir(uid, ops)
      .catch((e) => { console.warn('No se pudo subir a la nube', e); toast('No se pudo guardar en la nube: ' + (e.code === 'permission-denied' ? 'sin permiso' : (e.message || e)), 'warning'); })
      .finally(() => { pendientes = Math.max(0, pendientes - 1); actualizarEstado(); });
  }

  function alGuardar() {
    if (aplicandoRemoto || !uidActivo || !listo || !A) return;
    const L = mapaLocal(), S = sombra(), subir = [];
    Object.keys(L).forEach((k) => { const h = hash(L[k]); if (S[k] !== h) { subir.push({ k, j: L[k] }); S[k] = h; } });
    Object.keys(S).forEach((k) => { if (!(k in L)) { subir.push({ k, borrar: true }); delete S[k]; } });
    if (!subir.length) return;
    guardarSombra(S);
    enviar(subir);
  }

  function alAuditar(e) {
    if (!uidActivo || !A) return;
    A.auditoria(uidActivo, [e]).catch(() => {});
  }

  function iniciarSync(uid) {
    detenerSync();
    listo = false; ultimoRemoto = null; auditoriaDescargada = false;
    actualizarEstado();
    cancelarEscucha = A.escuchar(uid, (snap) => {
      if (uid !== uidActivo) return;
      ultimoRemoto = snap.mapa;
      if (!listo) {
        if (snap.desdeCache && enLinea) return; // esperar la respuesta del servidor antes de la primera unión
        if (snap.desdeCache && !enLinea) { actualizarEstado(); return; }
        listo = true;
        unir(snap.mapa);
        actualizarEstado();
        despuesDePrimeraUnion(uid);
        return;
      }
      if (!snap.pendiente) unir(snap.mapa);
      actualizarEstado();
    }, (err) => { console.warn('Escucha de la nube', err); actualizarEstado(); });
  }
  function detenerSync() {
    if (cancelarEscucha) { try { cancelarEscucha(); } catch (e) {} }
    cancelarEscucha = null; listo = false;
  }

  async function despuesDePrimeraUnion(uid) {
    // Auditoría: si este dispositivo no tiene la de la cuenta, se trae de la nube
    try {
      if (!auditoriaDescargada && loadAudit().length <= 1 && A.leerAuditoria) {
        auditoriaDescargada = true;
        const remota = await A.leerAuditoria(uid);
        if (remota.length && uid === uidActivo) {
          const local = loadAudit();
          const vistos = new Set(remota.map((e) => e.hash));
          const todo = remota.concat(local.filter((e) => !vistos.has(e.hash)));
          localStorage.setItem(AUDIT_KEY, JSON.stringify(todo.slice(-5000)));
        }
      }
    } catch (e) {}
    ofrecerMigracion(uid);
  }

  // ==================== Datos sin cuenta → mi cuenta ====================
  function estadoSinCuenta() {
    try { const s = JSON.parse(localStorage.getItem(STORAGE_KEY_BASE) || 'null'); return s && typeof s === 'object' ? s : null; } catch (e) { return null; }
  }
  function resumenSinCuenta() {
    const s = estadoSinCuenta();
    if (!s) return null;
    const n = (k) => (Array.isArray(s[k]) ? s[k].length : 0);
    const total = COLECCIONES.reduce((a, k) => a + n(k), 0);
    if (!total) return null;
    return { total, texto: `${n('salas')} sala(s), ${n('lotes')} planta(s)/lote(s), ${n('productos')} producto(s) y ${n('trazabilidad')} registro(s)` };
  }
  function ofrecerMigracion(uid) {
    if (localStorage.getItem(MIGRADO_PREFIX + uid)) return;
    const r = resumenSinCuenta();
    if (!r) return;
    confirmar({
      titulo: 'Subir los datos de este dispositivo',
      texto: `En este dispositivo hay datos cargados sin cuenta: ${r.texto}. ¿Los subimos a tu cuenta para tenerlos en la nube?`,
      si: 'Subir a mi cuenta', no: 'Ahora no',
      alSi: () => migrar(uid),
      alNo: () => { localStorage.setItem(MIGRADO_PREFIX + uid, 'omitido'); toast('Podés subirlos cuando quieras desde «Mi cuenta y nube».', 'info'); }
    });
  }
  function migrar(uid) {
    const s = estadoSinCuenta();
    if (!s || uid !== uidActivo) return;
    let agregados = 0;
    COLECCIONES.forEach((c) => {
      const arr = Array.isArray(appState[c]) ? appState[c] : (appState[c] = []);
      const ids = new Set(arr.map((x) => x && String(x.id)));
      (Array.isArray(s[c]) ? s[c] : []).forEach((it) => { if (it && !ids.has(String(it.id))) { arr.push(JSON.parse(JSON.stringify(it))); agregados++; } });
    });
    if (s.config && typeof s.config === 'object') appState.config = Object.assign({}, s.config, appState.config || {});
    appState = normalizeState(appState);
    saveState('datos del dispositivo subidos a la cuenta');
    // Auditoría del modo sin cuenta: se guarda en la nube marcada como "local"
    try {
      const aud = JSON.parse(localStorage.getItem(AUDIT_KEY_BASE) || '[]') || [];
      if (aud.length && A) A.auditoria(uid, aud.map((e) => Object.assign({}, e, { origen: 'sin cuenta' }))).catch(() => {});
    } catch (e) {}
    localStorage.setItem(MIGRADO_PREFIX + uid, new Date().toISOString());
    toast(`Listo: ${agregados} registro(s) subidos a tu cuenta. Los datos sin cuenta siguen en este dispositivo.`, 'success');
    pintarCuenta();
  }

  // ==================== Entrar, bloquear, salir ====================
  function usarCuenta(uid) {
    STORAGE_KEY = uid ? STORAGE_KEY_BASE + '__' + uid : STORAGE_KEY_BASE;
    AUDIT_KEY = uid ? AUDIT_KEY_BASE + '__' + uid : AUDIT_KEY_BASE;
    appState = loadState();
    lastSavedJSON = JSON.stringify(appState);
    undoStack = []; redoStack = [];
    try { syncStateToServiceWorker(); } catch (e) {}
  }

  function entrar(uid) {
    const c = cuenta(uid);
    if (!c) return;
    c.ultimo = Date.now(); c.intentos = 0; guardarCuenta(c);
    uidActivo = uid; desbloqueoUid = null;
    usarCuenta(uid);
    activeOperator = nombreDe(c);
    sessionStorage.setItem(SESSION_STORAGE_KEY, activeOperator);
    sessionStorage.setItem(SESSION_UID_KEY, uid);
    $('auth-screen').classList.add('hidden');
    $('main-app-shell').classList.remove('hidden');
    $('sidebar-operator-badge').textContent = activeOperator;
    $('pin-input').value = '';
    modoFormularioPin('local');
    refreshAllUI();
    auditar('Ingreso al sistema', `${activeOperator} · cuenta ${c.email || ''}`);
    toast(`Hola, ${c.nombre || activeOperator}`, 'success');
    if (A && usuarioFB && usuarioFB.uid === uid) iniciarSync(uid);
    actualizarEstado();
  }

  function bloquear() {
    detenerSync();
    uidActivo = null;
    activeOperator = null;
    sessionStorage.removeItem(SESSION_STORAGE_KEY);
    sessionStorage.removeItem(SESSION_UID_KEY);
    usarCuenta(null);
    $('main-app-shell').classList.add('hidden');
    $('auth-screen').classList.remove('hidden');
    try { updateLoginPreviewCards(); } catch (e) {}
    mostrarVista('nube');
    actualizarEstado();
    toast('Sesión cerrada', 'info');
  }

  async function cerrarSesionCuenta() {
    const uid = uidActivo || desbloqueoUid;
    if (uidActivo) { auditar('Cierre de sesión de la cuenta'); bloquear(); }
    if (A) { try { await A.salir(); } catch (e) {} }
    desbloqueoUid = null;
    mostrarVista('nube');
    if (uid) toast('Cerraste la sesión de la cuenta en este dispositivo.', 'info');
  }

  // Firebase avisa cambios de sesión
  function alCambiarAuth() {
    actualizarEstado();
    const quiso = sessionStorage.getItem(INTENTO_KEY);
    if (usuarioFB && quiso) { sessionStorage.removeItem(INTENTO_KEY); despuesDeIngresar(usuarioFB); return; }
    const uidSesion = sessionStorage.getItem(SESSION_UID_KEY);
    if (uidSesion && activeOperator) {
      if (usuarioFB && usuarioFB.uid === uidSesion) {
        if (!uidActivo) { uidActivo = uidSesion; iniciarSync(uidSesion); }
      } else if (!usuarioFB) {
        // La sesión de la cuenta venció: se pide ingresar de nuevo
        uidActivo = uidSesion; bloquear();
        toast('Volvé a ingresar a tu cuenta.', 'warning');
      }
    }
    if (!$('auth-screen').classList.contains('hidden')) pintarLogin();
  }

  async function despuesDeIngresar(u) {
    mostrarMsg('Preparando tu cuenta…');
    let ficha = null;
    try { ficha = await Promise.race([A.leerFicha(u.uid), new Promise((r) => setTimeout(() => r(undefined), 7000))]); } catch (e) { ficha = undefined; }
    const previa = cuenta(u.uid) || {};
    const c = Object.assign({ uid: u.uid }, previa, {
      email: u.email || previa.email || '',
      foto: u.photoURL || previa.foto || '',
      proveedor: (u.providerData && u.providerData[0] && u.providerData[0].providerId === 'google.com') ? 'google' : (previa.proveedor || 'email')
    });
    if (ficha) ['nombre', 'apellido', 'celular'].forEach((k) => { if (ficha[k]) c[k] = ficha[k]; });
    if (!c.nombre && u.displayName) { const p = u.displayName.split(' '); c.nombre = c.nombre || p[0]; c.apellido = c.apellido || p.slice(1).join(' '); }
    guardarCuenta(c);
    mostrarMsg('');
    if (!(ficha && ficha.nombre) || !c.pin) abrirFicha(c, !!(ficha && ficha.nombre));
    else entrar(u.uid);
  }

  // ==================== PIN y huella ====================
  function enDesbloqueo() { return !!desbloqueoUid; }
  async function desbloquearConPin(pin) {
    const c = cuenta(desbloqueoUid);
    if (!c) return;
    if (!c.pin) { abrirFicha(c, true); return; }
    if (usuarioFB && usuarioFB.uid !== c.uid) { pedirIngreso(c); return; }
    const h = await sha256(c.uid + ':' + pin);
    if (h === c.pin) { entrar(c.uid); return; }
    c.intentos = (c.intentos || 0) + 1; guardarCuenta(c);
    $('pin-input').value = '';
    if (c.intentos >= MAX_INTENTOS_PIN) {
      delete c.pin; c.intentos = 0; guardarCuenta(c);
      toast('Demasiados intentos: ingresá de nuevo con tu cuenta y elegí un PIN nuevo.', 'warning');
      if (A) { try { await A.salir(); } catch (e) {} }
      desbloqueoUid = null; mostrarVista('nube');
      return;
    }
    toast(`PIN incorrecto (${MAX_INTENTOS_PIN - c.intentos} intento(s) más)`, 'warning');
  }

  async function bioDisponible() {
    try { return !!(window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()); } catch (e) { return false; }
  }
  async function registrarBio(c) {
    const cred = await navigator.credentials.create({ publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      rp: { name: 'Hashishi Grow', id: location.hostname },
      user: { id: new TextEncoder().encode(c.uid), name: c.email || c.uid, displayName: nombreDe(c) },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
      timeout: 60000
    } });
    c.bio = b64(cred.rawId); guardarCuenta(c);
  }
  async function verificarBio(c) {
    await navigator.credentials.get({ publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      rpId: location.hostname,
      allowCredentials: [{ type: 'public-key', id: desdeB64(c.bio), transports: ['internal'] }],
      userVerification: 'required', timeout: 60000
    } });
  }
  async function desbloquearConBio() {
    const c = cuenta(desbloqueoUid);
    if (!c || !c.bio) return;
    if (usuarioFB && usuarioFB.uid !== c.uid) { pedirIngreso(c); return; }
    try { await verificarBio(c); entrar(c.uid); }
    catch (e) { toast('No se pudo verificar la huella o el rostro. Usá tu PIN.', 'warning'); }
  }

  // ==================== Pantalla de ingreso ====================
  const GOOGLE_SVG = '<svg viewBox="0 0 48 48" class="w-4 h-4"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';
  const BTN_SEC = 'w-full flex items-center justify-center gap-2 py-[clamp(0.55rem,1.6dvh,0.75rem)] rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-emerald-500/60 text-sm font-semibold text-slate-800 dark:text-slate-100 transition cursor-pointer';
  const INPUT = 'w-full min-w-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500';

  function inyectarLogin() {
    const form = $('form-pin-login');
    if (!form || $('auth-nube')) return;
    const panel = document.createElement('div');
    panel.id = 'auth-nube';
    panel.className = 'mt-[clamp(0.75rem,2.5dvh,1.5rem)] space-y-[clamp(0.5rem,1.4dvh,0.75rem)]';
    panel.innerHTML = `
      <div id="nube-quien" class="hidden">
        <p class="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">¿Quién sos?</p>
        <div id="nube-cuentas" class="space-y-1.5 max-h-[28dvh] overflow-y-auto"></div>
      </div>
      <div id="nube-botones" class="space-y-2">
        <p id="nube-titulo-otra" class="hidden text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 pt-1">Otra cuenta</p>
        <button type="button" id="nube-btn-google" class="${BTN_SEC}">${GOOGLE_SVG}<span>Continuar con Google</span></button>
        <button type="button" id="nube-btn-email" class="${BTN_SEC}"><i data-lucide="mail" class="w-4 h-4 text-emerald-500"></i><span>Ingresar con email</span></button>
      </div>
      <form id="nube-form-email" class="hidden space-y-2" autocomplete="on">
        <input id="nube-email" type="email" required autocomplete="username" placeholder="Tu email" class="${INPUT}" />
        <input id="nube-pass" type="password" required minlength="6" autocomplete="current-password" placeholder="Contraseña" class="${INPUT}" />
        <div class="grid grid-cols-2 gap-2">
          <button type="submit" class="py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm cursor-pointer">Ingresar</button>
          <button type="button" id="nube-btn-crear" class="py-2.5 rounded-xl border border-emerald-500/50 text-emerald-700 dark:text-emerald-300 font-semibold text-sm cursor-pointer hover:bg-emerald-500/10">Crear cuenta</button>
        </div>
        <div class="flex items-center justify-between text-xs">
          <button type="button" id="nube-btn-olvido" class="text-slate-500 dark:text-slate-400 hover:text-emerald-600 cursor-pointer">¿Olvidaste la contraseña?</button>
          <button type="button" id="nube-btn-volver-email" class="text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer">Volver</button>
        </div>
      </form>
      <p id="nube-msg" class="hidden text-xs text-center text-slate-500 dark:text-slate-400"></p>
      <div class="text-center pt-1">
        <button type="button" id="nube-btn-local" class="text-xs text-slate-500 dark:text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 underline-offset-2 hover:underline cursor-pointer">Usar sin cuenta (solo en este dispositivo)</button>
      </div>`;
    form.parentNode.insertBefore(panel, form);

    // Encabezado de la cuenta para el desbloqueo con PIN
    const cab = document.createElement('div');
    cab.id = 'nube-desbloqueo';
    cab.className = 'hidden flex items-center gap-3 p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800';
    form.insertBefore(cab, form.firstElementChild);
    // Botón de huella y enlaces del modo cuenta
    const pie = document.createElement('div');
    pie.id = 'nube-pie-pin';
    pie.className = 'hidden space-y-2';
    pie.innerHTML = `<button type="button" id="nube-btn-bio" class="hidden ${BTN_SEC}"><i data-lucide="fingerprint" class="w-4 h-4 text-emerald-500"></i><span>Usar huella o rostro</span></button>
      <div class="flex items-center justify-between text-xs">
        <button type="button" id="nube-btn-otro" class="text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer">← Elegir otra persona</button>
        <button type="button" id="nube-btn-olvido-pin" class="text-slate-500 dark:text-slate-400 hover:text-emerald-600 cursor-pointer">Olvidé mi PIN</button>
      </div>`;
    form.appendChild(pie);
    const volverLocal = document.createElement('div');
    volverLocal.id = 'nube-volver-local';
    volverLocal.className = 'text-center';
    volverLocal.innerHTML = '<button type="button" class="text-xs text-slate-500 dark:text-slate-400 hover:text-emerald-600 cursor-pointer">← Ingresar con mi cuenta</button>';
    form.appendChild(volverLocal);

    $('nube-btn-google').onclick = ingresarGoogle;
    $('nube-btn-email').onclick = () => { $('nube-form-email').classList.remove('hidden'); $('nube-botones').classList.add('hidden'); $('nube-quien').classList.add('hidden'); setTimeout(() => $('nube-email').focus(), 30); };
    $('nube-btn-volver-email').onclick = () => mostrarVista('nube');
    $('nube-form-email').onsubmit = (e) => { e.preventDefault(); ingresarEmail(false); };
    $('nube-btn-crear').onclick = () => ingresarEmail(true);
    $('nube-btn-olvido').onclick = olvideContrasena;
    $('nube-btn-local').onclick = () => mostrarVista('local');
    volverLocal.querySelector('button').onclick = () => mostrarVista('nube');
    $('nube-btn-bio').onclick = desbloquearConBio;
    $('nube-btn-otro').onclick = () => { desbloqueoUid = null; mostrarVista('nube'); };
    $('nube-btn-olvido-pin').onclick = async () => {
      const c = cuenta(desbloqueoUid); if (!c) return;
      delete c.pin; guardarCuenta(c);
      if (A) { try { await A.salir(); } catch (e) {} }
      toast('Ingresá con tu cuenta para elegir un PIN nuevo.', 'info');
      pedirIngreso(c);
    };
  }

  function modoFormularioPin(modo) {
    const sel = $('login-operator-select');
    const filaPerfil = sel ? sel.closest('div.flex') : null;
    const cambiar = $('tab-pin-config') ? $('tab-pin-config').parentElement : null;
    if (filaPerfil) filaPerfil.classList.toggle('hidden', modo === 'nube');
    if (cambiar) cambiar.classList.toggle('hidden', modo === 'nube');
    if ($('nube-desbloqueo')) $('nube-desbloqueo').classList.toggle('hidden', modo !== 'nube');
    if ($('nube-pie-pin')) $('nube-pie-pin').classList.toggle('hidden', modo !== 'nube');
    if ($('nube-volver-local')) $('nube-volver-local').classList.toggle('hidden', modo !== 'local');
  }

  function mostrarVista(v) {
    inyectarLogin();
    const panel = $('auth-nube'); if (!panel) return;
    $('form-pin-config') && $('form-pin-config').classList.add('hidden');
    if (v === 'local') {
      desbloqueoUid = null;
      panel.classList.add('hidden');
      $('form-pin-login').classList.remove('hidden');
      modoFormularioPin('local');
    } else if (v === 'pin') {
      panel.classList.add('hidden');
      $('form-pin-login').classList.remove('hidden');
      modoFormularioPin('nube');
    } else {
      panel.classList.remove('hidden');
      $('form-pin-login').classList.add('hidden');
      $('nube-form-email').classList.add('hidden');
      $('nube-botones').classList.remove('hidden');
      pintarLogin();
    }
    iconos();
  }

  function pintarLogin() {
    if (!$('auth-nube')) return;
    const l = cuentas();
    $('nube-quien').classList.toggle('hidden', !l.length || !$('nube-form-email').classList.contains('hidden'));
    $('nube-titulo-otra').classList.toggle('hidden', !l.length);
    $('nube-cuentas').innerHTML = l.map((c) => {
      const conSesion = usuarioFB && usuarioFB.uid === c.uid;
      const av = c.foto ? `<img src="${escH(c.foto)}" alt="" referrerpolicy="no-referrer" class="w-9 h-9 rounded-full object-cover" />` : `<span class="w-9 h-9 rounded-full bg-emerald-600 text-white text-xs font-bold flex items-center justify-center">${escH(iniciales(c))}</span>`;
      return `<button type="button" data-uid="${escH(c.uid)}" class="nube-cuenta w-full flex items-center gap-3 p-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-emerald-500/60 text-left cursor-pointer transition">
        ${av}<span class="flex-1 min-w-0"><span class="block text-sm font-semibold text-slate-900 dark:text-white truncate">${escH(nombreDe(c))}</span><span class="block text-[11px] text-slate-500 dark:text-slate-400 truncate">${escH(c.email || '')}</span></span>
        <i data-lucide="${conSesion ? (c.bio ? 'fingerprint' : 'lock-keyhole') : 'log-in'}" class="w-4 h-4 text-emerald-500 shrink-0"></i></button>`;
    }).join('');
    $('nube-cuentas').querySelectorAll('.nube-cuenta').forEach((b) => { b.onclick = () => elegirCuenta(b.dataset.uid); });
    const r = resumenSinCuenta();
    $('nube-btn-local').textContent = r ? 'Seguir sin cuenta (los datos de este dispositivo)' : 'Usar sin cuenta (solo en este dispositivo)';
    if (A === null && fbListo && authResuelto) mostrarMsg('Sin conexión con la nube: podés seguir sin cuenta o con tu PIN.');
    iconos();
  }

  function elegirCuenta(uid) {
    const c = cuenta(uid); if (!c) return;
    if (authResuelto && usuarioFB && usuarioFB.uid === uid && c.pin) {
      desbloqueoUid = uid;
      const av = c.foto ? `<img src="${escH(c.foto)}" alt="" referrerpolicy="no-referrer" class="w-10 h-10 rounded-full object-cover" />` : `<span class="w-10 h-10 rounded-full bg-emerald-600 text-white text-sm font-bold flex items-center justify-center">${escH(iniciales(c))}</span>`;
      $('nube-desbloqueo').innerHTML = `${av}<span class="flex-1 min-w-0"><span class="block text-sm font-semibold text-slate-900 dark:text-white truncate">${escH(nombreDe(c))}</span><span class="block text-[11px] text-slate-500 dark:text-slate-400 truncate">Ingresá tu PIN</span></span>`;
      $('nube-btn-bio').classList.toggle('hidden', !c.bio);
      $('pin-input').value = '';
      mostrarVista('pin');
      if (c.bio) setTimeout(desbloquearConBio, 250);
      return;
    }
    if (!authResuelto) { mostrarMsg('Conectando…'); cargarFirebase().then(() => setTimeout(() => elegirCuenta(uid), 50)); return; }
    pedirIngreso(c);
  }

  function pedirIngreso(c) {
    desbloqueoUid = null;
    mostrarVista('nube');
    if (c.proveedor === 'google') { mostrarMsg(`Tocá «Continuar con Google» y elegí ${c.email}.`); return; }
    $('nube-form-email').classList.remove('hidden');
    $('nube-botones').classList.add('hidden');
    $('nube-quien').classList.add('hidden');
    $('nube-email').value = c.email || '';
    mostrarMsg('Ingresá tu contraseña para abrir tu cuenta en este dispositivo.');
    setTimeout(() => $('nube-pass').focus(), 30);
  }

  function mostrarMsg(t, error) {
    const m = $('nube-msg'); if (!m) return;
    m.textContent = t || '';
    m.classList.toggle('hidden', !t);
    m.classList.toggle('text-rose-500', !!error);
  }

  async function ingresarGoogle() {
    mostrarMsg('Abriendo Google…');
    const a = await cargarFirebase();
    if (!a) { mostrarMsg('No hay conexión con la nube. Probá de nuevo con internet.', true); return; }
    sessionStorage.setItem(INTENTO_KEY, '1');
    try { await a.google(); }
    catch (e) { sessionStorage.removeItem(INTENTO_KEY); mostrarMsg(mensajeAuth(e), true); }
  }

  async function ingresarEmail(crear) {
    const em = $('nube-email').value.trim(), pw = $('nube-pass').value;
    if (!/^\S+@\S+\.\S+$/.test(em)) { mostrarMsg('Escribí un email válido.', true); return; }
    if (pw.length < 6) { mostrarMsg('La contraseña debe tener al menos 6 caracteres.', true); return; }
    mostrarMsg(crear ? 'Creando tu cuenta…' : 'Ingresando…');
    const a = await cargarFirebase();
    if (!a) { mostrarMsg('No hay conexión con la nube. Probá de nuevo con internet.', true); return; }
    sessionStorage.setItem(INTENTO_KEY, '1');
    try {
      if (crear) { await a.crear(em, pw); toast('Te mandamos un correo para confirmar tu email.', 'info'); }
      else await a.email(em, pw);
      $('nube-pass').value = '';
    } catch (e) { sessionStorage.removeItem(INTENTO_KEY); mostrarMsg(mensajeAuth(e), true); }
  }

  async function olvideContrasena() {
    const em = $('nube-email').value.trim();
    if (!/^\S+@\S+\.\S+$/.test(em)) { mostrarMsg('Escribí tu email y tocá de nuevo «¿Olvidaste la contraseña?».', true); $('nube-email').focus(); return; }
    const a = await cargarFirebase();
    if (!a) { mostrarMsg('No hay conexión con la nube.', true); return; }
    try { await a.restablecer(em); mostrarMsg('Te mandamos un correo para elegir una contraseña nueva.'); }
    catch (e) { mostrarMsg(mensajeAuth(e), true); }
  }

  // ==================== Ventanas: ficha, cuenta, confirmar ====================
  function modal(id, html) {
    let m = $(id);
    if (!m) {
      m = document.createElement('div');
      m.id = id;
      m.className = 'themed hidden fixed inset-0 z-[60] bg-slate-950/85 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4';
      document.body.appendChild(m);
    }
    m.innerHTML = `<div class="w-full sm:max-w-md max-h-[92dvh] overflow-y-auto overflow-x-hidden bg-slate-900 border border-slate-800 rounded-t-2xl sm:rounded-2xl p-5 shadow-2xl" style="padding-bottom:max(1.25rem, env(safe-area-inset-bottom))">${html}</div>`;
    m.classList.remove('hidden');
    iconos();
    return m;
  }
  const cerrar = (id) => { const m = $(id); if (m) m.classList.add('hidden'); };
  const INPUT_M = 'w-full min-w-0 bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500';
  const LABEL = 'block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1';

  async function abrirFicha(c, fichaCompleta) {
    const bio = await bioDisponible();
    const m = modal('modal-nube-ficha', `
      <div class="flex items-center gap-3 mb-4"><img src="icons/logo-mark.png" alt="" class="w-9 h-9" />
        <div><p class="text-base font-bold text-white">${fichaCompleta ? 'Elegí tu PIN para este dispositivo' : 'Completá tu ficha'}</p><p class="text-xs text-slate-400 truncate">${escH(c.email || '')}</p></div></div>
      <form id="nube-ficha-form" class="space-y-3">
        <div class="${fichaCompleta ? 'hidden' : ''} space-y-3">
          <div class="grid grid-cols-2 gap-2">
            <div class="min-w-0"><label class="${LABEL}">Nombre</label><input id="nf-nombre" class="${INPUT_M}" value="${escH(c.nombre || '')}" autocomplete="given-name" ${fichaCompleta ? '' : 'required'} /></div>
            <div class="min-w-0"><label class="${LABEL}">Apellido</label><input id="nf-apellido" class="${INPUT_M}" value="${escH(c.apellido || '')}" autocomplete="family-name" /></div>
          </div>
          <div><label class="${LABEL}">Celular</label><input id="nf-celular" type="tel" inputmode="tel" class="${INPUT_M}" value="${escH(c.celular || '')}" placeholder="Ej: 387 555 1234" autocomplete="tel" /></div>
        </div>
        <div class="grid grid-cols-2 gap-2">
          <div class="min-w-0"><label class="${LABEL}">PIN (4 a 6 números)</label><input id="nf-pin" type="password" inputmode="numeric" maxlength="6" class="${INPUT_M} font-mono text-center tracking-[0.3em]" required autocomplete="new-password" /></div>
          <div class="min-w-0"><label class="${LABEL}">Repetir PIN</label><input id="nf-pin2" type="password" inputmode="numeric" maxlength="6" class="${INPUT_M} font-mono text-center tracking-[0.3em]" required autocomplete="new-password" /></div>
        </div>
        <p class="text-[11px] text-slate-500 -mt-1">El PIN abre la app rápido en este dispositivo. Es distinto de la contraseña de tu cuenta.</p>
        ${bio ? `<label class="flex items-center gap-2 text-sm text-slate-200 cursor-pointer"><input id="nf-bio" type="checkbox" checked class="w-4 h-4 accent-emerald-500" /> Abrir con huella o rostro</label>` : ''}
        <div class="flex gap-2 pt-1">
          <button type="button" id="nf-cancelar" class="flex-1 py-2.5 rounded-xl bg-slate-800 text-slate-200 text-sm font-semibold cursor-pointer">Cancelar</button>
          <button type="submit" class="flex-[2] py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold cursor-pointer">Guardar y entrar</button>
        </div>
      </form>`);
    $('nf-cancelar').onclick = async () => { cerrar('modal-nube-ficha'); if (A) { try { await A.salir(); } catch (e) {} } mostrarVista('nube'); };
    m.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      const pin = $('nf-pin').value.trim(), pin2 = $('nf-pin2').value.trim();
      if (!/^\d{4,6}$/.test(pin)) { toast('El PIN debe tener entre 4 y 6 números', 'warning'); return; }
      if (pin !== pin2) { toast('Los dos PIN no coinciden', 'warning'); return; }
      if (!fichaCompleta) {
        c.nombre = $('nf-nombre').value.trim(); c.apellido = $('nf-apellido').value.trim(); c.celular = $('nf-celular').value.trim();
        if (!c.nombre) { toast('Escribí tu nombre', 'warning'); return; }
      }
      c.pin = await sha256(c.uid + ':' + pin); c.intentos = 0;
      guardarCuenta(c);
      if (A && !fichaCompleta) A.guardarFicha(c.uid, { nombre: c.nombre, apellido: c.apellido || '', celular: c.celular || '', email: c.email || '' }).catch(() => {});
      if ($('nf-bio') && $('nf-bio').checked && !c.bio) { try { await registrarBio(c); } catch (err) { toast('No se activó la huella o el rostro (podés hacerlo después en «Mi cuenta»).', 'info'); } }
      cerrar('modal-nube-ficha');
      entrar(c.uid);
    };
    setTimeout(() => { const f = fichaCompleta ? $('nf-pin') : $('nf-nombre'); if (f) f.focus(); }, 60);
  }

  function confirmar(o) {
    modal('modal-nube-confirmar', `
      <p class="text-base font-bold text-white mb-2">${escH(o.titulo)}</p>
      <p class="text-sm text-slate-300 mb-5">${escH(o.texto)}</p>
      <div class="flex gap-2">
        <button type="button" id="nc-no" class="flex-1 py-2.5 rounded-xl bg-slate-800 text-slate-200 text-sm font-semibold cursor-pointer">${escH(o.no || 'Cancelar')}</button>
        <button type="button" id="nc-si" class="flex-[2] py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold cursor-pointer">${escH(o.si || 'Aceptar')}</button>
      </div>`);
    $('nc-no').onclick = () => { cerrar('modal-nube-confirmar'); o.alNo && o.alNo(); };
    $('nc-si').onclick = () => { cerrar('modal-nube-confirmar'); o.alSi && o.alSi(); };
  }

  function abrirCuenta() { pintarCuenta(true); }
  async function pintarCuenta(abrir) {
    if (!abrir && (!$('modal-nube-cuenta') || $('modal-nube-cuenta').classList.contains('hidden'))) return;
    const c = uidActivo ? cuenta(uidActivo) : null;
    const est = textoEstado();
    if (!c) {
      const m = modal('modal-nube-cuenta', `
        <div class="flex items-center justify-between mb-3"><p class="text-base font-bold text-white">Mi cuenta y nube</p><button type="button" id="ncu-x" class="p-1.5 rounded-lg bg-slate-800 text-slate-400 cursor-pointer" aria-label="Cerrar"><i data-lucide="x" class="w-4 h-4"></i></button></div>
        <p class="text-sm text-slate-300 mb-4">Estás usando la app <b>sin cuenta</b>: los datos quedan solo en este dispositivo y se pierden si se borra el navegador.</p>
        <p class="text-sm text-slate-300 mb-5">Con una cuenta (Google o email) tus datos se guardan en tu nube privada y los ves en todos tus dispositivos. Nadie más los ve.</p>
        <button type="button" id="ncu-ingresar" class="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold cursor-pointer flex items-center justify-center gap-2"><i data-lucide="cloud" class="w-4 h-4"></i> Ingresar o crear mi cuenta</button>`);
      $('ncu-x').onclick = () => cerrar('modal-nube-cuenta');
      $('ncu-ingresar').onclick = () => { cerrar('modal-nube-cuenta'); auditar('Salida del sistema'); activeOperator = null; sessionStorage.removeItem(SESSION_STORAGE_KEY); $('main-app-shell').classList.add('hidden'); $('auth-screen').classList.remove('hidden'); mostrarVista('nube'); };
      return m;
    }
    const bio = await bioDisponible();
    const r = resumenSinCuenta();
    modal('modal-nube-cuenta', `
      <div class="flex items-center justify-between mb-3"><p class="text-base font-bold text-white">Mi cuenta y nube</p><button type="button" id="ncu-x" class="p-1.5 rounded-lg bg-slate-800 text-slate-400 cursor-pointer" aria-label="Cerrar"><i data-lucide="x" class="w-4 h-4"></i></button></div>
      <div class="flex items-center gap-2 text-xs px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 mb-4"><span class="w-2 h-2 rounded-full ${est.color}"></span><span class="text-slate-200 flex-1">${escH(est.largo)}</span></div>
      <form id="ncu-ficha" class="space-y-3">
        <div class="grid grid-cols-2 gap-2">
          <div class="min-w-0"><label class="${LABEL}">Nombre</label><input id="ncu-nombre" class="${INPUT_M}" value="${escH(c.nombre || '')}" required /></div>
          <div class="min-w-0"><label class="${LABEL}">Apellido</label><input id="ncu-apellido" class="${INPUT_M}" value="${escH(c.apellido || '')}" /></div>
        </div>
        <div><label class="${LABEL}">Celular</label><input id="ncu-celular" type="tel" inputmode="tel" class="${INPUT_M}" value="${escH(c.celular || '')}" /></div>
        <div><label class="${LABEL}">Email de la cuenta</label><input class="${INPUT_M} opacity-70" value="${escH(c.email || '')}" disabled /></div>
        <button type="submit" class="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold cursor-pointer">Guardar ficha</button>
      </form>
      <div class="border-t border-slate-800 my-4"></div>
      <div class="space-y-2">
        ${r ? `<button type="button" id="ncu-migrar" class="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-sm text-slate-100 text-left cursor-pointer"><i data-lucide="cloud-upload" class="w-4 h-4 text-sky-400 shrink-0"></i><span class="min-w-0">Subir los datos sin cuenta de este dispositivo<span class="block text-[11px] text-slate-400">${escH(r.texto)}</span></span></button>` : ''}
        ${bio ? `<button type="button" id="ncu-bio" class="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-sm text-slate-100 text-left cursor-pointer"><i data-lucide="fingerprint" class="w-4 h-4 text-emerald-400 shrink-0"></i>${c.bio ? 'Quitar huella / rostro de este dispositivo' : 'Activar huella / rostro en este dispositivo'}</button>` : ''}
        <button type="button" id="ncu-pin" class="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-sm text-slate-100 text-left cursor-pointer"><i data-lucide="key-round" class="w-4 h-4 text-amber-400 shrink-0"></i>Cambiar mi PIN</button>
        <form id="ncu-pin-form" class="hidden grid grid-cols-3 gap-2">
          <input id="ncu-pin-actual" type="password" inputmode="numeric" maxlength="6" placeholder="Actual" class="${INPUT_M} font-mono text-center" required />
          <input id="ncu-pin-nuevo" type="password" inputmode="numeric" maxlength="6" placeholder="Nuevo" class="${INPUT_M} font-mono text-center" required />
          <button type="submit" class="rounded-xl bg-emerald-600 text-white text-sm font-semibold cursor-pointer">Guardar</button>
        </form>
        <button type="button" id="ncu-salir" class="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-sm text-rose-300 text-left cursor-pointer"><i data-lucide="log-out" class="w-4 h-4 shrink-0"></i>Cerrar sesión de la cuenta en este dispositivo</button>
      </div>
      <p class="text-[11px] text-slate-500 mt-4">Tus datos son privados: solo vos podés verlos con tu cuenta.</p>`);
    $('ncu-x').onclick = () => cerrar('modal-nube-cuenta');
    $('ncu-ficha').onsubmit = (e) => {
      e.preventDefault();
      c.nombre = $('ncu-nombre').value.trim(); c.apellido = $('ncu-apellido').value.trim(); c.celular = $('ncu-celular').value.trim();
      if (!c.nombre) return;
      guardarCuenta(c);
      activeOperator = nombreDe(c);
      sessionStorage.setItem(SESSION_STORAGE_KEY, activeOperator);
      $('sidebar-operator-badge').textContent = activeOperator;
      if (A) A.guardarFicha(c.uid, { nombre: c.nombre, apellido: c.apellido, celular: c.celular, email: c.email || '' }).catch(() => toast('La ficha se guardó en este dispositivo; se sube a la nube al tener conexión.', 'info'));
      auditar('Ficha de usuario actualizada', nombreDe(c));
      toast('Ficha guardada', 'success');
    };
    if ($('ncu-migrar')) $('ncu-migrar').onclick = () => { cerrar('modal-nube-cuenta'); migrar(uidActivo); };
    if ($('ncu-bio')) $('ncu-bio').onclick = async () => {
      if (c.bio) { delete c.bio; guardarCuenta(c); toast('Huella / rostro quitado de este dispositivo', 'info'); }
      else { try { await registrarBio(c); toast('Listo: ya podés abrir con huella o rostro', 'success'); } catch (e) { toast('No se pudo activar la huella o el rostro', 'warning'); } }
      pintarCuenta();
    };
    $('ncu-pin').onclick = () => $('ncu-pin-form').classList.toggle('hidden');
    $('ncu-pin-form').onsubmit = async (e) => {
      e.preventDefault();
      const act = $('ncu-pin-actual').value.trim(), nue = $('ncu-pin-nuevo').value.trim();
      if (c.pin && (await sha256(c.uid + ':' + act)) !== c.pin) { toast('El PIN actual no es correcto', 'warning'); return; }
      if (!/^\d{4,6}$/.test(nue)) { toast('El PIN nuevo debe tener entre 4 y 6 números', 'warning'); return; }
      c.pin = await sha256(c.uid + ':' + nue); guardarCuenta(c);
      $('ncu-pin-form').classList.add('hidden');
      auditar('Cambio de PIN');
      toast('PIN actualizado', 'success');
    };
    $('ncu-salir').onclick = () => { cerrar('modal-nube-cuenta'); cerrarSesionCuenta(); };
  }

  // ==================== Estado visible ====================
  function textoEstado() {
    if (!uidActivo) return { corto: 'Solo este dispositivo', largo: 'Sin cuenta: los datos quedan solo en este dispositivo.', color: 'bg-slate-400', movil: 'sin cuenta' };
    if (!A) return { corto: 'Nube: conectando…', largo: 'Conectando con la nube…', color: 'bg-amber-400', movil: '…' };
    if (!enLinea) return { corto: 'Sin internet · guardado acá', largo: 'Sin internet: los cambios quedan guardados acá y se suben solos al volver la conexión.', color: 'bg-amber-400', movil: 'sin internet' };
    if (!listo) return { corto: 'Nube: sincronizando…', largo: 'Sincronizando con tu nube…', color: 'bg-sky-400 animate-pulse', movil: '…' };
    if (pendientes) return { corto: 'Nube: guardando…', largo: 'Guardando cambios en tu nube…', color: 'bg-sky-400 animate-pulse', movil: 'guardando' };
    return { corto: 'Nube: al día', largo: 'Tu nube privada está al día.', color: 'bg-emerald-400', movil: 'al día' };
  }
  function actualizarEstado() {
    const e = textoEstado();
    if ($('nube-estado-texto')) $('nube-estado-texto').textContent = e.corto;
    if ($('nube-estado-punto')) $('nube-estado-punto').className = 'w-2 h-2 shrink-0 rounded-full ' + e.color;
    if ($('nube-estado-movil')) $('nube-estado-movil').textContent = e.movil;
  }
  window.addEventListener('online', () => { enLinea = true; actualizarEstado(); if (uidActivo && listo && ultimoRemoto) unir(ultimoRemoto); });
  window.addEventListener('offline', () => { enLinea = false; actualizarEstado(); });

  // ==================== Arranque ====================
  function iniciar() {
    inyectarLogin();
    const uidSesion = sessionStorage.getItem(SESSION_UID_KEY);
    if (uidSesion && activeOperator) uidActivo = null; // se confirma cuando Firebase responde (alCambiarAuth)
    if ($('auth-screen') && !$('auth-screen').classList.contains('hidden')) mostrarVista('nube');
    actualizarEstado();
    cargarFirebase();
  }

  window.HashishiNube = {
    mostrarLogin: () => mostrarVista('nube'),
    alGuardar, alAuditar, enDesbloqueo, desbloquearConPin, bloquear, abrirCuenta, cerrarSesionCuenta,
    activa: () => !!uidActivo || !!sessionStorage.getItem(SESSION_UID_KEY),
    estado: () => ({ uid: uidActivo, listo, pendientes, enLinea, clave: STORAGE_KEY }),
    _unir: unir
  };
  if (document.readyState === 'complete') iniciar(); else window.addEventListener('load', iniciar);
})();
