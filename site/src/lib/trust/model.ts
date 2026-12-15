/**
 * TRUST-01 · «Comprobar esta cifra». Modelo neutro (sin HTML) con el origen, significado y tratamiento de una
 * observación del catálogo de DATA-01. No añade metadatos: solo reorganiza los que el motor ya acredita y
 * marca como «no consta» lo que no se conserva. Lo pintan CheckFigure.astro (compilación) y client.ts (navegador).
 */
import type { Statistics } from '../catalog/engine.ts';
import { availabilityLabels, type IndicatorDef, type Observation } from '../catalog/types.ts';
import { describeObservation, formatValue, short } from '../query/answer.ts';
import { statisticsPeriod, statisticsTime } from '../presentation/statistics.ts';

export const siteOrigin = 'https://infocs.hazlotuyo.pro';

export interface TrustFact { label: string; value: string; href?: string; note?: string }
/** Cada dato que respalda la cifra: una observación de la fuente (o varios, en variaciones y diferencias). */
export interface TrustSubject {
  /** Distinto de null cuando hay varios sujetos («Valor inicial», nombre del municipio…). */
  role: string | null;
  municipality: { code: string; name: string };
  period: string;
  /** Periodo tal como lo identifica el catálogo (p. ej. «2026-11»). */
  periodKey: string;
  value: string;
  /** Marca original publicada, cuando no coincide con el valor mostrado (p. ej. «7,3 miles de €»). */
  raw: string | null;
  availability: { state: Observation['availability']; label: string };
  /** Siempre visibles: distinguen el dato (naturaleza, fuente, consulta). */
  essential: TrustFact[];
  /** Plegados: identificación técnica del original. */
  technical: TrustFact[];
  warnings: string[];
  /** Metadatos de procedencia que no se conservan para esta observación. */
  missing: string[];
}
export interface TrustDerivation {
  /** Qué ha calculado InfoCs y a partir de qué, en lenguaje ciudadano. */
  summary: string;
  formula: string;
  inputs: { label: string; value: string; organization: string }[];
  limitations: string[];
}
export interface FigureCheck {
  indicator: { id: string; name: string; definition: string };
  subjects: TrustSubject[];
  derivation: TrustDerivation | null;
  /** Reglas de comparabilidad y rupturas de la serie. */
  warnings: { label: string; text: string }[];
  /** Procedencia detallada conservada para todos los sujetos. */
  complete: boolean;
  reference: string;
  links: { label: string; href: string }[];
}

const ratio = (value: number) => new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 }).format(value);
/** Fecha acreditada. Un valor ISO se recorta al día; cualquier otro texto se muestra tal cual, sin interpretarlo. */
const day = (iso: string | null | undefined): string | null => {
  const m = iso && /^\d{4}-\d{2}-\d{2}/.exec(iso);
  return m ? m[0] : iso ? iso.slice(0, 32) : null;
};
const fact = (label: string, value: string | null, extra: Partial<TrustFact> = {}): TrustFact | null =>
  value ? { label, value, ...extra } : null;
const present = (items: (TrustFact | null)[]): TrustFact[] => items.filter((item): item is TrustFact => item !== null);

const stateWarning: Partial<Record<Observation['availability'], string>> = {
  cero_oficial: 'Es un cero publicado por la fuente: no es un dato ausente.',
  asignado: 'Valor asignado por el INE: no es una estimación municipal independiente.',
  estimacion: 'Estimación oficial: no es un recuento.',
  provisional: 'Dato provisional: la fuente puede revisarlo.',
  calculado: 'Cálculo de InfoCs a partir de otros datos oficiales; la fuente no lo publica como tal.',
  suprimido: 'La fuente suprime la cifra por secreto estadístico: no equivale a cero.',
  minimo: 'La fuente solo publica una cota inferior: no es la cifra exacta.',
  ausente: 'La fuente no publica este dato: no equivale a cero.',
  sin_fila: 'El municipio no figura en la distribución de la fuente para este periodo.',
  fuera_de_archivo: 'Periodo anterior al archivo conservado por InfoCs para este municipio.',
};

