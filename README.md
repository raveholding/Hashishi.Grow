# Hashishi Grow

Sistema de trazabilidad y gestión de cultivo profesional de **Hashishi Grow Labs**: salas, lotes multiespecie, stock de insumos y fertilizantes, etiquetas QR, bitácora por voz y un asistente agronómico con IA.

Es una app web de un solo archivo (`index.html`), sin build, que se puede instalar como app (PWA) en la compu o el celular y funciona sin conexión.

## Funciones

**Cuidado de plantas (nuevo)**

- **Recordatorios y calendario** (semana de lunes a domingo): tareas únicas o que se repiten (riego, nutrición, poda, trasplante, medir pH/EC, tratamientos...). Marcar como hecho las reprograma y deja registro en la bitácora del lote. Se pueden posponer, editar y deshacer.
- **Sugerencias inteligentes** según el clima del lugar (helada, calor extremo, lluvia fuerte en floración, humedad alta), la etapa del lote y lo que registraste en la bitácora. Vos decidís cuáles agregar.
- **Avisos** con la app abierta o instalada, y en segundo plano en Chrome/Android (ver "Notificaciones"). **Exportación .ics** para llevar los recordatorios a Google Calendar, Apple Calendar u Outlook con sus propias alarmas.
- **Identificar plantas por foto** y **diagnosticar por foto** con Gemini (visión): nombre, confianza, cuidados, problemas probables, tratamiento paso a paso y plan de recordatorios en un toque. Requiere tu clave de Gemini; sin ella queda la guía de síntomas.
- **Guía de cuidados** sin conexión (catálogo de plantas con luz, riego, sustrato, temperatura, fertilización, problemas y consejos) y **guía de síntomas** sin conexión.
- **Mis plantas** con vistas *Plantas* y *Sitios*. En el celular: barra inferior con Tareas, Diagnóstico, Identificar, Guía y Mis plantas, y un menú lateral con el resto de las secciones.

**Gestión del cultivo**

