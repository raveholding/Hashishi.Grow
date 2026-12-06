// =====================================================================
// Hashishi Grow — Catálogo local de plantas (funciona sin conexión).
// Datos generales y orientativos: ajustá siempre según tu clima y tu planta.
// =====================================================================
(function (root) {
  'use strict';

  const CATEGORIAS = [
    { id: 'cannabis',   nombre: 'Cannabis',              emoji: '🌿', color: 'from-emerald-500/30 to-emerald-900/20' },
    { id: 'vegetales',  nombre: 'Vegetales',             emoji: '🍅', color: 'from-rose-500/30 to-rose-900/20' },
    { id: 'hierbas',    nombre: 'Hierbas',               emoji: '🌱', color: 'from-lime-500/30 to-lime-900/20' },
    { id: 'follaje',    nombre: 'Follaje',               emoji: '🍃', color: 'from-teal-500/30 to-teal-900/20' },
    { id: 'floracion',  nombre: 'Plantas en floración',  emoji: '🌸', color: 'from-pink-500/30 to-pink-900/20' },
    { id: 'orquideas',  nombre: 'Orquídeas',             emoji: '🪷', color: 'from-fuchsia-500/30 to-fuchsia-900/20' },
    { id: 'cactus',     nombre: 'Cactus y suculentas',   emoji: '🌵', color: 'from-amber-500/30 to-amber-900/20' },
    { id: 'hongos',     nombre: 'Hongos',                emoji: '🍄', color: 'from-orange-500/30 to-orange-900/20' }
  ];

  // tipoLote: valor del selector "tipo" de Hashishi al agregar un lote.
  const PLANTAS = [
    {
      id: 'cannabis', nombre: 'Cannabis', cientifico: 'Cannabis sativa L.', cat: 'cannabis', emoji: '🌿', tipoLote: 'Cannabis Fotoperiódico',
      luz: 'Sol directo la mayor parte del día en exterior. Las fotoperiódicas florecen cuando las noches se alargan (más de 12 h de oscuridad); las automáticas florecen por edad.',
      riego: 'Regá a fondo cuando los 2–3 cm de arriba del sustrato estén secos. Mejor pocos riegos abundantes que muchos chicos. Levantar la maceta te dice si está liviana (seca) o pesada (húmeda).',
      sustrato: 'Sustrato aireado, rico en materia orgánica y con buen drenaje. En suelo, pH de agua de riego entre 6,0 y 6,5.',
      temperatura: 'Rango cómodo de 20 a 28 °C. Por encima de 32 °C se estresa y por debajo de 10 °C frena su crecimiento.',
      humedad: 'En vegetativo tolera 50–70%. En floración conviene menos de 55% para evitar hongos en las flores.',
      fertilizacion: 'En vegetativo prioriza nitrógeno. En floración baja el nitrógeno y sube fósforo y potasio. Empezá con media dosis y observá la planta.',
      problemas: [
        { n: 'Arañuela roja', t: 'Puntitos blancos en hojas y telarañas finas en el envés. Jabón potásico o neem repetido cada pocos días; no aplicar en floración avanzada.' },
        { n: 'Oídio', t: 'Polvo blanco sobre las hojas. Más ventilación, menos humedad y retirar hojas muy afectadas.' },
        { n: 'Botrytis (moho gris)', t: 'Cogollos que se pudren por dentro, sobre todo tras lluvias. Cortá lo afectado con margen y protegé de la lluvia.' },
        { n: 'Carencias por pH', t: 'Manchas y amarillamientos que no mejoran con más fertilizante: medí primero el pH.' }
      ],
      tips: ['Anotá cada riego y nutriente en la bitácora para ajustar con datos.', 'El topping o entrenamiento bajo estrés (LST) en vegetativo mejora la producción.', 'Revisá siempre el envés de las hojas, ahí empiezan las plagas.'],
      riegoCadaDias: 3, fertilizarCadaDias: 7, toxica: 'Evitá que la ingieran mascotas.'
    },
    {
      id: 'tomate', nombre: 'Tomate', cientifico: 'Solanum lycopersicum', cat: 'vegetales', emoji: '🍅', tipoLote: 'Huerta Orgánica',
      luz: 'Sol pleno, 6 a 8 horas diarias como mínimo.',
      riego: 'Riego profundo y regular, sin mojar las hojas. Los cambios bruscos entre seco y empapado rajan los frutos.',
      sustrato: 'Suelo rico y profundo, con compost. Maceta de 20 L o más.',
      temperatura: 'Crece mejor entre 18 y 27 °C. Con más de 32 °C se cae la flor y con heladas muere.',
      humedad: 'Humedad media; el exceso favorece tizón y hongos.',
      fertilizacion: 'Abono rico en nitrógeno al inicio y más potasio y calcio al fructificar.',
      problemas: [
        { n: 'Podredumbre apical', t: 'Mancha negra en la base del fruto. Suele ser falta de calcio por riego irregular.' },
        { n: 'Tizón', t: 'Manchas oscuras en hojas y tallos con clima húmedo. Sacá hojas afectadas y regá al pie.' },
        { n: 'Mosca blanca', t: 'Insectitos blancos en el envés. Trampas amarillas y jabón potásico.' }
      ],
      tips: ['Colocale un tutor desde que es chica.', 'Sacá los brotes laterales (chupones) en variedades indeterminadas.', 'Acolchá con paja para mantener la humedad.'],
      riegoCadaDias: 2, fertilizarCadaDias: 14, toxica: 'Las hojas y tallos no se comen.'
    },
    {
      id: 'albahaca', nombre: 'Albahaca', cientifico: 'Ocimum basilicum', cat: 'hierbas', emoji: '🌱', tipoLote: 'Huerta Orgánica',
      luz: 'Al menos 6 horas de sol.',
      riego: 'Sustrato apenas húmedo, sin encharcar. Regá en la base, a la mañana.',
      sustrato: 'Suelo suelto y fértil con buen drenaje.',
      temperatura: 'Le gusta el calor: ideal arriba de 18 °C. El frío la daña rápido.',
      humedad: 'Media. Evitá mojar las hojas de noche.',
      fertilizacion: 'Abono orgánico liviano cada 2 a 3 semanas.',
      problemas: [
        { n: 'Hojas negras por frío', t: 'Con noches frías se manchan. Entrala o protegela.' },
        { n: 'Hongos por exceso de agua', t: 'Hojas amarillas y tallo blando. Regá menos y mejorá el drenaje.' }
      ],
      tips: ['Pellizcá las puntas para que ramifique.', 'Cortá las flores para que siga dando hojas.'],
      riegoCadaDias: 2, fertilizarCadaDias: 21, toxica: ''
    },
    {
      id: 'menta', nombre: 'Menta', cientifico: 'Mentha spp.', cat: 'hierbas', emoji: '🌿', tipoLote: 'Huerta Orgánica',
      luz: 'Sol suave o semisombra.',
      riego: 'Le gusta la humedad constante, sin llegar a encharcar.',
      sustrato: 'Sustrato fértil y fresco.',
      temperatura: 'Muy rústica; tolera frío y vuelve a brotar en primavera.',
      humedad: 'Media.',
      fertilizacion: 'Compost o abono orgánico un par de veces por temporada.',
      problemas: [{ n: 'Se vuelve invasora', t: 'Sus raíces avanzan sin parar. Plantala siempre en maceta.' }, { n: 'Roya', t: 'Manchas anaranjadas en el envés. Cortá y descartá las hojas afectadas.' }],
      tips: ['Cosechá seguido: cuanto más cortás, más ramifica.'],
      riegoCadaDias: 2, fertilizarCadaDias: 30, toxica: ''
    },
    {
      id: 'lechuga', nombre: 'Lechuga', cientifico: 'Lactuca sativa', cat: 'vegetales', emoji: '🥬', tipoLote: 'Huerta Orgánica',
      luz: 'Sol de mañana; sombra parcial en verano.',
      riego: 'Frecuente y liviano para mantener el suelo húmedo.',
      sustrato: 'Suelo suelto, con compost.',
      temperatura: 'Prefiere 10 a 20 °C. Con calor se espiga (sube a flor) y se pone amarga.',
      humedad: 'Media.',
      fertilizacion: 'Abono rico en nitrógeno cada 15 días.',
      problemas: [{ n: 'Espigado', t: 'Tallo que se estira con calor. Cosechá antes o dale sombra.' }, { n: 'Babosas y caracoles', t: 'Agujeros en hojas. Recolectá de noche o poné trampas de cerveza.' }],
      tips: ['Sembrá cada 2 semanas para cosechar todo el tiempo.'],
      riegoCadaDias: 1, fertilizarCadaDias: 15, toxica: ''
    },
    {
      id: 'morron', nombre: 'Morrón / Pimiento', cientifico: 'Capsicum annuum', cat: 'vegetales', emoji: '🫑', tipoLote: 'Huerta Orgánica',
      luz: 'Sol pleno.',
      riego: 'Regular, sin encharcar. El estrés hídrico hace caer flores.',
      sustrato: 'Suelo fértil y bien drenado; maceta de 10 L o más.',
      temperatura: 'Entre 20 y 30 °C. No tolera heladas.',
      humedad: 'Media.',
      fertilizacion: 'Abono con potasio y calcio al cuajar los frutos.',
      problemas: [{ n: 'Pulgones', t: 'Colonias en brotes tiernos. Agua a presión y jabón potásico.' }, { n: 'Podredumbre apical', t: 'Mancha oscura en el fruto: riego irregular o falta de calcio.' }],
      tips: ['Sostené la planta con tutor cuando cargue frutos.'],
      riegoCadaDias: 2, fertilizarCadaDias: 14, toxica: ''
    },
    {
      id: 'frutilla', nombre: 'Frutilla', cientifico: 'Fragaria × ananassa', cat: 'vegetales', emoji: '🍓', tipoLote: 'Huerta Orgánica',
      luz: 'Sol de mañana o 6 horas de luz.',
      riego: 'Constante y sin mojar los frutos; goteo o riego al pie.',
      sustrato: 'Suelo suelto, ligeramente ácido y con materia orgánica.',
      temperatura: 'Templada: 15 a 25 °C.',
      humedad: 'Media.',
      fertilizacion: 'Abono con potasio al florecer.',
      problemas: [{ n: 'Botrytis en frutos', t: 'Moho gris con humedad. Poné paja debajo y sacá frutos dañados.' }, { n: 'Babosas', t: 'Mordidas en frutos maduros.' }],
      tips: ['Renová las plantas cada 2 a 3 años.', 'Cortá los estolones si querés más frutos.'],
      riegoCadaDias: 2, fertilizarCadaDias: 21, toxica: ''
    },
    {
      id: 'romero', nombre: 'Romero', cientifico: 'Salvia rosmarinus', cat: 'hierbas', emoji: '🌿', tipoLote: 'Huerta Orgánica',
      luz: 'Sol pleno.',
      riego: 'Poco: dejá secar bien entre riegos. No tolera pies mojados.',
      sustrato: 'Muy drenante, pobre a medio.',
      temperatura: 'Muy rústico; aguanta calor y heladas moderadas.',
      humedad: 'Baja a media.',
      fertilizacion: 'Casi no necesita; una vez al año alcanza.',
      problemas: [{ n: 'Pudrición de raíz', t: 'Sale de regar de más o suelo pesado.' }],
      tips: ['Podá después de la floración para mantenerlo compacto.'],
      riegoCadaDias: 7, fertilizarCadaDias: 90, toxica: ''
    },
    {
      id: 'aloe', nombre: 'Aloe vera', cientifico: 'Aloe vera', cat: 'cactus', emoji: '🪴', tipoLote: 'Huerta Orgánica',
      luz: 'Mucha luz, con algo de sol directo suave.',
      riego: 'Regá a fondo y esperá a que el sustrato se seque por completo: cada 2 a 3 semanas.',
      sustrato: 'Mezcla para cactus, muy drenante.',
      temperatura: 'Entre 15 y 30 °C. No resiste heladas.',
      humedad: 'Baja.',
      fertilizacion: 'Muy poca; una vez en primavera.',
      problemas: [{ n: 'Hojas blandas o translúcidas', t: 'Exceso de agua. Sacala, revisá raíces y dejá secar.' }, { n: 'Hojas rojizas', t: 'Sol muy fuerte de golpe o frío.' }],
      tips: ['Separá los hijuelos para multiplicarla.'],
      riegoCadaDias: 14, fertilizarCadaDias: 180, toxica: 'Tóxica para perros y gatos si la ingieren.'
    },
    {
      id: 'echeveria', nombre: 'Suculenta (Echeveria)', cientifico: 'Echeveria elegans', cat: 'cactus', emoji: '🪴', tipoLote: 'Huerta Orgánica',
      luz: 'Mucha luz; sin ella se estira.',
      riego: 'Cuando el sustrato esté seco. Evitá mojar la roseta.',
      sustrato: 'Sustrato para cactus con arena gruesa o perlita.',
      temperatura: 'Entre 10 y 28 °C; protegela de heladas.',
      humedad: 'Baja.',
      fertilizacion: 'Muy poca, medio fertilizante en primavera.',
      problemas: [{ n: 'Se estira (etiolación)', t: 'Falta de luz. Acercala a una ventana luminosa.' }, { n: 'Hojas que se pudren', t: 'Exceso de riego o agua acumulada en la roseta.' }],
      tips: ['Se multiplica con una sola hoja sana apoyada sobre sustrato seco.'],
      riegoCadaDias: 10, fertilizarCadaDias: 120, toxica: ''
    },
    {
      id: 'potus', nombre: 'Potus', cientifico: 'Epipremnum aureum', cat: 'follaje', emoji: '🍃', tipoLote: 'Huerta Orgánica',
      luz: 'Luz brillante indirecta; tolera poca luz.',
      riego: 'Cuando los 2–3 cm de arriba estén secos.',
      sustrato: 'Sustrato universal con perlita.',
      temperatura: 'Entre 15 y 30 °C.',
      humedad: 'Media. Tolera ambientes secos.',
      fertilizacion: 'Fertilizante líquido diluido cada mes en primavera y verano.',
      problemas: [{ n: 'Hojas amarillas', t: 'Casi siempre es exceso de riego.' }, { n: 'Puntas marrones', t: 'Aire seco o sales acumuladas.' }],
      tips: ['Se enraíza fácil en agua desde un esqueje.'],
      riegoCadaDias: 7, fertilizarCadaDias: 30, toxica: 'Tóxico para mascotas si lo mastican.'
    },
    {
      id: 'lirio-paz', nombre: 'Lirio de la paz', cientifico: 'Spathiphyllum spp.', cat: 'floracion', emoji: '🤍', tipoLote: 'Huerta Orgánica',
      luz: 'Luz indirecta o semisombra.',
      riego: 'Mantené el sustrato apenas húmedo. Se desploma cuando tiene sed y se recupera al regar.',
      sustrato: 'Sustrato rico en materia orgánica y drenaje.',
      temperatura: 'Entre 18 y 27 °C.',
      humedad: 'Alta; ayuda pulverizar o agrupar plantas.',
      fertilizacion: 'Fertilizante diluido cada 3 a 4 semanas en primavera y verano.',
      problemas: [{ n: 'No florece', t: 'Falta de luz. Movela a un lugar más luminoso sin sol directo.' }, { n: 'Puntas secas', t: 'Aire seco o agua con mucho cloro.' }],
      tips: ['Limpiá las hojas con un paño húmedo.'],
      riegoCadaDias: 5, fertilizarCadaDias: 30, toxica: 'Tóxica para mascotas y niños si la ingieren.'
    },
    {
      id: 'monstera', nombre: 'Monstera', cientifico: 'Monstera deliciosa', cat: 'follaje', emoji: '🌿', tipoLote: 'Huerta Orgánica',
      luz: 'Luz brillante indirecta.',
      riego: 'Cuando los 3–5 cm de arriba estén secos.',
      sustrato: 'Mezcla aireada: universal, corteza y perlita.',
      temperatura: 'Entre 18 y 29 °C.',
      humedad: 'Media a alta.',
      fertilizacion: 'Fertilizante líquido mensual en primavera y verano.',
      problemas: [{ n: 'Hojas sin cortes', t: 'Poca luz o planta joven.' }, { n: 'Hojas amarillas', t: 'Exceso de agua.' }],
      tips: ['Dale un tutor de musgo para que trepe.'],
      riegoCadaDias: 7, fertilizarCadaDias: 30, toxica: 'Tóxica para mascotas si la ingieren.'
    },
    {
      id: 'orquidea', nombre: 'Orquídea mariposa', cientifico: 'Phalaenopsis spp.', cat: 'orquideas', emoji: '🪷', tipoLote: 'Huerta Orgánica',
      luz: 'Luz brillante sin sol directo.',
      riego: 'Sumergí la maceta unos 10 minutos y dejá drenar, cada 7 a 10 días. Las raíces pasan de plateadas a verdes cuando se hidratan.',
      sustrato: 'Corteza de pino para orquídeas, nunca tierra común.',
      temperatura: 'Entre 18 y 28 °C; una noche más fresca estimula la floración.',
      humedad: 'Media a alta.',
      fertilizacion: 'Fertilizante para orquídeas muy diluido cada 2 semanas en crecimiento.',
      problemas: [{ n: 'Raíces blandas y marrones', t: 'Exceso de agua. Cortá las podridas y dejá secar.' }, { n: 'Flores que caen', t: 'Corrientes de aire, cambios bruscos o falta de luz.' }],
      tips: ['No cortes la vara si sigue verde: puede volver a florecer.'],
      riegoCadaDias: 8, fertilizarCadaDias: 14, toxica: ''
    },
    {
      id: 'rosa', nombre: 'Rosa', cientifico: 'Rosa spp.', cat: 'floracion', emoji: '🌹', tipoLote: 'Huerta Orgánica',
      luz: 'Sol directo al menos 6 horas.',
      riego: 'Profundo y espaciado; mojá el suelo, no las hojas.',
      sustrato: 'Suelo profundo y fértil, con compost.',
      temperatura: 'Templada; aguanta frío invernal.',
      humedad: 'Media; buena ventilación.',
      fertilizacion: 'Abono para rosales al brotar y durante la floración.',
      problemas: [{ n: 'Mancha negra', t: 'Manchas oscuras en hojas con clima húmedo. Retirá hojas y regá al pie.' }, { n: 'Pulgones', t: 'En brotes tiernos. Agua a presión o jabón potásico.' }],
      tips: ['Podá a fines del invierno y sacá las flores marchitas.'],
      riegoCadaDias: 4, fertilizarCadaDias: 30, toxica: ''
    },
    {
      id: 'malvon', nombre: 'Malvón', cientifico: 'Pelargonium spp.', cat: 'floracion', emoji: '🌺', tipoLote: 'Huerta Orgánica',
      luz: 'Sol directo o muy luminoso.',
      riego: 'Moderado: dejá secar la superficie entre riegos.',
      sustrato: 'Sustrato drenante.',
      temperatura: 'Entre 10 y 28 °C; protegelo de heladas fuertes.',
      humedad: 'Baja a media.',
      fertilizacion: 'Fertilizante para floración cada 2 a 3 semanas.',
      problemas: [{ n: 'Pocas flores', t: 'Falta de sol o exceso de nitrógeno.' }, { n: 'Tallos blandos', t: 'Exceso de agua.' }],
      tips: ['Pellizcá las puntas para que ramifique más.'],
      riegoCadaDias: 4, fertilizarCadaDias: 21, toxica: 'Tóxico para mascotas si lo ingieren.'
    },
    {
      id: 'hongo-ostra', nombre: 'Hongo ostra', cientifico: 'Pleurotus ostreatus', cat: 'hongos', emoji: '🍄', tipoLote: 'Hongos Gourmet',
      luz: 'Poca luz indirecta; la necesita para orientar la fructificación.',
      riego: 'No se riega: se pulveriza agua 1 a 3 veces por día para mantener humedad alta.',
      sustrato: 'Paja o aserrín pasteurizados y inoculados con micelio.',
      temperatura: 'Fructifica entre 15 y 24 °C según la cepa.',
      humedad: 'Humedad del aire de 85 a 95% con aire fresco.',
      fertilizacion: 'No lleva fertilizante.',
      problemas: [{ n: 'Moho verde (Trichoderma)', t: 'Manchas verdes en el sustrato: contaminación. Descartá el bloque lejos de la sala.' }, { n: 'Hongos con tallos largos y sombrero chico', t: 'Falta de aire fresco (exceso de CO₂).' }],
      tips: ['Cosechá antes de que los bordes del sombrero se enrollen hacia arriba.'],
      riegoCadaDias: 1, fertilizarCadaDias: null, toxica: ''
    }
  ];

  PLANTAS.forEach(p => {
    p.secciones = [
      { t: 'Luz', icono: 'sun', x: p.luz },
      { t: 'Riego', icono: 'droplets', x: p.riego },
      { t: 'Sustrato', icono: 'layers', x: p.sustrato },
      { t: 'Temperatura', icono: 'thermometer', x: p.temperatura },
      { t: 'Humedad', icono: 'cloud-drizzle', x: p.humedad },
      { t: 'Fertilización', icono: 'flask-conical', x: p.fertilizacion }
    ].filter(s => s.x);
    p.lecciones = p.secciones.length + 2; // + problemas + consejos
  });

  function buscar(texto, cat) {
    const q = String(texto || '').trim().toLowerCase();
    const sinAcentos = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
    const nq = sinAcentos(q);
    return PLANTAS.filter(p => {
      if (cat && cat !== 'todas' && p.cat !== cat) return false;
      if (!nq) return true;
      return sinAcentos((p.nombre + ' ' + p.cientifico).toLowerCase()).includes(nq);
    });
  }

  root.HashishiPlantas = { CATEGORIAS, PLANTAS, buscar };
})(typeof self !== 'undefined' ? self : this);