function subject(def: IndicatorDef, o: Observation, role: string | null, derivationOf: boolean): TrustSubject {
  const p = o.provenance;
  const described = describeObservation(o, def);
  const consulted = day(p.consultedAt);
  const preserved = day(p.preservedAt);
  const published = day(p.publishedAt);
  const documentation = p.documentation || def.sourceUrl;
  const missing = [
    ...(!p.url ? ['el enlace al recurso original'] : []), ...(!consulted ? ['la fecha de consulta'] : []),
    ...(!p.sha256 ? ['la huella SHA-256'] : []), ...(!p.edition ? ['la edición'] : []),
  ];
  // Las distribuciones de InfoCs son exportaciones generadas a partir del original, no distribuciones oficiales de la fuente.
  // Una distribución condicional (p. ej. la liquidación CONPREL) no existe para un municipio que la fuente no publica: se explica sin enlazar.
  const exports = def.distributions.map(d => fact(`Distribución de InfoCs · ${d.label}`, d.formats.join(', ').toUpperCase(),
    d.conditional && o.availability === 'sin_fila'
      ? { note: 'La fuente no publica este municipio: InfoCs no genera esta descarga.' }
      : { href: distributionJson(d.path, o.municipality) }));
  return {
    role, municipality: { code: o.municipality, name: '' }, period: statisticsPeriod(o.period), periodKey: o.period,
    value: described.text, raw: o.raw && !(o.value !== null && [String(o.value), formatValue(o.value, def, ''), formatValue(o.value, def).split(' ')[0]].includes(String(o.raw))) && !described.text.includes(o.raw) ? o.raw : null,
    availability: { state: o.availability, label: availabilityLabels[o.availability] },
    essential: present([
      fact('Organismo responsable', p.organization),
      ...exports,
      fact('Recurso original', p.url ? 'Fichero de origen de la fuente' : null, p.url ? { href: p.url } : {}),
      // La fecha de consulta se atribuye a lo que la acredita: el fichero conservado o la colección consultada.
      p.consultedScope === 'coleccion'
        ? fact('Colección consultada', consulted ? `Conjunto consultado el ${consulted}` : null,
            consulted ? { note: 'Fecha de la colección de la fuente, no acreditada para esta observación concreta.' } : {})
        : fact('Consulta acreditada', consulted ? `Consultado el ${consulted}` : null),
      fact('Conservación del original', preserved ? `Original conservado por InfoCs el ${preserved}` : null),
    ]),
    technical: present([
      fact('Metodología', documentation ? 'Documentación de la fuente' : null, documentation ? { href: documentation } : {}),
      fact('Edición publicada', p.edition),
      fact('Publicación de la fuente', published ? `Publicado el ${published}` : null),
      fact('SHA-256 del original', p.sha256 ?? null, p.sha256 ? { note: 'Huella registrada por InfoCs al conservar el fichero. No es una verificación independiente realizada en el momento de la consulta.' } : {}),
      fact('Referencia en el original', p.line !== null ? `Línea o fila ${p.line}` : null),
    ]),
    warnings: stateWarning[o.availability] && !(o.availability === 'calculado' && derivationOf) ? [stateWarning[o.availability]!] : [],
    missing,
  };
}

// La plantilla municipal acaba en punto («…/series.»); la del Atlas ya incluye «.json».
const distributionJson = (path: string, code: string) => path.replace('{ine}', code) + (path.endsWith('.') ? 'json' : '');

/** Evidencia compacta por integrante de un cálculo con muchos municipios (CONTEXT-01). Devuelve null cuando la
 * distribución es condicional y la observación acredita que la fuente no publica ese municipio: nunca se enlaza
 * una ruta que no se genera. */
export function municipalEvidence(def: IndicatorDef, code: string, observation: Observation | null = null): string | null {
  const distribution = def.distributions.find(d => d.path.includes('{ine}') && d.formats.includes('json'));
  if (!distribution) return null;
  if (distribution.conditional && (!observation || observation.availability === 'sin_fila')) return null;
  return distributionJson(distribution.path, code);
}

