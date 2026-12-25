/* Hashishi Grow · Nube privada (Firebase)
   - Cada persona entra con Google o con email y contraseña. Lo de cada uno es privado: usuarios/{uid}/...
   - En cada dispositivo: "¿Quién sos?", PIN propio y huella / rostro para abrir rápido.
   - Los datos se guardan primero en el dispositivo (funciona sin internet) y se sincronizan con la nube.
   - Sin cuenta, la app sigue funcionando como antes (solo en ese dispositivo).
   Firestore: usuarios/{uid}            → ficha (nombre, apellido, celular, email)
              usuarios/{uid}/items/{c}__{id} → { c, j (JSON del registro), t, dev }
              usuarios/{uid}/auditoria/{id}  → registros de auditoría (solo se agregan)
              salas/{sid}                    → sala compartida { dueno, nombre, correos[], lectores[] }
              salas/{sid}/items/{c}__{id}    → la sala, sus plantas, su bitácora y sus recordatorios */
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
  let ambitos = {};        // { personal | sid: { listo, remoto, cancelar } }
  let compartidas = {};    // salas compartidas que puedo ver: { sid: { dueno, nombre, correos, lectores } }
  let salasEstado = 'cargando'; // cargando | ok | no-disponible
  let cancelarSalas = null;
  const cerrandose = new Set(); // salas que estoy dejando de compartir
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
      'auth/invalid-email': 'Email inválido', 'auth/missing-password': 'Escribí la contraseña', 'auth/popup-closed-by-user': 'Se cerró la ventana de Google antes de terminar', 'auth/cancelled-popup-request': 'Se cerró la ventana de Google', 'auth/popup-blocked': 'El navegador bloqueó la ventana de Google: permití ventanas emergentes para este sitio y tocá «Google» de nuevo',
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
    const itemsDe = (amb) => amb.tipo === 'sala' ? fs.collection(db, 'salas', amb.id, 'items') : fs.collection(db, 'usuarios', amb.id, 'items');
    return {
      onAuth: (cb) => authM.onAuthStateChanged(auth, cb),
      google() {
        const p = new authM.GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' });
        return authM.signInWithPopup(auth, p);
      },
      email: (em, pw) => authM.signInWithEmailAndPassword(auth, em, pw),
      async crear(em, pw) { const r = await authM.createUserWithEmailAndPassword(auth, em, pw); try { await authM.sendEmailVerification(r.user); } catch (e) {} return r; },
      reenviarVerificacion: () => authM.sendEmailVerification(auth.currentUser),
      async revisarVerificacion() { await auth.currentUser.reload(); if (auth.currentUser.emailVerified) await auth.currentUser.getIdToken(true); return auth.currentUser; },
      restablecer: (em) => authM.sendPasswordResetEmail(auth, em),
      salir: () => authM.signOut(auth),
      async leerFicha(uid) { const d = await fs.getDoc(fs.doc(db, 'usuarios', uid)); return d.exists() ? d.data() : null; },
      guardarFicha: (uid, f) => fs.setDoc(fs.doc(db, 'usuarios', uid), Object.assign({}, f, { actualizado: fs.serverTimestamp() }), { merge: true }),
      // amb: { tipo: 'personal', id: uid } o { tipo: 'sala', id: sid }
      escuchar(amb, cb, err) {
        return fs.onSnapshot(itemsDe(amb), { includeMetadataChanges: true }, (snap) => {
          const mapa = {};
          snap.docs.forEach((d) => { const x = d.data(); if (x && typeof x.j === 'string') mapa[d.id] = x.j; });
          cb({ mapa, desdeCache: snap.metadata.fromCache, pendiente: snap.metadata.hasPendingWrites });
        }, err);
      },
      async escribir(amb, ops) {
        for (let i = 0; i < ops.length; i += 400) {
          const b = fs.writeBatch(db);
          ops.slice(i, i + 400).forEach((o) => {
            const ref = fs.doc(itemsDe(amb), o.k);
            if (o.borrar) b.delete(ref); else b.set(ref, { c: o.c, j: o.j, t: Date.now(), dev: idDispositivo() });
          });
          await b.commit();
        }
      },
      // Salas compartidas: las mías y las que otros compartieron con mi email
      escucharSalas(uid, email, cb, err) {
        const partes = [null, null];
        const col = fs.collection(db, 'salas');
        const consultas = [fs.where('dueno', '==', uid)];
        if (email) consultas.push(fs.where('correos', 'array-contains', email)); else partes[1] = { m: {}, cache: false };
        const bajas = consultas.map((w, i) => fs.onSnapshot(fs.query(col, w), { includeMetadataChanges: true }, (snap) => {
          const m = {};
          snap.docs.forEach((d) => { if (!(d.metadata.hasPendingWrites && !(d.id in (partes[i] ? partes[i].m : {})))) m[d.id] = d.data(); });
          partes[i] = { m, cache: snap.metadata.fromCache };
          if (partes[0] && partes[1]) cb({ salas: Object.assign({}, partes[1].m, partes[0].m), desdeCache: partes[0].cache || partes[1].cache });
        }, err));
        return () => bajas.forEach((f) => f());
      },
      guardarSala: (sid, d) => fs.setDoc(fs.doc(db, 'salas', sid), d),
      actualizarSala: (sid, d) => fs.updateDoc(fs.doc(db, 'salas', sid), d),
      quitarmeDeSala: (sid, email) => fs.updateDoc(fs.doc(db, 'salas', sid), { correos: fs.arrayRemove(email), lectores: fs.arrayRemove(email) }),
      borrarSala: (sid) => fs.deleteDoc(fs.doc(db, 'salas', sid)),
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
  // Cada registro va a un solo lugar: "personal" (mi nube) o una sala compartida (sid).
  // Las plantas, la bitácora y los recordatorios siguen a su sala.
  function mapasLocales() {
    const mapas = { personal: {} };
    const salaDe = {}, loteDe = {};
    (appState.salas || []).forEach((x) => { if (x && x.compartida && x.compartida.id) salaDe[x.id] = x.compartida.id; });
    (appState.lotes || []).forEach((l) => { if (l && salaDe[l.salaId]) loteDe[l.id] = salaDe[l.salaId]; });
    COLECCIONES.forEach((c) => (appState[c] || []).forEach((it) => {
      if (!it || typeof it !== 'object') return;
      if (it.id == null || it.id === '') it.id = c.slice(0, 3).toUpperCase() + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      let amb = 'personal';
      if (c === 'salas') amb = salaDe[it.id] || amb;
      else if (c === 'lotes') amb = loteDe[it.id] || amb;
      else if (c === 'trazabilidad' || c === 'recordatorios') amb = loteDe[it.loteId] || amb;
      (mapas[amb] = mapas[amb] || {})[c + '__' + sanear(it.id)] = JSON.stringify(it);
    }));
    mapas.personal['config__app'] = JSON.stringify(appState.config || {});
    return mapas;
  }
  const claveSombra = (amb) => SOMBRA_PREFIX + uidActivo + (amb === 'personal' ? '' : '__' + amb);
  function sombra(amb) { try { return JSON.parse(localStorage.getItem(claveSombra(amb)) || '{}') || {}; } catch (e) { return {}; } }
  function guardarSombra(amb, s) { try { localStorage.setItem(claveSombra(amb), JSON.stringify(s)); } catch (e) {} }

  // Un registro que se está mudando a una sala compartida todavía no lista no se borra del lugar anterior
  function mudandose(k, amb, mapas) {
    return Object.keys(mapas).some((o) => o !== amb && k in mapas[o] && !(ambitos[o] && ambitos[o].listo));
  }

  // La sala compartida entera desapareció de acá (borrar todo, importar un respaldo): no se borra para los demás
  const faltaSala = (amb, L, S) => amb !== 'personal' && !Object.keys(L).some((k) => k.startsWith('salas__')) && Object.keys(S).some((k) => k.startsWith('salas__'));

  // Unión de tres vías: dispositivo, nube y la última versión que ambos compartían.
  function unir(amb, remoto) {
    const mapas = mapasLocales(), L = mapas[amb] || {}, S = sombra(amb);
    const subir = [], cambiosLocales = {};
    if (esLector(amb)) { reponer(amb, remoto); return; }
    if (faltaSala(amb, L, S)) Object.keys(S).forEach((k) => { delete S[k]; });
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
        if (s) {
          if (mudandose(k, amb, mapas)) return;
          if (hr === s) { subir.push({ k, borrar: true }); delete S[k]; } // se borró acá
          else { cambiosLocales[k] = r; S[k] = hr; }
        } else { cambiosLocales[k] = r; S[k] = hr; }                    // nuevo en la nube
      } else delete S[k];
    });
    guardarSombra(amb, S);
    if (Object.keys(cambiosLocales).length) aplicarCambios(cambiosLocales, amb);
    if (subir.length) enviar(amb, subir);
  }

  function aplicarA(st, cambios, amb) {
    Object.keys(cambios).forEach((k) => {
      const i = k.indexOf('__'), col = k.slice(0, i), id = k.slice(i + 2), val = cambios[k];
      if (col === 'config') { if (val != null) st.config = JSON.parse(val); return; }
      if (!COLECCIONES.includes(col)) return;
      const arr = Array.isArray(st[col]) ? st[col] : (st[col] = []);
      const pos = arr.findIndex((x) => x && sanear(x.id) === id);
      if (val == null) { if (pos >= 0) arr.splice(pos, 1); }
      else if (pos >= 0) arr[pos] = JSON.parse(val);
      else arr.unshift(JSON.parse(val));
      if (col === 'trazabilidad' && val != null && pos < 0) arr.sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));
    });
    return st;
  }
  function aplicarCambios(cambios, amb) {
    // También se aplica a la pila de "Deshacer", para que deshacer algo mío no borre lo que cargó otra persona
    [undoStack, redoStack].forEach((pila) => pila.forEach((e) => { try { e.json = JSON.stringify(aplicarA(JSON.parse(e.json), cambios, amb)); } catch (err) {} }));
    const st = aplicarA(JSON.parse(JSON.stringify(appState)), cambios, amb);
    aplicandoRemoto = true;
    try { applyStateJSON(JSON.stringify(st)); } finally { aplicandoRemoto = false; }
  }

  // "Solo ver": lo que llega de la nube manda siempre
  function reponer(amb, remoto) {
    const L = mapasLocales()[amb] || {}, S = sombra(amb), cambios = {};
    new Set([...Object.keys(L), ...Object.keys(remoto)]).forEach((k) => {
      if (remoto[k] == null) cambios[k] = null;
      else if (L[k] !== remoto[k] && !(S[k] && S[k] === hash(L[k] || '') && S['r:' + k] === hash(remoto[k]))) cambios[k] = remoto[k];
    });
    if (Object.keys(cambios).length) aplicarCambios(cambios, amb);
    const N = mapasLocales()[amb] || {}, S2 = {};
    Object.keys(N).forEach((k) => { S2[k] = hash(N[k]); if (remoto[k] != null) S2['r:' + k] = hash(remoto[k]); });
    guardarSombra(amb, S2);
  }

  function enviar(amb, ops) {
    if (!A || !uidActivo) return;
    const destino = amb === 'personal' ? { tipo: 'personal', id: uidActivo } : { tipo: 'sala', id: amb };
    ops.forEach((o) => { if (!o.c) o.c = o.k.split('__')[0]; });
    pendientes++; actualizarEstado();
    A.escribir(destino, ops)
      .catch((e) => {
        console.warn('No se pudo subir a la nube', e);
        if (amb !== 'personal' && !compartidas[amb]) return; // la sala se dejó de compartir mientras se guardaba
        toast('No se pudo guardar en la nube: ' + (e.code === 'permission-denied' ? 'sin permiso' : (e.message || e)), 'warning');
      })
      .finally(() => { pendientes = Math.max(0, pendientes - 1); actualizarEstado(); });
  }

  function alGuardar() {
    if (aplicandoRemoto || !uidActivo || !A) return;
    const mapas = mapasLocales();
    let soloVer = false;
    Object.keys(ambitos).forEach((amb) => {
      if (!ambitos[amb].listo) return;
      const L = mapas[amb] || {}, S = sombra(amb), subir = [];
      if (esLector(amb)) {
        const claves = Object.keys(S).filter((k) => !k.startsWith('r:'));
        if (Object.keys(L).some((k) => S[k] !== hash(L[k])) || claves.some((k) => !(k in L))) {
          soloVer = true;
          guardarSombra(amb, {});
          setTimeout(() => { if (ambitos[amb] && ambitos[amb].remoto) reponer(amb, ambitos[amb].remoto); }, 0);
        }
        return;
      }
      if (faltaSala(amb, L, S)) {
        guardarSombra(amb, {});
        setTimeout(() => { if (ambitos[amb] && ambitos[amb].remoto) unir(amb, ambitos[amb].remoto); }, 0);
        toast('Las salas compartidas no se borran así: usá «Dejar de compartir».', 'warning');
        return;
      }
      Object.keys(L).forEach((k) => { const h = hash(L[k]); if (S[k] !== h) { subir.push({ k, j: L[k] }); S[k] = h; } });
      Object.keys(S).forEach((k) => { if (!(k in L) && !mudandose(k, amb, mapas)) { subir.push({ k, borrar: true }); delete S[k]; } });
      if (!subir.length) return;
      guardarSombra(amb, S);
      enviar(amb, subir);
    });
    if (soloVer) toast('En esa sala tenés permiso de solo ver: el cambio no se guardó.', 'warning');
  }

  function alAuditar(e) {
    if (!uidActivo || !A) return;
    A.auditoria(uidActivo, [e]).catch(() => {});
  }

  function abrirAmbito(uid, amb) {
    if (ambitos[amb]) return;
    const yo = ambitos[amb] = { listo: false, remoto: null, cancelar: null };
    const destino = amb === 'personal' ? { tipo: 'personal', id: uid } : { tipo: 'sala', id: amb };
    yo.cancelar = A.escuchar(destino, (snap) => {
      if (uid !== uidActivo || ambitos[amb] !== yo) return;
      yo.remoto = snap.mapa;
      if (!yo.listo) {
        if (snap.desdeCache) { actualizarEstado(); return; } // la primera unión espera la respuesta del servidor
        yo.listo = true;
        if (amb === 'personal') listo = true;
        unir(amb, snap.mapa);
        if (amb === 'personal') despuesDePrimeraUnion(uid); else alGuardar();
      } else if (!snap.pendiente) unir(amb, snap.mapa);
      actualizarEstado();
    }, (err) => {
      console.warn('Escucha de la nube', amb, err);
      if (ambitos[amb] !== yo) return;
      delete ambitos[amb];
      if (amb !== 'personal') setTimeout(() => { if (uid === uidActivo && compartidas[amb]) abrirAmbito(uid, amb); }, 4000);
      actualizarEstado();
    });
  }
  function cerrarAmbito(amb) {
    const x = ambitos[amb]; if (!x) return;
    delete ambitos[amb];
    if (x.cancelar) { try { x.cancelar(); } catch (e) {} }
  }

  function iniciarSync(uid) {
    detenerSync();
    auditoriaDescargada = false;
    actualizarEstado();
    abrirAmbito(uid, 'personal');
    const email = (usuarioFB && usuarioFB.email) || '';
    if (A.escucharSalas) cancelarSalas = A.escucharSalas(uid, usuarioFB && usuarioFB.emailVerified ? email : '', (r) => {
      if (uid !== uidActivo) return;
      const antes = compartidas;
      cerrandose.forEach((sid) => { delete r.salas[sid]; });
      compartidas = r.salas;
      Object.keys(compartidas).forEach((sid) => {
        const era = antes[sid], es = compartidas[sid];
        if (!ambitos[sid]) {
          abrirAmbito(uid, sid);
          if (es.dueno !== uid && !localStorage.getItem(SOMBRA_PREFIX + uid + '__' + sid)) toast(`${es.duenoNombre || 'Alguien'} compartió con vos la sala «${es.nombre}»`, 'success');
        } else if (era && es.dueno !== uid && (era.lectores || []).includes(email) !== (es.lectores || []).includes(email)) {
          guardarSombra(sid, {}); // cambió mi permiso
          if (ambitos[sid].listo && ambitos[sid].remoto) reponer(sid, ambitos[sid].remoto);
          if (!esLector(sid)) { const N = mapasLocales()[sid] || {}, S = {}; Object.keys(N).forEach((k) => { S[k] = hash(N[k]); }); guardarSombra(sid, S); }
        }
      });
      if (!r.desdeCache) { salasEstado = 'ok'; limpiarSalasPerdidas(uid); }
      try { renderSalasYLotes(); } catch (e) {}
      pintarCompartir();
    }, (err) => { console.warn('Salas compartidas no disponibles', err); salasEstado = 'no-disponible'; pintarCompartir(); });
  }
  function detenerSync() {
    Object.keys(ambitos).forEach(cerrarAmbito);
    if (cancelarSalas) { try { cancelarSalas(); } catch (e) {} }
    cancelarSalas = null; compartidas = {}; salasEstado = 'cargando'; listo = false;
  }

  // Salas que ya no se comparten: si era mía vuelve a mi nube; si era de otra persona, sale de este dispositivo
  function limpiarSalasPerdidas(uid) {
    const perdidas = (appState.salas || []).filter((x) => x.compartida && x.compartida.id && !compartidas[x.compartida.id]);
    if (!perdidas.length) return;
    const quitar = {};
    perdidas.forEach((x) => {
      const sid = x.compartida.id;
      cerrarAmbito(sid);
      localStorage.removeItem(claveSombra(sid));
      if (x.compartida.dueno === uid) { delete x.compartida; return; }
      Object.keys(mapasLocales()[sid] || {}).forEach((k) => { quitar[k] = null; });
      toast(`La sala «${x.nombre}» ya no está compartida con vos`, 'info');
    });
    undoStack = []; redoStack = [];
    aplicarCambios(quitar);
    alGuardar();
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
      (Array.isArray(s[c]) ? s[c] : []).forEach((it) => { if (it && !ids.has(String(it.id))) { const n = JSON.parse(JSON.stringify(it)); delete n.compartida; arr.push(n); agregados++; } });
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
    try { localStorage.setItem(ULTIMO_PERFIL_KEY, 'nube:' + uid); } catch (e) {}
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
    mostrarVista('inicio');
    actualizarEstado();
    toast('Sesión cerrada', 'info');
  }

  async function cerrarSesionCuenta() {
    const uid = uidActivo || desbloqueoUid;
    if (uidActivo) { auditar('Cierre de sesión de la cuenta'); bloquear(); }
    if (A) { try { await A.salir(); } catch (e) {} }
    desbloqueoUid = null;
    mostrarVista('inicio');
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

  // Si la cuenta ya tenía la sesión abierta, Firebase no vuelve a avisar: se sigue desde acá
  function trasIngreso(res) {
    if (!sessionStorage.getItem(INTENTO_KEY)) return; // ya lo tomó alCambiarAuth
    if (res && res.user) { usuarioFB = res.user; authResuelto = true; }
    alCambiarAuth();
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
    if (ficha) ['nombre', 'apellido', 'celular', 'rol', 'color'].forEach((k) => { if (ficha[k]) c[k] = ficha[k]; });
    if (!c.nombre && u.displayName) { const p = u.displayName.split(' '); c.nombre = c.nombre || p[0]; c.apellido = c.apellido || p.slice(1).join(' '); }
    guardarCuenta(c);
    mostrarMsg('');
    const completa = !!((ficha && ficha.nombre) || (ficha === undefined && c.nombre && c.pin));
    if (!completa || !c.pin) abrirFicha(c, completa);
    else entrar(u.uid);
  }

  // ==================== PIN y huella ====================
  // Se entra siempre por la pantalla de PIN. En "Perfil" aparecen los perfiles sin cuenta y las cuentas de la nube.
  const ULTIMO_PERFIL_KEY = 'hashishi_grow_ultimo_perfil';
  function enDesbloqueo() { return !!desbloqueoUid; }
  async function esperarAuth() {
    cargarFirebase();
    for (let i = 0; i < 60 && !authResuelto; i++) await new Promise((r) => setTimeout(r, 100));
  }
  async function desbloquearConPin(pin) {
    const c = cuenta(desbloqueoUid);
    if (!c) return;
    await esperarAuth();
    if (!usuarioFB || usuarioFB.uid !== c.uid) { pedirIngreso(c); return; }
    if (!c.pin) { abrirFicha(c, true); return; }
    const h = await sha256(c.uid + ':' + pin);
    if (h === c.pin) { entrar(c.uid); return; }
    c.intentos = (c.intentos || 0) + 1; guardarCuenta(c);
    $('pin-input').value = '';
    if (c.intentos >= MAX_INTENTOS_PIN) {
      delete c.pin; c.intentos = 0; guardarCuenta(c);
      toast('Demasiados intentos: ingresá de nuevo con tu cuenta y elegí un PIN nuevo.', 'warning');
      if (A) { try { await A.salir(); } catch (e) {} }
      mostrarVista('inicio');
      return;
    }
    toast(`PIN incorrecto (${MAX_INTENTOS_PIN - c.intentos} intento(s) más)`, 'warning');
  }

  async function bioDisponible() {
    // En algunos celulares esta consulta tarda o no contesta: no puede frenar el ingreso
    try { return !!(window.PublicKeyCredential && await Promise.race([PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(), new Promise((r) => setTimeout(() => r(false), 1500))])); } catch (e) { return false; }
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
    await esperarAuth();
    if (!usuarioFB || usuarioFB.uid !== c.uid) { pedirIngreso(c); return; }
    try { await verificarBio(c); entrar(c.uid); }
    catch (e) { toast('No se pudo verificar la huella o el rostro. Usá tu PIN.', 'warning'); }
  }

  // ==================== Pantalla de ingreso ====================
  const GOOGLE_SVG = '<svg viewBox="0 0 48 48" class="w-4 h-4 shrink-0"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';
  const BTN_SEC = 'w-full flex items-center justify-center gap-2 py-[clamp(0.45rem,1.3dvh,0.65rem)] rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-emerald-500/60 text-sm font-semibold text-slate-800 dark:text-slate-100 transition cursor-pointer';
  const INPUT = 'w-full min-w-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500';

  function inyectarLogin() {
    const form = $('form-pin-login');
    if (!form || $('auth-nube')) return;
    const sel = $('login-operator-select');
    // El selector queda oculto; se elige desde el botón, que abre la lista de personas
    const caja = sel.closest('div.relative'); caja.classList.add('hidden');
    const btn = document.createElement('button');
    btn.type = 'button'; btn.id = 'perfil-boton';
    btn.className = 'w-full min-w-0 flex items-center gap-3 px-2.5 py-[clamp(0.35rem,1dvh,0.55rem)] rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-emerald-500/60 text-left cursor-pointer focus:outline-none focus:ring-2 focus:ring-emerald-500/40';
    btn.onclick = abrirPerfiles;
    caja.parentElement.appendChild(btn);

    // Panel de email (se abre desde el botón "Email")
    const panel = document.createElement('div');
    panel.id = 'auth-nube';
    panel.className = 'hidden mt-[clamp(0.75rem,2.5dvh,1.5rem)] space-y-2';
    panel.innerHTML = `
      <p class="text-sm font-semibold text-slate-900 dark:text-white text-center">Ingresar con email</p>
      <form id="nube-form-email" class="space-y-2" autocomplete="on">
        <input id="nube-email" type="email" required autocomplete="username" placeholder="Tu email" class="${INPUT}" />
        <input id="nube-pass" type="password" required minlength="6" autocomplete="current-password" placeholder="Contraseña (6 o más)" class="${INPUT}" />
        <div class="grid grid-cols-2 gap-2">
          <button type="submit" class="py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm cursor-pointer">Ingresar</button>
          <button type="button" id="nube-btn-crear" class="py-2.5 rounded-xl border border-emerald-500/50 text-emerald-700 dark:text-emerald-300 font-semibold text-sm cursor-pointer hover:bg-emerald-500/10">Crear cuenta</button>
        </div>
        <div class="flex items-center justify-between text-xs">
          <button type="button" id="nube-btn-olvido" class="text-slate-500 dark:text-slate-400 hover:text-emerald-600 cursor-pointer">¿Olvidaste la contraseña?</button>
          <button type="button" id="nube-btn-volver-email" class="text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer">← Volver al PIN</button>
        </div>
      </form>
      <p id="nube-msg" class="hidden text-xs text-center text-slate-500 dark:text-slate-400"></p>`;
    form.parentNode.insertBefore(panel, form);

    // Debajo del botón Ingresar: huella, mensajes y la cuenta en la nube (opcional)
    const extra = document.createElement('div');
    extra.id = 'nube-extra';
    extra.className = 'space-y-[clamp(0.4rem,1.1dvh,0.6rem)]';
    extra.innerHTML = `
      <button type="button" id="nube-btn-bio" class="hidden ${BTN_SEC}"><i data-lucide="fingerprint" class="w-4 h-4 text-emerald-500"></i><span>Usar huella o rostro</span></button>
      <p id="nube-msg-pin" class="hidden text-xs text-center text-slate-500 dark:text-slate-400"></p>
      <div class="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500"><span class="flex-1 h-px bg-slate-200 dark:bg-slate-800"></span>Cuenta en la nube (opcional)<span class="flex-1 h-px bg-slate-200 dark:bg-slate-800"></span></div>
      <div class="grid grid-cols-2 gap-2">
        <button type="button" id="nube-btn-google" class="${BTN_SEC}">${GOOGLE_SVG}<span>Google</span></button>
        <button type="button" id="nube-btn-email" class="${BTN_SEC}"><i data-lucide="mail" class="w-4 h-4 text-emerald-500"></i><span>Email</span></button>
      </div>`;
    const enviarBtn = form.querySelector('button[type=submit]');
    enviarBtn.parentNode.insertBefore(extra, enviarBtn.nextSibling);
    // Enlaces de la fila de abajo: "Cambiar PIN" (sin cuenta) u "Olvidé mi PIN" (cuenta)
    const filaCambiar = $('tab-pin-config') ? $('tab-pin-config').parentElement : null;
    if (filaCambiar) {
      filaCambiar.classList.add('flex', 'items-center', 'justify-center', 'gap-4');
      const olv = document.createElement('button');
      $('tab-pin-config').textContent = 'Configurar perfil o PIN';
      $('tab-pin-config').onclick = configurarElegido;
      olv.type = 'button'; olv.id = 'nube-btn-olvido-pin';
      olv.className = 'hidden text-xs text-slate-500 dark:text-slate-400 hover:text-emerald-600 cursor-pointer';
      olv.textContent = 'Olvidé mi PIN';
      filaCambiar.appendChild(olv);
    }

    sel.addEventListener('change', alElegirPerfil);
    $('nube-btn-google').onclick = ingresarGoogle;
    $('nube-btn-email').onclick = () => mostrarVista('email');
    $('nube-btn-volver-email').onclick = () => mostrarVista('inicio');
    $('nube-form-email').onsubmit = (e) => { e.preventDefault(); ingresarEmail(false); };
    $('nube-btn-crear').onclick = () => ingresarEmail(true);
    $('nube-btn-olvido').onclick = olvideContrasena;
    $('nube-btn-bio').onclick = desbloquearConBio;
    $('nube-btn-olvido-pin').onclick = async () => {
      const c = cuenta(desbloqueoUid); if (!c) return;
      delete c.pin; guardarCuenta(c);
      if (A) { try { await A.salir(); } catch (e) {} }
      toast('Ingresá con tu cuenta para elegir un PIN nuevo.', 'info');
      pedirIngreso(c);
    };
    // Mantener el perfil elegido (también los perfiles sin cuenta)
    form.addEventListener('submit', () => { try { localStorage.setItem(ULTIMO_PERFIL_KEY, sel.value); } catch (e) {} }, true);
  }

  function pintarPerfiles() {
    const sel = $('login-operator-select');
    if (!sel || !$('perfil-boton')) return;
    const l = cuentas();
    let html = '';
    if (l.length) html += '<optgroup label="Mi cuenta en la nube">' + l.map((c) => `<option value="nube:${escH(c.uid)}">${escH(nombreDe(c))}</option>`).join('') + '</optgroup><optgroup label="Sin cuenta (este dispositivo)">';
    html += personas().map((p) => `<option value="persona:${escH(p.id)}">${escH(p.nombre)}</option>`).join('');
    if (l.length) html += '</optgroup>';
    const antes = sel.value;
    sel.innerHTML = html;
    let ult = null; try { ult = localStorage.getItem(ULTIMO_PERFIL_KEY); } catch (e) {}
    ult = { 'Master Grower': 'persona:master', 'Operador Sala': 'persona:operador', 'Auditor Stock': 'persona:stock' }[ult] || ult;
    const quiero = desbloqueoUid ? 'nube:' + desbloqueoUid : (ult || antes);
    if (Array.from(sel.options).some((o) => o.value === quiero)) sel.value = quiero;
    alElegirPerfil();
  }

  function alElegirPerfil() {
    const sel = $('login-operator-select'); if (!sel) return;
    const v = sel.value || '';
    const c = v.startsWith('nube:') ? cuenta(v.slice(5)) : null;
    desbloqueoUid = c ? c.uid : null;
    $('nube-btn-bio').classList.toggle('hidden', !(c && c.bio));
    $('nube-btn-olvido-pin').classList.toggle('hidden', !c);
    $('tab-pin-config').classList.toggle('hidden', !!c);
    const x = elegido();
    if (x) $('perfil-boton').innerHTML = `${avatar(x.x, 'w-9 h-9')}<span class="flex-1 min-w-0"><span class="block text-sm font-semibold text-slate-900 dark:text-white truncate">${escH(nombreDe(x.x))}</span><span class="block text-xs text-slate-500 dark:text-slate-400 truncate">${escH(c ? 'En la nube' : (x.x.rol && x.x.rol !== x.x.nombre ? x.x.rol : 'Solo en este dispositivo'))}</span></span><i data-lucide="chevrons-up-down" class="w-4 h-4 text-slate-400 shrink-0"></i>`;
    iconos();
    mostrarMsg('');
    if (c && authResuelto && (!usuarioFB || usuarioFB.uid !== c.uid)) mostrarMsg(c.proveedor === 'google' ? 'Esta cuenta pide ingresar de nuevo: tocá «Google».' : 'Esta cuenta pide ingresar de nuevo: tocá «Email».');
    else if (c && !c.pin) mostrarMsg('Ingresá con tu cuenta para elegir tu PIN.');
  }

  function mostrarVista(v) {
    inyectarLogin();
    const panel = $('auth-nube'); if (!panel) return;
    if ($('form-pin-config')) $('form-pin-config').classList.add('hidden');
    if (v === 'email') {
      panel.classList.remove('hidden');
      $('form-pin-login').classList.add('hidden');
      const c = cuenta(desbloqueoUid);
      if (c && c.email && !$('nube-email').value) $('nube-email').value = c.email;
      ($('nube-email').value ? $('nube-pass') : $('nube-email')).focus();
    } else {
      panel.classList.add('hidden');
      $('form-pin-login').classList.remove('hidden');
      pintarPerfiles();
    }
    iconos();
  }
  function pintarLogin() { if ($('auth-nube') && $('auth-nube').classList.contains('hidden')) pintarPerfiles(); }

  function pedirIngreso(c) {
    desbloqueoUid = c.uid;
    if (c.proveedor === 'google') { mostrarVista('inicio'); mostrarMsg(`Tocá «Google» y elegí ${c.email}.`); return; }
    $('nube-email').value = c.email || '';
    mostrarVista('email');
    mostrarMsg('Ingresá tu contraseña para abrir tu cuenta en este dispositivo.');
  }

  function mostrarMsg(t, error) {
    ['nube-msg', 'nube-msg-pin'].forEach((id) => {
      const m = $(id); if (!m) return;
      m.textContent = t || '';
      m.classList.toggle('hidden', !t);
      m.classList.toggle('text-rose-500', !!error);
    });
  }

  // Google: la ventana se abre directo desde el toque (si no, el navegador la bloquea)
  function ingresarGoogle() {
    if (!A) {
      mostrarMsg('Conectando con la nube…');
      cargarFirebase().then((a) => mostrarMsg(a ? 'Listo: tocá «Google» otra vez.' : 'No hay conexión con la nube. Probá con internet.', !a));
      return;
    }
    sessionStorage.setItem(INTENTO_KEY, '1');
    mostrarMsg('Elegí tu cuenta en la ventana de Google…');
    A.google().then(trasIngreso)
      .catch((e) => { sessionStorage.removeItem(INTENTO_KEY); mostrarMsg(mensajeAuth(e), !['auth/popup-closed-by-user', 'auth/cancelled-popup-request'].includes(e && e.code)); });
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
      const res = crear ? await a.crear(em, pw) : await a.email(em, pw);
      if (crear) toast('Te mandamos un correo para confirmar tu email.', 'info');
      $('nube-pass').value = '';
      trasIngreso(res);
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
    $('nf-cancelar').onclick = async () => { cerrar('modal-nube-ficha'); if (A) { try { await A.salir(); } catch (e) {} } mostrarVista('inicio'); };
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
    setTimeout(() => { const f = fichaCompleta ? $('nf-pin') : $('nf-nombre'); if (f && !f.form.contains(document.activeElement)) f.focus(); }, 60);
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

  // ==================== Personas de este dispositivo (sin cuenta) ====================
  const PERSONAS_KEY = 'hashishi_grow_personas';
  const SESSION_PERSONA_KEY = 'hashishi_grow_session_persona';
  const ROLES = ['Master Grower', 'Operador de sala y riego', 'Encargado de stock', 'Asesor o visita'];
  const COLORES = ['#2f9e6b', '#a08a1c', '#0f7490', '#7a5a9e', '#b4533c', '#475f66'];
  function personas() {
    try { const l = JSON.parse(localStorage.getItem(PERSONAS_KEY) || 'null'); if (Array.isArray(l) && l.length) return l; } catch (e) {}
    // Primera vez: quedan solo los perfiles que ya se usaron en este dispositivo
    let usados = [];
    try { usados = (JSON.parse(localStorage.getItem(AUDIT_KEY_BASE) || '[]') || []).map((e) => e.operador); } catch (e) {}
    const base = [
      { id: 'master', nombre: 'Master Grower', rol: ROLES[0], color: COLORES[0], v: 'Master Grower' },
      { id: 'operador', nombre: 'Operador de sala', rol: ROLES[1], color: COLORES[2], v: 'Operador Sala' },
      { id: 'stock', nombre: 'Encargado de stock', rol: ROLES[2], color: COLORES[1], v: 'Auditor Stock' }
    ].filter((p, i) => i === 0 || usados.includes(p.v)).map((p) => ({ id: p.id, nombre: p.nombre, rol: p.rol, color: p.color }));
    guardarPersonas(base);
    return base;
  }
  function guardarPersonas(l) { localStorage.setItem(PERSONAS_KEY, JSON.stringify(l)); }
  const persona = (id) => personas().find((p) => p.id === id) || null;
  const hashPersona = (id, pin) => sha256('persona:' + id + ':' + pin);
  // Mientras una persona no elija su PIN, vale el PIN que ya tenía el dispositivo
  async function pinPersonaOk(p, pin) { return p.pin ? (await hashPersona(p.id, pin)) === p.pin : pin === getStoredPin(); }

  function elegido() {
    const v = ($('login-operator-select') || {}).value || '';
    if (v.startsWith('nube:')) { const c = cuenta(v.slice(5)); return c ? { tipo: 'cuenta', id: c.uid, x: c } : null; }
    const p = persona(v.replace('persona:', ''));
    return p ? { tipo: 'persona', id: p.id, x: p } : null;
  }
  function avatar(x, cls) {
    if (x.foto) return `<img src="${escH(x.foto)}" alt="" referrerpolicy="no-referrer" class="${cls} rounded-full object-cover shrink-0" />`;
    return `<span class="${cls} rounded-full text-xs font-bold flex items-center justify-center shrink-0" style="background:${escH(x.color || COLORES[0])};color:#fff">${escH(iniciales(x))}</span>`;
  }

  async function entrarPersona(pin) {
    const s = elegido();
    if (!s || s.tipo !== 'persona') return;
    $('pin-input').value = '';
    if (!(await pinPersonaOk(s.x, pin))) { toast('PIN incorrecto', 'warning'); auditar('Intento de ingreso fallido', s.x.nombre); return; }
    activeOperator = s.x.nombre;
    sessionStorage.setItem(SESSION_STORAGE_KEY, activeOperator);
    sessionStorage.setItem(SESSION_PERSONA_KEY, s.id);
    $('auth-screen').classList.add('hidden');
    $('main-app-shell').classList.remove('hidden');
    $('sidebar-operator-badge').textContent = activeOperator;
    refreshAllUI();
    toast(`Hola, ${activeOperator}`, 'success');
    auditar('Ingreso al sistema', activeOperator);
  }

  const filaPerfil = (tipo, id, x, detalle, marcado) => `
    <div class="flex items-stretch gap-1.5">
      <button type="button" data-elegir="${tipo}:${escH(id)}" class="flex-1 min-w-0 flex items-center gap-3 p-2.5 rounded-xl border text-left cursor-pointer ${marcado ? 'border-emerald-500 bg-emerald-500/10' : 'border-slate-800 bg-slate-950 hover:border-slate-700'}">
        ${avatar(x, 'w-10 h-10')}
        <span class="flex-1 min-w-0"><span class="block text-sm font-semibold text-slate-100 truncate">${escH(nombreDe(x))}</span><span class="block text-xs text-slate-400 truncate">${escH(detalle)}</span></span>
        ${marcado ? '<i data-lucide="check" class="w-4 h-4 text-emerald-400 shrink-0"></i>' : ''}
      </button>
      <button type="button" data-editar="${tipo}:${escH(id)}" class="w-11 shrink-0 rounded-xl border border-slate-800 bg-slate-950 hover:border-slate-700 flex items-center justify-center text-slate-300 cursor-pointer" aria-label="Configurar a ${escH(nombreDe(x))}"><i data-lucide="settings-2" class="w-4 h-4"></i></button>
    </div>`;
  const CAB = (t, id) => `<div class="flex items-center justify-between gap-3 mb-4"><p class="text-base font-bold text-white min-w-0">${escH(t)}</p><button type="button" id="${id}" class="p-2 rounded-lg bg-slate-800 text-slate-400 cursor-pointer shrink-0" aria-label="Cerrar"><i data-lucide="x" class="w-4 h-4"></i></button></div>`;
  const TITULO = 'text-xs font-semibold text-slate-400 mb-1.5';

  function abrirPerfiles() {
    const s = elegido(), l = cuentas();
    const m = modal('modal-perfiles', `${CAB('¿Quién entra?', 'npf-x')}
      ${l.length ? `<p class="${TITULO}">Con cuenta, en la nube</p><div class="space-y-1.5 mb-4">${l.map((c) => filaPerfil('nube', c.uid, c, c.rol || c.email || '', s && s.id === c.uid)).join('')}</div>` : ''}
      <p class="${TITULO}">Sin cuenta, solo en este dispositivo</p>
      <div class="space-y-1.5">${personas().map((p) => filaPerfil('persona', p.id, p, p.rol || '', s && s.id === p.id)).join('')}</div>
      <button type="button" id="npf-nueva" class="mt-3 w-full flex items-center justify-center gap-2 py-2.5 rounded-xl border border-dashed border-slate-700 text-sm font-semibold text-emerald-400 cursor-pointer"><i data-lucide="user-plus" class="w-4 h-4"></i> Agregar persona</button>`);
    $('npf-x').onclick = () => cerrar('modal-perfiles');
    $('npf-nueva').onclick = () => { cerrar('modal-perfiles'); editarPersona(null); };
    m.querySelectorAll('[data-elegir]').forEach((b) => { b.onclick = () => { elegirPerfil(b.dataset.elegir); cerrar('modal-perfiles'); }; });
    m.querySelectorAll('[data-editar]').forEach((b) => { b.onclick = () => {
      const v = b.dataset.editar; elegirPerfil(v); cerrar('modal-perfiles'); configurarElegido();
    }; });
  }
  function elegirPerfil(v) {
    const sel = $('login-operator-select');
    sel.value = v;
    try { localStorage.setItem(ULTIMO_PERFIL_KEY, v); } catch (e) {}
    $('pin-input').value = '';
    alElegirPerfil();
  }
  function configurarElegido() {
    const s = elegido(); if (!s) return;
    if (s.tipo === 'persona') { editarPersona(s.id); return; }
    toast('Entrá con tu PIN: tu ficha está en «Mi cuenta y nube».', 'info');
  }

  const campoColor = (actual) => `<div><p class="${LABEL}">Color</p><div class="flex gap-2.5">${COLORES.map((c) => `<label class="cursor-pointer"><input type="radio" name="np-color" value="${c}" class="peer sr-only" ${c === actual ? 'checked' : ''} /><span class="block w-8 h-8 rounded-full ring-offset-2 ring-offset-slate-900 peer-checked:ring-2 peer-checked:ring-emerald-400 peer-focus-visible:ring-2" style="background:${c}"></span></label>`).join('')}</div></div>`;
  const campoRol = (id, actual) => `<div><label for="${id}" class="${LABEL}">Rol</label><select id="${id}" class="${INPUT_M}">${(ROLES.includes(actual) || !actual ? ROLES : [actual].concat(ROLES)).map((r) => `<option ${r === actual ? 'selected' : ''}>${escH(r)}</option>`).join('')}</select></div>`;
  const campoPin = (id, txt, req) => `<div class="min-w-0"><label for="${id}" class="${LABEL}">${txt}</label><input id="${id}" type="password" inputmode="numeric" maxlength="6" autocomplete="off" class="${INPUT_M} font-mono text-center tracking-[0.3em]" ${req ? 'required' : ''} /></div>`;

  // Alta y configuración de una persona sin cuenta. Desde el ingreso siempre pide un PIN válido.
  function editarPersona(id) {
    const p = id ? persona(id) : null;
    const dentro = !!activeOperator;
    const pidePin = !dentro;
    modal('modal-persona', `${CAB(p ? 'Configurar perfil' : 'Agregar persona', 'np-x')}
      <form id="np-form" class="space-y-3.5">
        <div><label for="np-nombre" class="${LABEL}">Nombre</label><input id="np-nombre" maxlength="40" required class="${INPUT_M}" value="${escH(p ? p.nombre : '')}" placeholder="Nombre y apellido" /></div>
        ${campoRol('np-rol', p ? p.rol : ROLES[1])}
        ${campoColor(p ? p.color : COLORES[personas().length % COLORES.length])}
        ${pidePin || p ? campoPin('np-actual', p ? (pidePin ? 'Tu PIN actual' : 'PIN actual (solo para cambiarlo)') : 'PIN de alguien que ya usa la app', pidePin) : ''}
        <div class="grid grid-cols-2 gap-2">${campoPin('np-pin', p ? 'PIN nuevo (opcional)' : 'PIN de la persona', !p)}${campoPin('np-pin2', 'Repetir PIN', !p)}</div>
        <p class="text-xs text-slate-400">Cada registro y cada cambio queda con el nombre de quien lo hizo.</p>
        <button type="submit" class="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold cursor-pointer">Guardar</button>
        ${p && personas().length > 1 && sessionStorage.getItem(SESSION_PERSONA_KEY) !== p.id ? '<button type="button" id="np-borrar" class="w-full py-2 text-sm text-rose-300 cursor-pointer">Quitar de este dispositivo</button>' : ''}
      </form>`);
    $('np-x').onclick = () => cerrar('modal-persona');
    const autorizado = async () => {
      const pin = ($('np-actual') || {}).value || '';
      if (p) return pinPersonaOk(p, pin);
      for (const q of personas()) if (await pinPersonaOk(q, pin)) return true;
      return false;
    };
    $('np-form').onsubmit = async (e) => {
      e.preventDefault();
      const nombre = $('np-nombre').value.trim(), pin = $('np-pin').value.trim(), pin2 = $('np-pin2').value.trim();
      if (!nombre) return;
      if (personas().some((q) => q.id !== id && q.nombre.toLowerCase() === nombre.toLowerCase())) { toast('Ya hay una persona con ese nombre', 'warning'); return; }
      if (pin || !p) {
        if (!/^\d{4,6}$/.test(pin)) { toast('El PIN debe tener entre 4 y 6 números', 'warning'); return; }
        if (pin !== pin2) { toast('Los dos PIN no coinciden', 'warning'); return; }
      }
      if ((pidePin || (p && pin)) && !(await autorizado())) { toast(p ? 'El PIN actual no es correcto' : 'Ese PIN no es de nadie que ya use la app', 'warning'); return; }
      const nid = p ? p.id : 'p' + Date.now().toString(36);
      const n = Object.assign({}, p || { id: nid }, { nombre, rol: $('np-rol').value, color: (document.querySelector('input[name=np-color]:checked') || {}).value || COLORES[0] });
      if (pin) n.pin = await hashPersona(nid, pin);
      const l = personas(), i = l.findIndex((q) => q.id === nid);
      if (i >= 0) l[i] = n; else l.push(n);
      guardarPersonas(l);
      auditar(p ? 'Perfil actualizado' : 'Persona agregada', p && p.nombre !== nombre ? `${p.nombre} → ${nombre}` : nombre);
      cerrar('modal-persona');
      toast(p ? 'Perfil guardado' : `${nombre} ya puede entrar con su PIN`, 'success');
      if (dentro) {
        if (sessionStorage.getItem(SESSION_PERSONA_KEY) === nid) { activeOperator = nombre; sessionStorage.setItem(SESSION_STORAGE_KEY, nombre); $('sidebar-operator-badge').textContent = nombre; }
      } else { pintarPerfiles(); elegirPerfil('persona:' + nid); }
    };
    if ($('np-borrar')) $('np-borrar').onclick = async () => {
      if (pidePin && !(await autorizado())) { toast('Para quitarla, escribí su PIN actual', 'warning'); $('np-actual').focus(); return; }
      cerrar('modal-persona');
      confirmar({ titulo: `Quitar a ${p.nombre}`, texto: 'Ya no va a poder entrar en este dispositivo. Lo que registró queda guardado con su nombre.', si: 'Quitar', alSi: () => {
        guardarPersonas(personas().filter((q) => q.id !== p.id));
        auditar('Persona quitada', p.nombre);
        if (!dentro) pintarPerfiles();
      } });
    };
  }

  // ==================== Compartir una sala entre cuentas ====================
  let compartirId = null;
  const miEmail = () => (usuarioFB && usuarioFB.email) || '';
  const infoSala = (sala) => (sala && sala.compartida && compartidas[sala.compartida.id]) || null;
  function esLector(amb) {
    const s = amb !== 'personal' && compartidas[amb];
    return !!(s && s.dueno !== uidActivo && (s.lectores || []).includes(miEmail()));
  }
  function salaBadge(sala) {
    const s = infoSala(sala);
    const txt = !s ? 'Compartir' : (s.dueno === uidActivo ? `${(s.correos || []).length + 1} personas` : (esLector(sala.compartida.id) ? 'Solo ver' : `De ${s.duenoNombre || 'otra persona'}`));
    return `<button onclick="HashishiNube.abrirCompartir('${escH(sala.id)}')" class="px-2.5 py-1.5 rounded-lg border font-sans font-semibold flex items-center gap-1 cursor-pointer max-w-[11rem] ${s ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300' : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'}" title="Personas que ven esta sala"><i data-lucide="users" class="w-3.5 h-3.5 shrink-0"></i><span class="truncate">${escH(txt)}</span></button>`;
  }
  function antesDeEliminarSala(id) {
    const sala = appState.salas.find((x) => x.id === id), s = infoSala(sala);
    if (!s) return false;
    if (s.dueno === uidActivo) toast('Esta sala está compartida: primero tocá «Dejar de compartir».', 'warning');
    abrirCompartir(id);
    return true;
  }
  function abrirCompartir(id) { compartirId = id; pintarCompartir(true); }
  function pintarCompartir(abrir) {
    const m0 = $('modal-compartir');
    if (!abrir && (!m0 || m0.classList.contains('hidden'))) return;
    const sala = appState.salas.find((x) => x.id === compartirId);
    if (!sala) { cerrar('modal-compartir'); return; }
    const s = infoSala(sala), mia = !s || s.dueno === uidActivo;
    const escrito = $('ncs-email') ? $('ncs-email').value : '';
    const foco = document.activeElement && document.activeElement.id === 'ncs-email';
    let cuerpo;
    if (!uidActivo) {
      cuerpo = `<p class="text-sm text-slate-300 mb-4">En este mismo dispositivo ya pueden entrar varias personas, cada una con su nombre y su PIN: agregalas desde el ingreso.</p>
        <p class="text-sm text-slate-300 mb-5">Para que alguien vea esta sala desde su propio celular, los dos necesitan una cuenta.</p>
        <button type="button" id="ncs-cuenta" class="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold cursor-pointer">Ir a mi cuenta</button>`;
    } else if (salasEstado === 'no-disponible') {
      cuerpo = '<p class="text-sm text-slate-300">Compartir salas todavía no está habilitado en la nube. Tus datos siguen guardándose normalmente.</p>';
    } else if (!mia) {
      cuerpo = `<p class="text-sm text-slate-300 mb-1">Es de ${escH(s.duenoNombre || s.duenoEmail || 'otra persona')}.</p>
        <p class="text-sm text-slate-400 mb-5">${esLector(sala.compartida.id) ? 'Podés ver todo, sin cargar ni cambiar nada.' : 'Podés ver y cargar riegos, podas, incidencias y demás registros. Quedan con tu nombre.'}</p>
        <button type="button" id="ncs-salir" class="w-full py-2.5 rounded-xl bg-slate-800 text-rose-300 text-sm font-semibold cursor-pointer">Dejar de ver esta sala</button>`;
    } else {
      const correos = (s && s.correos) || [];
      cuerpo = `<p class="text-sm text-slate-300 mb-4">Quien invites ve solo esta sala, con sus plantas y su bitácora. El resto de tus datos sigue privado.</p>
        ${correos.length ? `<div class="space-y-1.5 mb-4">${correos.map((c) => `<div class="p-2.5 rounded-xl bg-slate-950 border border-slate-800">
          <p class="text-sm text-slate-100 truncate mb-2">${escH(c)}</p>
          <div class="flex gap-2"><select data-permiso="${escH(c)}" aria-label="Permiso de ${escH(c)}" class="${INPUT_M} !py-1.5 flex-1"><option value="editar">Ver y cargar</option><option value="ver" ${(s.lectores || []).includes(c) ? 'selected' : ''}>Solo ver</option></select>
          <button type="button" data-quitar="${escH(c)}" class="px-3 rounded-xl bg-slate-800 text-rose-300 text-xs font-semibold cursor-pointer">Quitar</button></div></div>`).join('')}</div>` : ''}
        <form id="ncs-form" class="space-y-2.5">
          <div><label for="ncs-email" class="${LABEL}">Email de la persona</label><input id="ncs-email" type="email" required autocomplete="off" class="${INPUT_M}" placeholder="El email con el que entra a la app" /></div>
          <div class="flex gap-2"><select id="ncs-permiso" aria-label="Permiso" class="${INPUT_M} flex-1"><option value="editar">Ver y cargar</option><option value="ver">Solo ver</option></select>
          <button type="submit" id="ncs-enviar" class="flex-1 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold cursor-pointer">Invitar</button></div>
        </form>
        ${correos.length ? `<button type="button" id="ncs-avisar" class="mt-4 w-full py-2.5 rounded-xl bg-slate-800 text-slate-100 text-sm font-semibold cursor-pointer">Avisarles por mensaje</button>
        <button type="button" id="ncs-cortar" class="mt-1 w-full py-2.5 text-rose-300 text-sm cursor-pointer">Dejar de compartir</button>` : ''}`;
    }
    const m = modal('modal-compartir', CAB(`Compartir «${sala.nombre}»`, 'ncs-x') + cuerpo);
    $('ncs-x').onclick = () => cerrar('modal-compartir');
    if ($('ncs-email')) { $('ncs-email').value = escrito; if (foco) $('ncs-email').focus(); }
    if ($('ncs-cuenta')) $('ncs-cuenta').onclick = () => { cerrar('modal-compartir'); abrirCuenta(); };
    if ($('ncs-salir')) $('ncs-salir').onclick = () => A.quitarmeDeSala(sala.compartida.id, miEmail()).then(() => cerrar('modal-compartir')).catch(errorCompartir);
    if ($('ncs-form')) $('ncs-form').onsubmit = (e) => { e.preventDefault(); invitar(sala, $('ncs-email').value.trim().toLowerCase(), $('ncs-permiso').value); };
    m.querySelectorAll('[data-quitar]').forEach((b) => { b.onclick = () => cambiarSala(sala, s.correos.filter((c) => c !== b.dataset.quitar), (s.lectores || []).filter((c) => c !== b.dataset.quitar), `Acceso quitado a ${b.dataset.quitar}`); });
    m.querySelectorAll('[data-permiso]').forEach((b) => { b.onchange = () => { const c = b.dataset.permiso; cambiarSala(sala, s.correos, (s.lectores || []).filter((x) => x !== c).concat(b.value === 'ver' ? [c] : []), `Permiso de ${c}: ${b.value === 'ver' ? 'solo ver' : 'ver y cargar'}`); }; });
    if ($('ncs-cortar')) $('ncs-cortar').onclick = () => { cerrar('modal-compartir'); confirmar({ titulo: 'Dejar de compartir', texto: `«${sala.nombre}» vuelve a ser solo tuya, con todo lo que cargaron. Las demás personas dejan de verla.`, si: 'Dejar de compartir', alSi: () => dejarDeCompartir(sala.id) }); };
    if ($('ncs-avisar')) $('ncs-avisar').onclick = () => {
      const text = `Te compartí la sala «${sala.nombre}» en Hashishi Grow. Entrá con tu cuenta (Google o email) y te aparece sola: ${location.origin + location.pathname}`;
      if (navigator.share) navigator.share({ text }).catch(() => {}); else window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank', 'noopener');
    };
  }
  function errorCompartir(e) {
    console.warn('Compartir sala', e);
    toast(e && e.code === 'permission-denied' ? 'La nube no permitió el cambio' : 'No se pudo hacer el cambio. Revisá la conexión.', 'warning');
  }
  async function cambiarSala(sala, correos, lectores, detalle) {
    try { await A.actualizarSala(sala.compartida.id, { correos, lectores, nombre: sala.nombre }); auditar('Sala compartida', `${sala.nombre} · ${detalle}`); toast(detalle, 'success'); }
    catch (e) { errorCompartir(e); }
  }
  async function invitar(sala0, email, permiso) {
    const uid = uidActivo;
    if (!enLinea || !listo || salasEstado !== 'ok') { toast('Para compartir hace falta conexión con la nube. Probá en unos segundos.', 'warning'); return; }
    if (email === miEmail().toLowerCase()) { toast('Ese es tu propio email', 'warning'); return; }
    const s = infoSala(sala0);
    if (s && s.correos.includes(email)) { toast('Esa persona ya tiene acceso', 'info'); return; }
    const lect = permiso === 'ver' ? [email] : [];
    if ($('ncs-enviar')) { $('ncs-enviar').disabled = true; $('ncs-enviar').textContent = 'Invitando…'; }
    $('ncs-email').value = '';
    if (s) { await cambiarSala(sala0, s.correos.concat(email), (s.lectores || []).concat(lect), `Acceso para ${email}`); pintarCompartir(); return; }
    const sid = 'S' + b64(crypto.getRandomValues(new Uint8Array(15))).replace(/[-_]/g, 'x');
    try {
      const c = cuenta(uid);
      await A.guardarSala(sid, { dueno: uid, duenoNombre: nombreDe(c), duenoEmail: miEmail(), nombre: sala0.nombre, correos: [email], lectores: lect, t: Date.now() });
      for (let i = 0; i < 100 && !compartidas[sid]; i++) await new Promise((r) => setTimeout(r, 100));
      if (uid !== uidActivo) return;
      const sala = appState.salas.find((x) => x.id === sala0.id);
      if (!compartidas[sid] || !sala) throw new Error('sin respuesta');
      sala.compartida = { id: sid, dueno: uid };
      saveState(`compartir sala ${sala.nombre} con ${email}`);
      undoStack = []; redoStack = [];
      refreshAllUI();
      toast(`${email} ya puede ver «${sala.nombre}»`, 'success');
    } catch (e) { if (!compartidas[sid]) A.borrarSala(sid).catch(() => {}); errorCompartir(e); }
    pintarCompartir();
  }
  async function dejarDeCompartir(salaId) {
    const sala = appState.salas.find((x) => x.id === salaId); if (!sala || !sala.compartida) return;
    const sid = sala.compartida.id, claves = Object.keys((ambitos[sid] && ambitos[sid].remoto) || {});
    cerrandose.add(sid);
    cerrarAmbito(sid);
    delete compartidas[sid];
    localStorage.removeItem(claveSombra(sid));
    delete sala.compartida;
    saveState(`dejar de compartir sala ${sala.nombre}`);
    undoStack = []; redoStack = [];
    refreshAllUI();
    try {
      await A.escribir({ tipo: 'sala', id: sid }, claves.map((k) => ({ k, borrar: true })));
      await A.borrarSala(sid);
      toast(`«${sala.nombre}» ya es solo tuya`, 'success');
    } catch (e) { errorCompartir(e); }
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
        ${sessionStorage.getItem(SESSION_PERSONA_KEY) ? '<button type="button" id="ncu-perfil" class="w-full mb-2 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-sm font-semibold cursor-pointer">Configurar mi perfil</button>' : ''}
        <button type="button" id="ncu-ingresar" class="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold cursor-pointer flex items-center justify-center gap-2"><i data-lucide="cloud" class="w-4 h-4"></i> Ingresar o crear mi cuenta</button>`);
      $('ncu-x').onclick = () => cerrar('modal-nube-cuenta');
      if ($('ncu-perfil')) $('ncu-perfil').onclick = () => { cerrar('modal-nube-cuenta'); editarPersona(sessionStorage.getItem(SESSION_PERSONA_KEY)); };
      $('ncu-ingresar').onclick = () => { cerrar('modal-nube-cuenta'); auditar('Salida del sistema'); activeOperator = null; sessionStorage.removeItem(SESSION_STORAGE_KEY); $('main-app-shell').classList.add('hidden'); $('auth-screen').classList.remove('hidden'); mostrarVista('inicio'); };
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
        ${campoRol('ncu-rol', c.rol)}
        <div><label class="${LABEL}">Email de la cuenta</label><input class="${INPUT_M} opacity-70" value="${escH(c.email || '')}" disabled /></div>
        <button type="submit" class="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold cursor-pointer">Guardar ficha</button>
      </form>
      ${usuarioFB && usuarioFB.emailVerified === false ? `<div class="mt-4 p-3 rounded-xl border border-amber-500/40 text-sm text-slate-200">Confirmá tu email para ver las salas que te compartan.
        <div class="flex gap-2 mt-2.5"><button type="button" id="ncu-reenviar" class="flex-1 py-2 rounded-lg bg-slate-800 text-xs font-semibold cursor-pointer">Reenviar correo</button><button type="button" id="ncu-confirme" class="flex-1 py-2 rounded-lg bg-slate-800 text-xs font-semibold text-emerald-300 cursor-pointer">Ya lo confirmé</button></div></div>` : ''}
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
      <p class="text-[11px] text-slate-500 mt-4">Tus datos son privados: nadie más los ve, salvo las salas que decidas compartir.</p>`);
    if ($('ncu-reenviar')) {
      $('ncu-reenviar').onclick = () => A.reenviarVerificacion().then(() => toast('Correo enviado: revisá también spam.', 'success')).catch((e) => toast(mensajeAuth(e), 'warning'));
      $('ncu-confirme').onclick = async () => {
        try { usuarioFB = await A.revisarVerificacion(); } catch (e) { toast(mensajeAuth(e), 'warning'); return; }
        if (!usuarioFB.emailVerified) { toast('Todavía no figura confirmado: tocá el enlace del correo.', 'warning'); return; }
        toast('Email confirmado', 'success'); iniciarSync(uidActivo); pintarCuenta();
      };
    }
    $('ncu-x').onclick = () => cerrar('modal-nube-cuenta');
    $('ncu-ficha').onsubmit = (e) => {
      e.preventDefault();
      c.nombre = $('ncu-nombre').value.trim(); c.apellido = $('ncu-apellido').value.trim(); c.celular = $('ncu-celular').value.trim(); c.rol = $('ncu-rol').value;
      if (!c.nombre) return;
      guardarCuenta(c);
      activeOperator = nombreDe(c);
      sessionStorage.setItem(SESSION_STORAGE_KEY, activeOperator);
      $('sidebar-operator-badge').textContent = activeOperator;
      if (A) A.guardarFicha(c.uid, { nombre: c.nombre, apellido: c.apellido, celular: c.celular, rol: c.rol || '', email: c.email || '' }).catch(() => toast('La ficha se guardó en este dispositivo; se sube a la nube al tener conexión.', 'info'));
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
  window.addEventListener('online', () => { enLinea = true; actualizarEstado(); });
  window.addEventListener('offline', () => { enLinea = false; actualizarEstado(); });

  // ==================== Arranque ====================
  function iniciar() {
    inyectarLogin();
    const uidSesion = sessionStorage.getItem(SESSION_UID_KEY);
    if (uidSesion && activeOperator) uidActivo = null; // se confirma cuando Firebase responde (alCambiarAuth)
    mostrarVista('inicio');
    actualizarEstado();
    cargarFirebase();
  }

  window.HashishiNube = {
    mostrarLogin: () => mostrarVista('inicio'),
    alGuardar, alAuditar, enDesbloqueo, desbloquearConPin, bloquear, abrirCuenta, cerrarSesionCuenta,
    activa: () => !!uidActivo || !!sessionStorage.getItem(SESSION_UID_KEY),
    estado: () => ({ uid: uidActivo, listo, pendientes, enLinea, clave: STORAGE_KEY }),
    salaBadge, abrirCompartir, antesDeEliminarSala, entrarPersona, abrirPerfiles
  };
  // La pantalla de ingreso se arma enseguida (sin esperar a que cargue todo) para que no parpadee
  try { inyectarLogin(); pintarPerfiles(); } catch (e) {}
  if (document.readyState === 'complete') iniciar(); else window.addEventListener('load', iniciar);
})();