- **Acceso del equipo con PIN** (PIN inicial: `4200`, se cambia desde *Config. PIN*).
- **App en limpio**: arranca sin datos; todo se carga desde la app.
- **Agregar, editar y eliminar** salas, lotes, productos y registros de bitácora.
- **Deshacer / Rehacer** cualquier cambio (botones arriba, o Ctrl+Z / Ctrl+Y). Al eliminar un registro que consumió insumos, se devuelven al stock.
- **Ciclo de cultivo completo** por planta/lote: germinación, vegetativo, floración, cosecha, secado, curado y enfrascado, con fechas reales y estimadas, duración planificada y cambio de etapa de toda la sala. Los cambios de fase, el aviso previo a la cosecha, los controles de secado y la apertura diaria/semanal de frascos aparecen en el calendario y avisan con notificaciones.
- **Bitácora ampliada**: podas y entrenamientos (apical, FIM, defoliación, LST, SCROG…), incidencias (plagas, hongos, carencias, excesos, estrés lumínico/térmico) con severidad y registro de cómo se resolvieron, y registros con fecha y operador.
- **Balance de masa**: peso húmedo y seco (por planta), descartes por tipo, merma % (referencia 70–85 %), rendimiento por planta y enfrascado que suma al stock. **Control de curado** con humedad de cada frasco y minutos de apertura.
- **Stock de todo**: insumos, herramientas, guantes, lupas, mobiliario, luces, paneles, eléctricos, frascos, con vencimiento, estado, proveedor y ubicación; avisos de vencidos y por vencer.
- **Etiquetas imprimibles** con QR (plantas, frascos y stock) en hoja A4 3×8 o rollo 62×29 / 50×30 mm, y **reporte de trazabilidad** por lote listo para imprimir o guardar en PDF.
- **Auditoría completa**: registro encadenado e inalterable de cada cambio (quién, cuándo, qué), verificación de integridad y exportación CSV.
- **Luz solar automática** por ubicación (amanecer, atardecer, horas de luz y de sol, UV, si los días se alargan o acortan); el fotoperíodo de exterior se completa solo.
- **Clima & Riego de exterior** con [Open-Meteo](https://open-meteo.com) (gratis, sin clave): clima actual, pronóstico de 5 días y nivel de riego por lote (**urgente / pronto / sin urgencia**) con litros recomendados.
- **Notificaciones de riego** (con botón para probarlas).
- **Dashboard** con telemetría (exterior: clima real; interior: lecturas que cargues) y gráficos.
- **Salas y lotes**: exterior o interior, maceta (litros) o suelo directo; pH/EC, etapa, origen, pesos.
- **Trazabilidad**: línea de tiempo de labores por lote, con descuento automático de stock.
- **Stock** de insumos con alertas de reposición.
- **Etiquetas QR** y escaneo simulado.
- **Nota de voz IA** y **Asistente IA** (Gemini) con contexto en vivo de la operación. Sin clave de API responde con un motor local.
- Tema claro / oscuro / sistema. Exportación de datos.

## Usarla

- **En línea:** activá GitHub Pages (Settings → Pages → *Deploy from a branch* → `main` / root) y abrí la URL que te da GitHub.
- **Local:** serví la carpeta con cualquier servidor estático, por ejemplo `npx serve .` o `python -m http.server`, y abrí `http://localhost:8000`. (Abriendo el archivo con doble clic funciona, pero sin instalación ni modo offline.)

## Asistente IA (Gemini)

En la pestaña **Asistente IA**, tocá **API Gemini** y pegá tu clave de [Google AI Studio](https://aistudio.google.com/apikey). La clave queda guardada solo en ese navegador (`localStorage`), nunca en el repositorio. Si la dejás vacía, el asistente usa las respuestas locales.

## Riego de exterior: cómo funciona

1. Creá un espacio **Exterior** y elegí su ubicación (buscando la ciudad o con "usar mi ubicación").
2. Cargá los lotes indicando **maceta (litros)** o **suelo directo** y la etapa.
3. Registrá cada riego (desde la ficha del lote, por voz, o con el botón **"Ya regué"** de la alerta).

Con la evapotranspiración (ET0) y la lluvia de Open-Meteo, la app estima cuánta agua consumió cada lote desde el último riego:

- consumo = ET0 × coeficiente de la etapa × superficie de la planta, menos la lluvia captada;
- agua disponible = 25 % del volumen de la maceta, o 30 mm de suelo bajo la planta;
- **Urgente**: consumió 75 % o más (o 55 % con máxima de 33 °C o más). **Pronto**: 45–75 %, o se va a secar en las próximas 24 h. **Sin urgencia**: menos de 45 %;
- si se espera lluvia suficiente (≥70 % de probabilidad) y la planta todavía tiene reserva, baja un nivel.

Es una estimación: tocar la tierra sigue siendo la mejor medición.

**Notificaciones de recordatorios:** usan el mismo permiso y se revisan cada 5 minutos con la app abierta; con la app cerrada dependen de lo que permita el navegador (igual que el riego). Para alarmas garantizadas, exportá a tu calendario.

**Privacidad de las fotos:** al identificar o diagnosticar, la foto (reducida) se envía a la API de Gemini con tu clave. En tu dispositivo solo queda una miniatura en el historial.

**Notificaciones de riego:** tocá *Activar notificaciones* en Clima & Riego. Se revisa cada 10 minutos con la app abierta o en segundo plano, y avisa al pasar a "pronto" o "urgente" (sin repetir el mismo aviso por 6 h). Con la app **cerrada**, solo funciona en Chrome/Android con la app instalada y la sincronización periódica habilitada por el navegador; en iPhone hay que instalarla (Agregar a inicio). Para avisos garantizados con la app cerrada hace falta un servidor de notificaciones push.

## Datos

Todo se guarda en el `localStorage` del navegador de cada dispositivo: no hay servidor ni sincronización entre equipos. Usá la exportación para hacer copias de seguridad.

## Estructura

```
index.html             App completa (HTML + Tailwind CDN + JS)
cuidados.js            Motor de recordatorios, calendario, sugerencias, .ics y prompts de IA
cuidados-ui.js         Pantallas de Cuidados, Diagnóstico, Identificar y Guía
plantas-db.js          Catálogo local de plantas
manifest.webmanifest   Datos de la app instalable
riego.js               Motor de clima (Open-Meteo) y cálculo de riego
ciclo.js               Ciclo de cultivo, post-cosecha, balance de masa, vencimientos y avisos
sw.js                  Service worker (instalación, modo offline y alertas en segundo plano)
icons/                 Íconos de la app
```

Al modificar archivos, subí `CACHE_VERSION` en `sw.js` para que los dispositivos con la app instalada reciban la versión nueva.

## Cuenta y nube privada (Firebase)

- **Ingreso:** con Google o con email y contraseña (crear cuenta, confirmar email y recuperar contraseña).
- **Ficha:** nombre, apellido, celular y email de cada persona.
- **Perfil:** cada dispositivo recuerda las personas que entraron. Se abre con un **PIN propio** o con **huella / rostro**. Después de 5 PIN incorrectos pide ingresar de nuevo con la cuenta.
- **Privado:** cada cuenta guarda sus datos en `usuarios/{uid}` y nadie más puede leerlos (ver `firestore.rules`). Si dos personas usan el mismo celular, cada una ve solo lo suyo.
- **Sin internet:** todo se guarda primero en el dispositivo y se sube solo al volver la conexión. Los cambios hechos en otro dispositivo llegan en vivo.
- **Pasar los datos sin cuenta:** al entrar por primera vez, la app ofrece «Subir a mi cuenta» los datos cargados antes en ese dispositivo (también desde «Mi cuenta y nube»). Los datos sin cuenta no se borran.
- **Sin cuenta:** la app sigue funcionando como antes, solo en ese dispositivo.
- **Versión nueva:** cuando hay una actualización aparece «Hay una versión nueva → Actualizar». No hace falta borrar el caché.

## Personas y salas compartidas

- **Perfil configurable:** en el ingreso, al tocar el perfil se abre «¿Quién entra?». Cada persona tiene nombre, rol, color y PIN propio. El rol es informativo: no limita permisos.
- **Varias personas en el mismo dispositivo:** «Agregar persona» (lo autoriza el PIN de alguien que ya usa la app). Todas trabajan sobre los mismos datos y cada registro queda con el nombre de quien lo cargó.
- **Varias personas, cada una en su celular:** el dueño toca «Compartir» en una sala e invita por email, con permiso «Ver y cargar» o «Solo ver». El invitado ve solo esa sala, sus plantas, su bitácora y sus recordatorios. El stock y las demás salas siguen privados.
- Dejar de compartir devuelve la sala, con todo lo cargado, a la nube del dueño.
- Compartir necesita las reglas de `firestore.rules` publicadas en Firebase. Sin ellas la app funciona igual, pero avisa que compartir no está habilitado.

## Asistente de voz y campana de avisos

- **Asistente (micrófono arriba, o Alt + V):** responde por voz o por escrito sobre plantas, riego, clima, cosecha, stock y avisos. También registra riegos, notas y recordatorios. Nunca cambia datos sin confirmación (botón o decir «sí»).
- Las consultas del cultivo se resuelven en el dispositivo, sin clave. Las preguntas libres usan Gemini si hay una clave cargada.
- El micrófono se enciende solo al tocarlo. La voz la interpreta el servicio del navegador (Chrome) y necesita internet.
- **Campana:** «Para atender» (riego, tareas, ciclo, vencimientos, stock) y «Lo que pasó» (los últimos 60 avisos). «Más tarde» oculta un aviso por 4 horas.
- Los avisos en pantalla son de a uno, abajo y breves; un toque los saca.

## Ingreso y asistente, como en Vincular Business (2/1/2027)

- **Ingreso:** Google, «¿Quién sos?», huella o rostro, y pestañas «Correo y clave» / «PIN». «Crear cuenta» pide la ficha; después se elige cómo entrar en ese dispositivo. Con 5 PIN mal, espera 2 minutos.
- **Mi cuenta:** «Cómo entro en este dispositivo» activa o quita la huella, cambia el PIN y marca la forma preferida. La huella también sirve para perfiles sin cuenta.
- **Asistente:** si falta un dato lo pregunta y vuelve a escuchar solo; entiende números, fechas y horas habladas; elige entre las versiones del dictado; explica por qué no anda el micrófono. En la compu, mantener Alt + V para hablar.
- **Avisos:** «Listo», «Más tarde», escuchar cada aviso y, opcional, decir en voz alta los urgentes.