function linksFor(def: IndicatorDef, codes: readonly string[], period: string | null): { label: string; href: string }[] {
  const usable = period && def.periods.includes(period);
  const atlasPeriod = usable && !(def.id === 'empresas' && period < '2023') ? period! : undefined;
  const links = codes.map(code => ({ label: `Ficha municipal (${code})`, href: `/municipios/${code}/` }));
  if (def.distributions.some(d => d.id === 'atlas')) {
    const params = new URLSearchParams({ indicador: def.id, ...(atlasPeriod ? { periodo: atlasPeriod } : {}) });
    if (codes.length === 1) params.set('municipio', codes[0]);
    links.push({ label: 'Ver en el Atlas', href: '/atlas/?' + params });
    links.push({ label: 'Abrir en el Comparador', href: '/comparador/?' + new URLSearchParams({ indicador: def.id, ...(atlasPeriod ? { periodo: atlasPeriod } : {}), municipios: codes.join(',') }) });
  }
  return links;
}

/** Enlace reproducible de la consulta en el buscador de InfoCs. */
export function queryUrl(indicator: string, municipality: string | null): string {
  const params = new URLSearchParams({ q: indicator });
  if (municipality) params.set('municipio', municipality);
  return '/buscar/?' + params;
}

function assemble(def: IndicatorDef, towns: readonly { code: string; name: string }[], observations: readonly Observation[],
  roles: readonly (string | null)[], derivation: TrustDerivation | null): FigureCheck {
  const townOf = (code: string) => towns.find(t => t.code === code)!;
  const subjects = observations.map((o, i) => { const s = subject(def, o, roles[i], !!derivation); s.municipality.name = townOf(o.municipality).name; return s; });
  const reference = [
    ...subjects.map(s => `${def.organization} · ${def.name} · ${short(s.municipality.name)} (${s.municipality.code}) · ${s.period} · ${s.value}`),
  ].join('\n');
  const warnings = [
    { label: 'Comparabilidad', text: def.comparability.rule },
    ...def.discontinuities.map(d => ({ label: 'Ruptura', text: `${d.kind === 'metodologica' ? 'Cambio metodológico' : d.kind === 'fuente' ? 'Cambio de fuente' : 'Cambio de calendario'} a partir de ${statisticsPeriod(d.before)}: ${d.reason}` })),
    ...(def.note && def.note !== def.comparability.rule && !derivation ? [{ label: 'Nota del indicador', text: def.note }] : []),
  ];
  return {
    indicator: { id: def.id, name: def.name, definition: def.description },
    subjects, derivation, warnings,
    complete: subjects.every(s => s.missing.length === 0),
    reference: reference + `\nDato: ${derivation ? 'cálculo de InfoCs' : subjects[0] ? subjects[0].availability.label : 'dato no disponible'}. InfoCs: ${siteOrigin}${queryUrl(def.name.split(' · ')[0], towns.length === 1 ? short(towns[0].name) : null)}`,
    links: [{ label: 'Consultar en el buscador', href: queryUrl(def.name.split(' · ')[0], towns.length === 1 ? short(towns[0].name) : null) }, ...linksFor(def, [...new Set(towns.map(t => t.code))], observations.length ? observations[0].period : null)],
  };
}

/** Comprobación del punto que muestra una ficha del observatorio, identificándolo por su posición temporal (mismo periodo). */
export function checkPoint(stats: Statistics, indicator: string, code: string, time: number): FigureCheck | null {
  const def = stats.getIndicator(indicator);
  if (!def) return null;
  const series = stats.series(indicator, code, { includeUnpublished: true });
  if (!series.ok) return null;
  const o = series.data.observations.find(item => statisticsTime(item.period) === time);
  return o ? checkValue(stats, indicator, code, o.period) : null;
}


const townOf = (stats: Statistics, code: string) => stats.resolveMunicipality(code);
const townName = (stats: Statistics, code: string) => { const r = townOf(stats, code); return r.ok ? r.data.municipality.name : code; };
const signed = (value: number, def: IndicatorDef) => (value > 0 ? '+' : '') + formatValue(value, def);

function derivationOf(stats: Statistics, o: Observation): TrustDerivation | null {
  const d = stats.derivation(o);
  if (!d) return null;
  return {
    summary: 'Este valor no lo publica la fuente como tal: lo calcula InfoCs a partir de otros datos oficiales.',
    formula: d.expression,
    inputs: d.inputs.map(input => {
      const inputDef = stats.getIndicator(input.indicator)!;
      return {
        label: `${inputDef.name} · ${input.alignment}`,
        value: input.observation ? `${describeObservation(input.observation, inputDef).text} (${statisticsPeriod(input.observation.period)})` : 'Dato de entrada no disponible',
        organization: input.observation ? input.observation.provenance.organization : inputDef.organization,
      };
    }),
    limitations: ['El resultado depende de cada dato de entrada y se redondea; sin alguno de ellos InfoCs no publica la cifra.',
      'El denominador procede de otra estadística, con su propia fecha de referencia.'],
  };
}

