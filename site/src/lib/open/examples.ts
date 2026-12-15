/**
 * OPEN-01 · Ejemplos de consumo. Se publican tal cual en la página de desarrolladores y las pruebas los ejecutan contra la
 * compilación (JavaScript con un `fetch` de ficheros y Python con URLs `file://`), de modo que lo documentado se reproduce.
 */
export interface Example { id: string; title: string; language: 'javascript' | 'python'; description: string; code: string }

export const examples: readonly Example[] = [
  { id: 'js-pequenos', language: 'javascript', title: 'Municipios con menos de 1.000 habitantes',
    description: 'Una sola descarga del indicador. Solo se usan valores directos de la fuente: los demás estados no se convierten en cifras.',
    code: `const BASE = 'https://infocs.hazlotuyo.pro/api/v1';
const get = async path => (await fetch(BASE + path)).json();

const data = await get('/indicators/poblacion/observations.json');
const [iPeriod, iValue, iState] = [0, 1, 2]; // data.row_columns
const small = [];
for (const [ine, rows] of Object.entries(data.towns)) {
  const last = rows.at(-1); // el último periodo publicado de ese municipio
  if (last && last[iState] === 'directo' && last[iValue] < 1000) small.push(ine);
}
console.log(data.periods.at(-1), small.length);`,
  },
  { id: 'js-estados', language: 'javascript', title: 'Respetar supresiones y cotas',
    description: 'El paro registrado suprime los valores pequeños («<5»). La cota se conserva como cota: no es un cero ni una cifra exacta.',
    code: `const BASE = 'https://infocs.hazlotuyo.pro/api/v1';
const data = await (await fetch(BASE + '/indicators/paro-registrado/observations.json')).json();
const period = data.periods.at(-1);
let exact = 0, bounded = 0, other = 0;
for (const rows of Object.values(data.towns)) {
  const row = rows.find(r => r[0] === period);
  if (!row) other++;
  else if (row[1] !== null) exact++;
  else if (row[3] !== null) bounded++; // bound_op: «<» con bound_n
  else other++;
}
console.log(period, { exact, bounded, other });`,
  },
  { id: 'js-municipio', language: 'javascript', title: 'Municipio: último valor de cada indicador y su fuente',
    description: 'Un fichero por municipio con todas sus series y la tabla de capturas originales (URL y huella SHA-256).',
    code: `const BASE = 'https://infocs.hazlotuyo.pro/api/v1';
const town = await (await fetch(BASE + '/municipalities/12040.json')).json();
const rows = town.series['poblacion'];
const last = rows.at(-1);
const capture = town.captures[last[6]]; // índice de captura de la fila
console.log(town.municipality.name, last[0], last[1], last[2], capture.sha256.slice(0, 12));`,
  },
  { id: 'py-csv', language: 'python', title: 'Leer un indicador en CSV (biblioteca estándar)',
    description: 'El CSV usa coma, sin BOM, con una fila por municipio y periodo. Las celdas vacías son nulos, nunca ceros.',
    code: `import csv, io, urllib.request

BASE = "https://infocs.hazlotuyo.pro/api/v1"
with urllib.request.urlopen(BASE + "/indicators/poblacion/observations.csv") as response:
    rows = list(csv.DictReader(io.TextIOWrapper(response, encoding="utf-8")))

castello = [r for r in rows if r["ine"] == "12040"]
last = castello[-1]
print(len(rows), last["periodo"], last["valor"], last["disponibilidad"])`,
  },
  { id: 'py-comparar', language: 'python', title: 'Comparar municipios en el mismo periodo',
    description: 'La comparación se resuelve en el cliente con la descarga del indicador. Un periodo solo se compara si ambos tienen valor directo.',
    code: `import json, urllib.request

BASE = "https://infocs.hazlotuyo.pro/api/v1"
with urllib.request.urlopen(BASE + "/indicators/renta-media/observations.json") as response:
    data = json.load(response)

period = data["periods"][-1]
for ine in ("12084", "12135"):  # Onda y Vila-real
    row = next((r for r in data["towns"][ine] if r[0] == period), None)
    print(ine, period, row[1] if row else None, row[2] if row else "sin fila")`,
  },
];
