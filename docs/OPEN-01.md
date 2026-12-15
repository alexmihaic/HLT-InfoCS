# OPEN-01 · API estadística pública y versionada (v1)

Página de documentación: `/fuentes/desarrolladores/` (enlazada desde «Datos y fuentes»).

## Arquitectura y reutilización

- **Sin segundo motor ni datos propios.** `src/lib/open/contract.ts` proyecta, en la compilación, el motor y el catálogo de DATA-01 (`statistics.series`, `catalogIndicators`, `catalogFamilies`) y el historial de CHANGE-01/02 (`statisticalGroups`). Cada recurso es un fichero estático (`src/pages/api/v1/[...resource].ts`). Valores, estados, cotas, marcas, procedencia, fórmulas, rupturas y cobertura son los de DATA-01.
- **Recursos existentes conservados sin cambios:** `/catalogo/indicadores.json` (catálogo), `/explorar/datos/` (formato compacto interno del explorador), `/atlas/datos/`, descargas municipales `/municipios/{ine}/observatorio/…` y las páginas del historial. La API v1 es la interfaz documentada y estable; el explorador no depende de ella.
- **Qué se expone directamente y qué se proyecta:** el catálogo y el historial ya eran JSON públicos o derivables sin transformar y se reenvían con envoltorio versionado; las observaciones por indicador y por municipio requieren una proyección (estado como texto, capturas de procedencia deduplicadas) porque las distribuciones actuales están repartidas por familia, usan formatos distintos y no incluyen la procedencia por fila. No se duplica ningún cálculo: las pruebas comprueban la equivalencia exacta con el motor.

## Contrato v1 (`/api/v1/`)

| Ruta | Contenido |
| --- | --- |
| `index.json` | Directorio: versión del contrato, edición estadística, contadores, recursos, plantillas, reutilización y límites. |
| `municipalities.json` | 135 municipios (`ine`, `name`, `variants`) y su recurso. |
| `indicators.json`, `indicators/{id}.json` | Definición de DATA-01 (unidad, periodos, cobertura, estados, rupturas, comparabilidad, fórmula, distribuciones, edición) + `access`, `reuse`, `links`. |
| `indicators/{id}/observations.json` / `.csv` | Los 135 municipios de un indicador. Solo para indicadores con acceso `open` (32). Este estado indica disponibilidad en v1, no una licencia. |
| `municipalities/{ine}.json` | Series redistribuibles del municipio, capturas de procedencia, indicadores retenidos y enlaces a descargas existentes que no mezclan series retenidas. |
| `sources.json` | Familias, ediciones, procedencia de observaciones redistribuibles (URL, SHA-256, documentación), condiciones de reutilización e indicadores retenidos. |
| `changes/index.json`, `changes/groups/{grupo}.json` | 13 grupos y 1.755 eventos con procedencia, ediciones y fecha de incorporación a InfoCS. |

**Justificación de rutas:** por recurso (no por consulta) para que cada petición sea un fichero y evitar descargas completas; los identificadores son los de DATA-01 y los códigos INE de cinco cifras; el prefijo `/api/v1/` aísla la versión. Solo se usan `.json` y `.csv` (tipos MIME verificados en el alojamiento); se evitó `.jsonl`.

**Versión del contrato ≠ edición estadística.** `contract.version` (1.0.0) cambia solo por el contrato; `edition` lista, por familia, la edición y la fecha de consulta acreditada, y la última incorporación del historial. La fecha de compilación no se publica como dato.

### Filas de observación

`row_columns`: `period`, `value`, `availability`, `bound_op`, `bound_n`, `raw`, `capture`, `line`.

| Campo | Condición |
| --- | --- |
| `contract`, `indicator`, `name`, `unit`, `periods`, `captures`, `towns` / `series` | Obligatorios (`unit` puede ser vacía) |
| `period`, `availability`, `capture` | Obligatorios por fila |
| `value`, `bound_op`, `bound_n`, `raw`, `line` | Anulables |
| `captures[].url`, `sha256`, `documentation`, `consulted_at`, `consulted_scope`, `preserved_at`, `published_at` | Anulables (null = no consta); `edition` obligatorio |

En los indicadores `withheld`, `sourceUrl` y los enlaces de observaciones son nulos y `distributions` es un array vacío. Una distribución anterior que mezcle fuentes retenidas tampoco se enlaza desde indicadores autorizados ni desde el municipio.

CSV: coma, sin BOM, columnas `ine, indicador, periodo, valor, unidad, disponibilidad, cota_operador, cota_valor, marca_origen, captura, linea`; `captura` indexa `captures` del JSON del mismo indicador. Para acreditar origen y condiciones al reutilizar un CSV, consulta también el JSON de observaciones y la ficha del indicador.

## Semántica conservada

Ceros oficiales (`cero_oficial`, valor 0), ausencias (`value` null, nunca 0), cotas (`bound_*` + `raw`), rentas asignadas (`asignado`), estimaciones, datos provisionales, cifras calculadas (`calculado` + `formula` del indicador), rupturas (`discontinuities`), cobertura y ediciones. Las filas con `sin_fila` conservan que el municipio no figura en la fuente.

## Condiciones de reutilización

Revisión de fuentes oficiales: 15/12/2026. Un enlace o una descarga pública, por sí solos, no acreditan redistribución; `open` tampoco concede una licencia abierta.

