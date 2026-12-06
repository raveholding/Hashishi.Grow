# Hashishi Grow

Sistema de trazabilidad y gestión de cultivo profesional de **Hashishi Grow Labs**: salas, lotes multiespecie, stock de insumos y fertilizantes, etiquetas QR, bitácora por voz y un asistente agronómico con IA.

Es una app web de un solo archivo (`index.html`), sin build, que se puede instalar como app (PWA) en la compu o el celular y funciona sin conexión.

## Funciones

- **Acceso del equipo con PIN** (PIN demo: `4200`, se cambia desde *Config. PIN*).
- **Dashboard** con telemetría de salas (temperatura, humedad, VPD) y gráficos.
- **Salas y lotes**: cannabis, hidroponía NFT, hongos gourmet; pH/EC, etapa, origen, pesos.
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

## Datos

Todo se guarda en el `localStorage` del navegador de cada dispositivo: no hay servidor ni sincronización entre equipos. Usá la exportación para hacer copias de seguridad.

## Estructura

```
index.html             App completa (HTML + Tailwind CDN + JS)
manifest.webmanifest   Datos de la app instalable
sw.js                  Service worker (instalación y modo offline)
icons/                 Íconos de la app
```

Al modificar archivos, subí `CACHE_VERSION` en `sw.js` para que los dispositivos con la app instalada reciban la versión nueva.
