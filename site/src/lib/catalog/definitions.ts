import type { Comparability, Discontinuity, Formula, Measure } from './types.ts';

/**
 * Metadatos editoriales del catálogo. Las unidades, organismos, URLs, metodologías, periodos, valores y
 * procedencia NO se duplican aquí: se leen de los contratos y distribuciones existentes (providers.ts).
 */
export interface Editorial {
  /** Nombre único cuando el de la fuente es ambiguo (desgloses con etiquetas como «Industria»). */
  name?: string;
  category: string;
  description: string;
  synonyms: string[];
  preferredFor?: string[];
  measure: Measure;
  comparability: Comparability;
  discontinuities?: Discontinuity[];
  formula?: Formula;
  perCapita?: string;
  breakdownOf?: string;
  derived?: boolean;
}

const dirceBreak: Discontinuity = {
  before: '2023', kind: 'metodologica',
  reason: 'La edición de 2023 del DIRCE cambió la definición aplicada y rompe la comparabilidad con 2022 y anteriores.',
};
const rules = {
  padron: 'Población residente del Padrón a 1 de enero.',
  rentaPersona: 'Renta neta media por persona del Atlas de distribución de renta (INE). Los valores asignados no son estimaciones municipales independientes.',
  rentaHogar: 'Renta neta media por hogar del Atlas de distribución de renta (INE). Los valores asignados no son estimaciones municipales independientes.',
  paroCsv: 'Paro registrado total de la distribución CSV del SEPE. No se combina con el total ni los desgloses de la distribución XLS.',
  paroXls: 'Paro registrado de la distribución XLS del SEPE (total de la tabla y desglose por sexo y edad). No se combina con el CSV; las supresiones impiden que los grupos sumen el total.',
  tgss: 'Afiliaciones por municipio de cotización de la TGSS (lugar de trabajo administrativo). No se combina con la afiliación por residencia.',
  reta: 'Afiliaciones al régimen de autónomos (RETA) de la TGSS. Subconjunto de la afiliación, no un recuento de empresas.',
  ive: 'Personas afiliadas por municipio de residencia (IVE). No se combina con la afiliación por lugar de trabajo de la TGSS.',
  contratos: 'Contratos registrados por el SEPE durante el mes. Cuentan contratos, no personas.',
  dirce: 'Empresas activas a 1 de enero por municipio de sede (DIRCE). Una empresa puede tener varios establecimientos.',
  dirceSector: 'Detalle sectorial del DIRCE, publicado según el tamaño del municipio; no siempre suma el total.',
} as const;

const c = (group: string, rule: string, extra: Partial<Comparability> = {}): Comparability => ({ group, rule, ...extra });

const sectors = [['agricultura', 'agricultura'], ['industria', 'industria'], ['construccion', 'construcción'], ['servicios', 'servicios']] as const;
const ageGroups = [['menores25', 'menores de 25 años', 'menores de 25'], ['25a44', 'de 25 a 44 años', '25 a 44'], ['45omas', 'de 45 años o más', '45 o más']] as const;
const sexes = [['hombres', 'hombres'], ['mujeres', 'mujeres']] as const;