/** Valor publicado de un indicador para un municipio y periodo (el último publicado si no se indica). */
export function checkValue(stats: Statistics, indicator: string, code: string, period?: string | null): FigureCheck | null {
  const def = stats.getIndicator(indicator);
  if (!def) return null;
  const result = period ? stats.observation(indicator, code, period) : stats.provenance(indicator, code);
  if (!result.ok) return null;
  const o = 'observation' in result.data ? result.data.observation : result.data;
  return assemble(def, [{ code, name: townName(stats, code) }], [o], [null], derivationOf(stats, o));
}

/** Dos versiones de una cifra, con la procedencia de cada edición conservada en CHANGE-01. */
export function checkArchivedObservations(def: IndicatorDef, town: { code: string; name: string },
  before: Observation | null, after: Observation, derivation: TrustDerivation | null): FigureCheck {
  return assemble({ ...def, distributions: [] }, [town], before ? [before, after] : [after],
    before ? ['Edición anterior', 'Edición posterior'] : ['Edición posterior'], derivation);
}

/** Variación entre dos periodos calculada por InfoCs. Null si el motor no admite el cálculo: no se fuerza. */
export function checkChange(stats: Statistics, indicator: string, code: string, from: string, to: string): FigureCheck | null {
  const def = stats.getIndicator(indicator);
  if (!def) return null;
  const result = stats.change(indicator, code, from, to);
  if (!result.ok) return null;
  const { from: a, to: b, absolute, percent, formula } = result.data;
  return assemble(def, [{ code, name: townName(stats, code) }], [a, b], ['Valor inicial', 'Valor final'], {
    summary: `InfoCs resta dos valores publicados de la misma serie: ${describeObservation(b, def).text} de ${statisticsPeriod(b.period)} menos ${describeObservation(a, def).text} de ${statisticsPeriod(a.period)}.`,
    formula: `${formula.absolute} = ${signed(absolute, def)}. ${percent === null ? 'Variación porcentual: no definida.' : `${formula.percent} = ${percent.toFixed(2).replace('.', ',')} %`}`,
    inputs: [a, b].flatMap(o => [
      { label: `${statisticsPeriod(o.period)} · ${availabilityLabels[o.availability].toLowerCase()}`, value: describeObservation(o, def).text, organization: o.provenance.organization },
      ...(derivationOf(stats, o)?.inputs ?? []),
    ]),
    limitations: ['La variación compara solo los dos periodos elegidos: no describe los intermedios.',
      ...(def.formula ? [`Cada extremo se calcula así: ${def.formula.expression}. Se usan los valores ya publicados por InfoCs.`] : []), ...result.notes],
  });
}

/** Diferencia entre dos municipios en un periodo calculada por InfoCs. */
export function checkDifference(stats: Statistics, indicator: string, a: string, b: string, period?: string): FigureCheck | null {
  const def = stats.getIndicator(indicator);
  if (!def) return null;
  const result = stats.difference(indicator, a, b, period);
  if (!result.ok) return null;
  const d = result.data;
  return assemble(def, [a, b].map(code => ({ code, name: townName(stats, code) })), [d.a, d.b], [short(townName(stats, a)), short(townName(stats, b))], {
    summary: `InfoCs resta, en el mismo periodo, el valor de ${short(townName(stats, a))} y el de ${short(townName(stats, b))}.`,
    formula: `${d.formula.absolute} = ${signed(d.absolute, def)}. ${d.formula.ratio} = ${d.ratio === null ? 'no definido (valor inicial cero)' : ratio(d.ratio)}`,
    inputs: [d.a, d.b].map(o => ({ label: `${short(townName(stats, o.municipality))} · ${statisticsPeriod(o.period)}`, value: describeObservation(o, def).text, organization: o.provenance.organization })),
    limitations: ['Solo se restan valores del mismo periodo y grupo metodológico.', ...result.notes],
  });
}
