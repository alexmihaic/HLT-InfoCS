import { municipalities } from './municipalities';
import { captureAt, indicatorIds, indicators, snapshot, states } from './observatorio';
import { housingIds, housingIndicators, housingRows } from './municipalHousing';
import { employmentHeadlines, employmentRows } from './municipalEmployment';
import { financeSource, municipalDebt } from './municipalFinance';
import { liquidationExport, liquidationMethod, liquidationYears } from './municipalLiquidation';
import { noData, type AtlasCell, type AtlasDataset } from '../presentation/atlas';

type Entry = { period: string; cell: AtlasCell };
type AtlasIndicator = {
  id: string;
  label: string;
  category: string;
  unit: string;
  digits: number;
  source: string;
  sourceUrl: string;
  note?: string;
  read: (code: string) => Entry[];
};

function cell(value: number | null, state: string, marker?: string | null): AtlasCell {
  return value === null && marker ? [value, state, marker] : [value, state];
}

const territorial: AtlasIndicator[] = indicatorIds.map(id => ({
  id, ...indicators[id], digits: 0,
  category: id === 'poblacion' ? 'Demografía' : id === 'paro-registrado' ? 'Actividad y empleo' : 'Renta',
  sourceUrl: snapshot.municipalities['12040'][id].map(row => captureAt(row[4])?.documentation).filter(Boolean).at(-1)
    ?? snapshot.territory.url,
  note: id === 'paro-registrado' ? 'Personas inscritas en paro registrado. La disponibilidad puede diferir de la de los archivos de desglose del SEPE.' : undefined,
  read: code => snapshot.municipalities[code][id].map(([period, value, state, marker]) => ({
    period, cell: cell(value, states[state], state === 'suprimido' ? marker : null),
  })),
}));

const housing: AtlasIndicator[] = housingIds.map(id => {
  const { label, unit, digits, publisher, method, methodology } = housingIndicators[id];
  return { id, label, unit, digits, category: 'Vivienda', source: publisher, sourceUrl: method, note: methodology,
    read: code => housingRows(code, id).map(row => ({
      period: row.periodo, cell: cell(row.valor, row.estado_texto, row.estado === 'suprimido' ? row.marca_origen : null),
    })),
  };
});

const employment: AtlasIndicator[] = employmentHeadlines.map(spec => {
  const { id, label, unit, methodology } = spec;
  const [first] = employmentRows('12040', spec);
  return { id, label, unit, digits: 0, category: 'Actividad y empleo', source: first.organismo, sourceUrl: first.metodologia,
    note: methodology + (id === 'empresas' ? ' El atlas muestra los periodos desde 2023.' : ''),
    read: code => employmentRows(code, spec).map(row => ({
      period: row.periodo, cell: cell(row.valor, row.estado_texto, row.estado === 'suprimido' || row.estado === 'cota' ? row.marca_origen : null),
    })),
  };
});

const debt = [
  { id: 'deuda-viva', label: 'Deuda viva municipal', unit: '€', field: 'deuda_eur',
    note: 'Saldo de deuda viva a 31 de diciembre del ejercicio.' },
  { id: 'deuda-por-habitante', label: 'Deuda viva por habitante', unit: '€/habitante', field: 'deuda_por_habitante_eur',
    note: 'Cálculo de InfoCs. Saldo a 31 de diciembre dividido por el padrón oficial a 1 de enero del mismo ejercicio.' },
] as const;
const liquidation = [
  { id: 'ingresos-liquidados', label: 'Ingresos liquidados', unit: '€', field: 'ingresos_eur', state: 'estado_ingresos' },
  { id: 'gastos-liquidados', label: 'Gastos liquidados', unit: '€', field: 'gastos_eur', state: 'estado_gastos' },
  { id: 'gasto-por-habitante', label: 'Gasto liquidado por habitante', unit: '€/habitante', field: 'gasto_por_habitante_eur', state: 'estado_gasto_por_habitante' },
] as const;
const publicMoney: AtlasIndicator[] = [
  ...debt.map(({ field, ...spec }) => ({ ...spec,
    category: 'Dinero público', digits: 2, source: financeSource.publisher, sourceUrl: financeSource.catalogue,
    read: (code: string) => municipalDebt(code).map(row => ({
      period: row.ejercicio, cell: cell(row[field], row[field] === null ? 'Sin padrón compatible' :
        field === 'deuda_eur' ? 'Dato oficial' : 'Cálculo de InfoCs'),
    })),
  })),
  ...liquidation.map(({ field, state, ...spec }) => ({ ...spec,
    category: 'Dinero público', digits: 2, source: 'Ministerio de Hacienda · CONPREL', sourceUrl: liquidationMethod,
    note: 'Liquidación definitiva del presupuesto del ayuntamiento.' + (field === 'gasto_por_habitante_eur' ?
      ' Cálculo de InfoCs. Obligaciones reconocidas netas divididas por el padrón oficial a 1 de enero del ejercicio.' : ''),
    read: (code: string) => {
      const data = liquidationExport(code, '');
      return data ? data.observaciones.map(row => ({ period: row.ejercicio, cell: cell(row[field], row[state]) })) :
        liquidationYears.map(period => ({ period, cell: cell(null, 'Sin liquidación publicada') }));
    },
  })),
];

const specs = [...territorial, ...publicMoney, ...housing, ...employment];
export const atlasIndicators = specs.map(({ id, label, category }) => ({ id, label, category }));
export const defaultIndicator = 'poblacion';

export function atlasDataset(id: string, { includeEarlierDirce = false } = {}): AtlasDataset {
  const spec = specs.find(item => item.id === id);
  if (!spec) throw new Error('Indicador desconocido del atlas: ' + id);
  const { digits, source, sourceUrl, unit, note } = spec;
  const records = municipalities.map(({ code }) => [code, new Map(spec.read(code)
    .filter(({ period }) => includeEarlierDirce || id !== 'empresas' || period >= '2023')
    .map(({ period, cell }) => [period, cell]))] as const);
  const periods = Array.from(new Set(records.flatMap(([, series]) => [...series]
    .filter(([, [value, state]]) => value !== null || state.startsWith('Suprimido') || state === 'Mínimo publicado')
    .map(([period]) => period)))).sort();
  if (!periods.length) throw new Error('El atlas carece de periodos para ' + id);
  const rows = Object.fromEntries(records.map(([code, series]) => [code, periods.map(period => series.get(period) ?? noData)]));
  const values = Object.values(rows).flatMap(values => values.flatMap(([value]) => value === null || value === 0 ? [] : [value]))
    .sort((a, b) => a - b);
  const top = values.at(-1);
  // Fixed limits across the indicator's published periods keep colours comparable over time.
  const limits = [...new Set([.2, .4, .6, .8].map(quantile => values[Math.floor((values.length - 1) * quantile)]))]
    .filter(value => top !== undefined && value < top);
  return { id, periods, source, sourceUrl, note, unit, digits, limits, rows };
}