export const editorial: Record<string, Editorial> = {
  poblacion: {
    category: 'Demografía', measure: 'stock', comparability: c('poblacion-padron', rules.padron),
    description: 'Habitantes empadronados en el municipio a 1 de enero de cada año.',
    synonyms: ['población', 'habitantes', 'vecinos', 'cuánta gente vive', 'cuánta gente hay', 'cuántas personas viven', 'número de habitantes', 'empadronados', 'padrón', 'población empadronada', 'población municipal', 'cuántos viven', 'poblacio', 'habitants'],
    preferredFor: ['habitantes', 'población', 'padrón'],
  },
  'renta-media': {
    category: 'Renta', measure: 'media', comparability: c('renta-adrh-persona', rules.rentaPersona),
    description: 'Renta neta media anual por persona del Atlas de distribución de renta de los hogares.',
    synonyms: ['renta', 'renta media', 'renta por persona', 'renta neta media', 'renta per cápita', 'ingresos medios por persona', 'renda'],
    preferredFor: ['renta', 'renta media'],
  },
  'renta-hogar': {
    category: 'Renta', measure: 'media', comparability: c('renta-adrh-hogar', rules.rentaHogar),
    description: 'Renta neta media anual por hogar del Atlas de distribución de renta de los hogares.',
    synonyms: ['renta por hogar', 'renta neta media por hogar', 'ingresos medios por hogar', 'renta de los hogares'],
  },
  'paro-registrado': {
    category: 'Actividad y empleo', measure: 'stock', comparability: c('paro-sepe-csv', rules.paroCsv, { seasonal: true }),
    description: 'Personas inscritas como paradas en los servicios públicos de empleo, total mensual de la distribución CSV del SEPE.',
    synonyms: ['paro', 'paro registrado', 'parados', 'desempleo', 'desempleados', 'personas en paro', 'atur'],
    preferredFor: ['paro', 'parados', 'desempleo', 'paro registrado', 'desempleados', 'personas en paro'],
  },
  'afiliacion-tgss': {
    category: 'Actividad y empleo', measure: 'stock', comparability: c('afiliacion-tgss', rules.tgss, { seasonal: true }),
    description: 'Afiliaciones registradas por la TGSS al cierre del mes, según el municipio de adscripción administrativa.',
    synonyms: ['afiliación', 'afiliación tgss', 'afiliaciones', 'afiliados', 'afiliados a la seguridad social', 'afiliación a la seguridad social', 'cotizantes', 'afiliación por lugar de trabajo'],
  },
  autonomos: {
    category: 'Actividad y empleo', measure: 'stock', comparability: c('afiliacion-tgss-reta', rules.reta, { seasonal: true }),
    description: 'Afiliaciones al Régimen Especial de Trabajadores Autónomos al cierre del mes.',
    synonyms: ['autónomos', 'trabajadores autónomos', 'afiliación de autónomos', 'reta', 'autonomos'],
    preferredFor: ['autónomos', 'autonomos'],
  },
  'afiliados-residencia': {
    category: 'Actividad y empleo', measure: 'stock', comparability: c('afiliados-ive-residencia', rules.ive),
    description: 'Personas afiliadas a la Seguridad Social según su municipio de residencia (IVE, trimestral).',
    synonyms: ['afiliados', 'afiliación', 'afiliaciones', 'afiliados por residencia', 'personas afiliadas por residencia', 'afiliados residentes', 'afiliación por residencia', 'afiliados según residencia'],
  },
  contratos: {
    category: 'Actividad y empleo', measure: 'flujo', comparability: c('contratos-sepe', rules.contratos, { seasonal: true }),
    description: 'Contratos registrados en el municipio durante el mes. Una persona puede firmar varios.',
    synonyms: ['contratos', 'contratación', 'contratos registrados', 'contratos firmados', 'contractes'],
    preferredFor: ['contratos', 'contratación', 'contratos registrados'],
  },
  empresas: {
    category: 'Actividad y empleo', measure: 'stock', comparability: c('empresas-dirce', rules.dirce), discontinuities: [dirceBreak],
    description: 'Empresas activas a 1 de enero con sede en el municipio.',
    synonyms: ['empresas', 'empresas activas', 'tejido empresarial', 'número de empresas', 'dirce', 'empreses'],
    preferredFor: ['empresas', 'empresas activas'],
  },
  'paro-total-fuente': {
    category: 'Actividad y empleo', measure: 'stock', comparability: c('paro-sepe-xls', rules.paroXls, { seasonal: true }),
    description: 'Total de paro de la tabla XLS del SEPE que acompaña al desglose por sexo y edad. Distribución distinta del paro registrado CSV.',
    synonyms: ['total de paro de la tabla del sepe', 'paro total xls', 'total de paro del desglose por edad'],
  },
  'alquiler-mensual': {
    category: 'Vivienda', measure: 'mediana', comparability: c('alquiler-serpavi-mensual', 'Mediana del alquiler mensual declarado en el IRPF (SERPAVI). Distinta del alquiler anunciado.'),
    description: 'Mediana anual del alquiler mensual declarado en el IRPF para vivienda habitual de tipo colectivo.',
    synonyms: ['alquiler', 'alquiler mensual', 'precio del alquiler', 'alquiler declarado', 'renta del alquiler', 'lloguer'],
    preferredFor: ['alquiler', 'alquiler mensual', 'precio del alquiler'],
  },
  'alquiler-m2': {
    category: 'Vivienda', measure: 'mediana', comparability: c('alquiler-serpavi-m2', 'Mediana de la renta mensual por m² declarada en el IRPF (SERPAVI).'),
    description: 'Mediana anual del alquiler declarado por metro cuadrado y mes.',
    synonyms: ['alquiler por metro cuadrado', 'alquiler por m2', 'alquiler por m²', 'precio del alquiler por metro cuadrado'],
  },
  compraventas: {
    category: 'Vivienda', measure: 'flujo', comparability: c('compraventas-mivau', 'Transacciones de vivienda ante notario por trimestre (MIVAU). Los trimestres provisionales no entran en variaciones.', { seasonal: true }),
    description: 'Número de compraventas de vivienda formalizadas en el trimestre.',
    synonyms: ['compraventas', 'compraventas de viviendas', 'transacciones de vivienda', 'transacciones inmobiliarias', 'ventas de viviendas', 'compravendes'],
    preferredFor: ['compraventas', 'transacciones'],
  },
  'precio-compraventa': {
    category: 'Vivienda', measure: 'media', comparability: c('precio-ine-urbanos', 'Precio medio anual de transacciones notariales de vivienda libre (INE, Indicadores Urbanos). Cobertura municipal limitada.'),
    description: 'Precio medio anual de las compraventas de vivienda libre. Solo se publica para los municipios que alcanzan el umbral del INE.',
    synonyms: ['precio de compraventa', 'precio medio de la vivienda', 'precio de la vivienda', 'precio medio de compraventa', 'precio de venta de la vivienda'],
    preferredFor: ['precio de la vivienda'],
  },
  'viviendas-turisticas': {
    category: 'Vivienda', measure: 'stock', comparability: c('viviendas-turisticas-ine', 'Estimación experimental del INE a partir de plataformas. Distinta del registro de licencias.', { sameSubPeriod: true }),
    description: 'Viviendas turísticas anunciadas en las principales plataformas, estimadas por el INE.',
    synonyms: ['viviendas turísticas', 'pisos turísticos', 'alojamiento turístico', 'viviendas de uso turístico', 'airbnb', 'habitatges turístics'],
    preferredFor: ['viviendas turísticas', 'pisos turísticos'],
    discontinuities: [{
      before: '2024-11', kind: 'calendario',
      reason: 'El INE pasó de publicar febrero y agosto a publicar mayo y noviembre; solo son comparables los mismos meses.',
    }],
  },
  'parque-residencial': {
    category: 'Vivienda', measure: 'stock', comparability: c('parque-censo-2021', 'Viviendas familiares convencionales del Censo 2021: fotografía de un solo año.'),
    description: 'Viviendas familiares convencionales censadas en 2021, principales y no principales.',
    synonyms: ['parque de viviendas', 'parque residencial', 'viviendas censadas', 'número de viviendas', 'viviendas', 'censo de viviendas'],
    preferredFor: ['viviendas', 'número de viviendas', 'parque de viviendas'],
  },
  'deuda-viva': {
    category: 'Dinero público', measure: 'importe', perCapita: 'deuda-por-habitante', comparability: c('deuda-pde', 'Deuda viva del ayuntamiento a 31 de diciembre (protocolo de déficit excesivo), en euros.'),
    description: 'Saldo de deuda viva del ayuntamiento a 31 de diciembre de cada ejercicio.',
    synonyms: ['deuda', 'deuda viva', 'deuda municipal', 'deuda del ayuntamiento', 'cuánto debe el ayuntamiento', 'endeudamiento', 'deute'],
    preferredFor: ['deuda', 'deuda viva', 'deuda municipal', 'deuda del ayuntamiento', 'cuánto debe el ayuntamiento'],
  },
  'deuda-por-habitante': {
    category: 'Dinero público', measure: 'ratio', derived: true, comparability: c('deuda-por-habitante', 'Deuda viva a 31/12 dividida por el padrón a 1/1 del mismo ejercicio. Cálculo de InfoCs.'),
    description: 'Deuda viva por habitante: cálculo de InfoCs con el padrón del mismo ejercicio.',
    synonyms: ['deuda por habitante', 'deuda viva por habitante', 'deuda per cápita', 'deuda por vecino', 'cuánto debe por habitante', 'deuda por persona'],
    formula: {
      expression: 'Deuda viva a 31 de diciembre (€) / población del padrón a 1 de enero del mismo ejercicio',
      inputs: [{ indicator: 'deuda-viva', alignment: 'ejercicio (31 dic)' }, { indicator: 'poblacion', alignment: 'mismo año (1 ene)' }],
    },
  },
  'ingresos-liquidados': {
    category: 'Dinero público', measure: 'importe', comparability: c('liquidacion-ingresos', 'Derechos reconocidos netos del presupuesto del ayuntamiento (liquidación definitiva, CONPREL).'),
    description: 'Ingresos liquidados del presupuesto del ayuntamiento en el ejercicio.',
    synonyms: ['ingresos', 'ingresos liquidados', 'ingresos del ayuntamiento', 'ingresos municipales', 'liquidación de ingresos'],
    preferredFor: ['ingresos', 'ingresos liquidados', 'ingresos del ayuntamiento'],
  },
  'gastos-liquidados': {
    category: 'Dinero público', measure: 'importe', perCapita: 'gasto-por-habitante', comparability: c('liquidacion-gastos', 'Obligaciones reconocidas netas del presupuesto del ayuntamiento (liquidación definitiva, CONPREL).'),
    description: 'Gastos liquidados (obligaciones reconocidas netas) del presupuesto del ayuntamiento en el ejercicio.',
    synonyms: ['gastos', 'gastos liquidados', 'gasto del ayuntamiento', 'gastos municipales', 'liquidación de gastos', 'presupuesto gastado'],
    preferredFor: ['gastos', 'gastos liquidados', 'gasto del ayuntamiento'],
  },
  'gasto-por-habitante': {
    category: 'Dinero público', measure: 'ratio', derived: true, comparability: c('gasto-por-habitante', 'Gasto liquidado dividido por el padrón a 1/1 del mismo ejercicio. Cálculo de InfoCs.'),
    description: 'Gasto liquidado por habitante: cálculo de InfoCs con el padrón del mismo ejercicio.',
    synonyms: ['gasto por habitante', 'gasto liquidado por habitante', 'gasto per cápita', 'gasto por vecino', 'gasto municipal por habitante'],
    formula: {
      expression: 'Obligaciones reconocidas netas (€) / población del padrón a 1 de enero del mismo ejercicio',
      inputs: [{ indicator: 'gastos-liquidados', alignment: 'ejercicio' }, { indicator: 'poblacion', alignment: 'mismo año (1 ene)' }],
    },
  },
};

