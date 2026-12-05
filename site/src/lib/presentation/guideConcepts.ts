const subsidies = 'https://www.boe.es/buscar/act.php?id=BOE-A-2003-20977';

export const guideSections = [
  {
    id: 'publicaciones-y-tramites',
    title: 'Publicaciones y trámites',
    concepts: [
      {
        id: 'convocatoria-y-bases',
        title: 'Convocatoria y bases reguladoras',
        explanation: 'La convocatoria inicia el procedimiento de concesión competitiva de una subvención y concreta cómo presentar la solicitud. Las bases reguladoras recogen las reglas de la ayuda, como su objeto, requisitos y criterios.',
        practical: 'Para entender una ayuda, lee ambos documentos y comprueba qué indican sobre tu caso.',
        references: [
          { label: 'Ley 38/2003, art. 17 · Bases reguladoras', href: subsidies + '#a17' },
          { label: 'Ley 38/2003, art. 23 · Inicio del procedimiento', href: subsidies + '#a23' },
        ],
      }, {
        id: 'extracto',
        title: 'Extracto de una convocatoria',
        explanation: 'Es el anuncio resumido que se publica en el diario oficial correspondiente dentro del procedimiento de publicidad previsto para las subvenciones.',
        practical: 'Usa el extracto para localizar la convocatoria completa. Contrasta los requisitos, documentos y plazos con el texto de la fuente.',
        references: [{ label: 'Ley 38/2003, art. 20.8 · Publicidad', href: subsidies + '#a20' }],
      }, {
        id: 'informacion-publica',
        title: 'Información pública',
        explanation: 'Trámite en el que se puede consultar el expediente, o la parte que indique el anuncio, y presentar alegaciones durante el plazo que comunique el organismo.',
        practical: 'El anuncio oficial indica dónde consultar los documentos y cómo presentar alegaciones.',
        references: [{ label: 'Ley 39/2015, art. 83 · Información pública', href: 'https://www.boe.es/buscar/act.php?id=BOE-A-2015-10565#a83' }],
      }, {
        id: 'sede-electronica',
        title: 'Sede electrónica',
        explanation: 'Es la dirección en internet de una administración u organismo público desde la que ofrece información y servicios en el ámbito de sus competencias.',
        practical: 'Empieza por la sede del organismo responsable y comprueba allí el trámite y la forma de presentación.',
        references: [{ label: 'Ley 40/2015, art. 38 · La sede electrónica', href: 'https://www.boe.es/buscar/act.php?id=BOE-A-2015-10566#a38' }],
      },
    ],
  }, {
    id: 'tipos-de-concesion',
    title: 'Formas de conceder una subvención',
    concepts: [
      {
        id: 'concurrencia-competitiva',
        title: 'Concurrencia competitiva',
        explanation: 'La administración compara las solicitudes y aplica los criterios publicados para ordenarlas y conceder las ayudas dentro del crédito disponible.',
        practical: 'Consulta los criterios de valoración y los requisitos de la convocatoria concreta.',
        references: [{ label: 'Ley 38/2003, art. 22.1 · Concurrencia competitiva', href: subsidies + '#a22' }],
      }, {
        id: 'concesion-directa',
        title: 'Concesión directa',
        explanation: 'Modalidad prevista para supuestos determinados, como subvenciones nominativas presupuestarias, ayudas impuestas por ley o casos excepcionales debidamente justificados.',
        practical: 'Para conocer el alcance de un registro, comprueba el acto, el convenio o la norma que cite la fuente.',
        references: [{ label: 'Ley 38/2003, art. 22.2 · Concesión directa', href: subsidies + '#a22' }],
      },
    ],
  }, {
    id: 'lectura-de-infocs',
    title: 'Cómo leer InfoCs',
    concepts: [{
      id: 'fechas',
      title: 'Publicación, recepción, detección y solicitud',
      explanation: 'La publicación corresponde al documento oficial. La recepción es la fecha indicada por BDNS. Detección y comprobación describen cuándo InfoCs incorporó u observó un registro. Las fechas o condiciones de solicitud son las que la fuente comunica para ese procedimiento.',
      practical: 'Comprueba el plazo en la publicación oficial y sus documentos. La fecha de detección explica el historial del portal.',
      references: [
        { label: 'Fuentes y cobertura de InfoCs', href: '/fuentes/' },
        { label: 'SNPSAP · Preguntas frecuentes sobre plazos', href: 'https://www.infosubvenciones.es/bdnstrans/faqs' },
      ],
    }],
  },
] as const;