| Conjunto | Decisión y evidencia |
| --- | --- |
| INE | El [apartado de reutilización](https://www.ine.es/dyngs/AYU/index.htm?cid=125) establece CC BY 4.0 para las estadísticas originarias del INE salvo excepción, incluida copia, distribución y obras derivadas. Atribución para datos tratados: «Elaboración propia con datos extraídos del sitio web del INE: www.ine.es». |
| SEPE · Paro por municipio | La [ficha de las distribuciones](https://datos.gob.es/es/catalogo/ea0041513-paro-registrado-por-municipio) identifica CC BY 4.0. |
| SEPE · Estadísticas por municipios | El [aviso](https://www.sepe.es/HomeSepe/mas-informacion-contacto/aviso-legal) autoriza expresamente reproducción y distribución de publicaciones informativas incluidas en la web, salvo indicación contraria. Se aplica a los [boletines estadísticos municipales](https://www.sepe.es/HomeSepe/que-es-el-sepe/estadisticas/datos-estadisticos/municipios) de paro y contratos usados aquí y en el historial; no se les atribuye la licencia del otro conjunto. |
| IVE · Afiliación por residencia | La [ficha del conjunto](https://datos.gob.es/es/catalogo/a10002983-estadistica-de-trabajadores-afiliados-a-la-seguridad-social-personas-afiliadas-a-la-seguridad-social-por-lugar-de-residencia-segun-sector-de-actividad-y-sexo) indica CC BY, sin versión en la ficha. |
| Hacienda · Deuda viva | La [ficha de deuda](https://datos.gob.es/es/catalogo/e05250001-deuda-viva-de-las-entidades-locales) enlaza como condiciones de uso el [aviso de Hacienda](https://www.hacienda.gob.es/es-ES/Paginas/AvisoLegal.aspx) tanto para los informes PDF como para el libro XLSX municipal. El aviso autoriza difusión, extracción, adaptación y distribución con condiciones. |
| TGSS · Afiliación y autónomos (2) | **Retenidos.** Las [condiciones generales](https://www.seg-social.es/wps/portal/wss/internet/InformacionUtil/596) autorizan reutilizar los documentos sometidos a ellas, pero no se acreditó que los ficheros municipales usados lo estén. La evaluación de las cotas es independiente. |
| Hacienda · CONPREL (9) | **Retenidos.** En la [consulta CONPREL](https://serviciostelematicosext.hacienda.gob.es/SGFAL/CONPREL) se pueden descargar las liquidaciones definitivas, pero no se acreditó que esas descargas estén cubiertas por las condiciones generales de Hacienda. Incluye el gasto funcional y los derivados. |
| MIVAU · SERPAVI y transacciones (3) | **Retenidos:** `alquiler-mensual`, `alquiler-m2` y `compraventas`. No se acreditaron condiciones para la nueva redistribución. |
| Código y transformaciones de InfoCS | **Sin licencia definida** (`docs/PROJECT_STATE.md`). La publicación de ficheros no concede una nueva licencia. |

Las fuentes redistribuibles mantienen atribución, periodo y procedencia; no se usa la fecha de consulta como última actualización del original. Respeta las condiciones de cada fuente (entre otras, citar el origen, conservar las condiciones aplicables y mencionar la última actualización si figura en el original).

Los 14 indicadores retenidos conservan sus definiciones y cobertura, pero no se publican sus observaciones JSON o CSV ni sus series municipales, capturas originales ni enlaces directos o mixtos a distribuciones. La prueba recorre los 135 municipios y los 13 grupos del historial: sus 1.755 eventos proceden del SEPE y no incorporan cifras retenidas. Las distribuciones previas del portal no se cambian ni se avalan con esta revisión. No se incluyen BOP, documentos administrativos originales ni datos personales.

## Preparación para MCP-01 (solo lectura)

| Operación | Recurso |
| --- | --- |
| Listar municipios | `municipalities.json` |
| Buscar indicadores | `indicators.json` (`name`, `description`, `synonyms`) |
| Consultar una observación | `municipalities/{ine}.json` → `series[id]` |
| Serie histórica | ídem o `indicators/{id}/observations.json` |
| Comparar municipios | `indicators/{id}/observations.json` (una descarga) |
| Procedencia | `captures` + `sources.json` |
| Novedades | `changes/index.json`, `changes/groups/{grupo}.json` |

No se ha implementado ningún servidor MCP.

## Tamaño y rendimiento

263 ficheros, 20,9 MB en total en el candidato de publicación. El mayor ocupa 309 KB. No hay backend, bases de datos ni dependencias nuevas.

## Pruebas

`site/scripts/open.test.mjs` (17): 135 municipios y 46 indicadores; equivalencia de los 32 indicadores redistribuibles con DATA-01; pivotado y CSV; estados, cotas, fórmulas, procedencia, rupturas; Forcall sin CONPREL en las rutas anteriores; 1.755 eventos y 13 grupos; exclusión directa e indirecta de las fuentes retenidas; tamaños, enlaces y cinco ejemplos ejecutables contra la compilación.

### Pendiente independiente · Cotas de TGSS

En DATA-01, algunas cotas de afiliación con separador de miles (p. ej. `>=1.003`) quedan con `value` nulo, marca original íntegra y sin cota numérica interpretada. Revisar y probar en un cambio separado la notación oficial del fichero y su interpretación antes de incorporar cotas numéricas. OPEN-01 no corrige DATA-01 ni toca las estadísticas publicadas. Esta deuda no acredita ni condiciona los permisos de reutilización.

## Limitaciones

- Alojamiento estático: sin consultas, filtros, paginación ni autenticación en servidor.
- Sin compromiso de disponibilidad, frecuencia de actualización ni cabeceras HTTP, incluido CORS.
- Un fichero por municipio duplica, en otra organización, los datos de los ficheros por indicador (generados con la misma función).
- Los mínimos con separador de miles carecen de cota numérica (ver arriba).
- Catorce indicadores sin redistribución mientras no se acrediten las condiciones de sus conjuntos.