const add = (id: string, entry: Editorial) => { editorial[id] = entry; };

for (const [slug, noun] of sectors) {
  const sector = noun;
  add('contratos-' + slug, {
    name: 'Contratos registrados · ' + sector[0].toUpperCase() + sector.slice(1),
    category: 'Actividad y empleo', measure: 'flujo', breakdownOf: 'contratos', comparability: c('contratos-sepe-sector', 'Contratos del SEPE por sector. Solo se comparan entre sí; pueden no sumar el total.', { seasonal: true }),
    description: `Contratos registrados en el mes en el sector ${sector}.`, synonyms: [`contratos de ${sector}`, `contratos en ${sector}`, `contratación en ${sector}`],
  });
  add('residentes-' + slug, {
    name: 'Personas afiliadas por residencia · ' + sector[0].toUpperCase() + sector.slice(1),
    category: 'Actividad y empleo', measure: 'stock', breakdownOf: 'afiliados-residencia', comparability: c('afiliados-ive-residencia-sector', 'Afiliados por residencia según sector de actividad (IVE).'),
    description: `Personas afiliadas residentes en el municipio con actividad en ${sector}.`, synonyms: [`afiliados en ${sector}`, `afiliados residentes en ${sector}`, `afiliación en ${sector} por residencia`],
  });
}
add('residentes-varias-secciones', {
  name: 'Personas afiliadas por residencia · Varias secciones',
  category: 'Actividad y empleo', measure: 'stock', breakdownOf: 'afiliados-residencia', comparability: c('afiliados-ive-residencia-sector', 'Afiliados por residencia según sector de actividad (IVE).'),
  description: 'Personas afiliadas residentes con actividad en más de una sección.', synonyms: ['afiliados en varias secciones', 'afiliados con varias actividades'],
});
for (const [slug, label] of [['industria', 'industria'], ['construccion', 'construcción'], ['comercio', 'comercio, transporte y hostelería'], ['servicios', 'otros servicios']] as const) {
  add('empresa-' + slug, {
    name: 'Empresas activas · ' + label[0].toUpperCase() + label.slice(1),
    category: 'Actividad y empleo', measure: 'stock', breakdownOf: 'empresas', discontinuities: [dirceBreak], comparability: c('empresas-dirce-sector', rules.dirceSector),
    description: `Empresas activas con sede en el municipio cuya actividad principal es ${label}.`,
    synonyms: [`empresas de ${label}`, `empresas de ${slug}`, `empresas del sector ${slug}`],
  });
}
for (const [sexSlug, sex] of sexes) {
  for (const [ageSlug, age, short] of ageGroups) {
    add(`paro-${sexSlug}-${ageSlug}`, {
      name: `Paro por sexo y edad · ${sex[0].toUpperCase() + sex.slice(1)} ${age}`,
      category: 'Actividad y empleo', measure: 'stock', breakdownOf: 'paro-total-fuente', comparability: c('paro-sepe-xls', rules.paroXls, { seasonal: true }),
      description: `Personas en paro registrado, ${sex} ${age} (distribución XLS del SEPE).`,
      synonyms: [`paro de ${sex} ${age}`, `paro ${sex} ${short}`, `${sex} en paro ${age}`, `paro de ${sex}`, `paro ${sex}`],
    });
  }
}

export const functionalArea = (code: string, label: string): Editorial => ({
  category: 'Dinero público', measure: 'importe', breakdownOf: 'gastos-liquidados',
  comparability: c('gasto-funcional-conprel', 'Gasto liquidado por área de la clasificación por programas (CONPREL). No hay valor para áreas que la fuente no incluye: no se interpretan como cero.'),
  description: `Gasto liquidado del ayuntamiento en el área de gasto ${code}: ${label}.`,
  synonyms: [`gasto en ${label.toLowerCase()}`, `gasto funcional ${code}`, `área de gasto ${code}`],
});
