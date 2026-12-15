# EXPLORE-01 · Explorador estadístico multicriterio

Candidato local sobre `main` (sin commit). Ruta: `/explorar/`, accesible desde Explorar → «Explorador estadístico».

## Arquitectura y reutilización

- **Motor y catálogo: DATA-01.** El navegador instancia `createStatistics` con el catálogo estático `/catalogo/indicadores.json` (el mismo que usa TRUST-01). Valores, disponibilidades, rupturas, periodos y variaciones (`observation`, `change`) los resuelve el motor; el explorador no tiene catálogo ni reglas de series propias.
- **Datos:** `/explorar/datos/<indicador>.json`, un fichero por indicador con los 135 municipios (46 ficheros, el mayor 86 KB), generado en la compilación con el propio motor (`lib/explore/bulk.ts`). Sustituye 135 descargas municipales por una. Solo se descargan los indicadores de la consulta, una vez cada uno (`lib/explore/async.ts`: caché con reintento tras un fallo y descarte de respuestas obsoletas).
- **Propio del explorador** (`lib/explore/model.ts`, ~300 líneas): condiciones, evaluación con tres resultados, URL, ordenación, exportación.
- **Mapa:** geometría y clases del Atlas (`atlas-municipal.json`, `atlas.css`, patrón rayado). **Comparador:** `comparisonUrl`. **TRUST-01:** `checkValue`/`checkChange` y `renderCheck`. **Presentación:** tokens y componentes de PRODUCT-01.
- Sin DuckDB, backend ni dependencias nuevas.

## Indicadores y operadores

Los 46 indicadores de DATA-01 (demografía, renta, actividad y empleo, vivienda, dinero público, incluidos desgloses). Medidas: valor, variación porcentual y variación absoluta (horizontes de 1, 5 y 10 años, con el periodo equivalente: mismo mes o trimestre). Operadores: `>`, `≥`, `<`, `≤`, `=`, `entre` (inclusivo). Condiciones unidas con AND; máximo 5; el periodo final es siempre explícito (el último publicado se propone y se muestra).

## Reglas de evaluación

- Tres resultados: **Cumple todas**, **No cumple alguna** (basta una condición incumplida de manera acreditada) e **Indeterminado**, con el motivo por condición y un resumen de motivos.
- Valores directos, ceros oficiales y cálculos de InfoCs se evalúan con exactitud. Una **cota oficial** (`<5`, `≥8`) se trata como un intervalo: decide solo cuando lo demuestra («<5» cumple «<10»; «≥8» no basta para «<10») y queda marcada como «Cota oficial»; nunca se convierte en valor ni sirve para una igualdad.
- Renta asignada, estimaciones y datos provisionales: indeterminados (fuera de la evaluación estricta). Ausencias, `sin_fila` (p. ej. Forcall en CONPREL) y periodos inexistentes: indeterminados, sin sustitución.
- Variaciones: reglas de `Statistics.change` (rupturas, periodos, valores directos). Sin periodo inicial publicado o con ruptura entre medias: indeterminado. Porcentaje redondeado a 2 decimales antes de comparar.
- Si las condiciones usan periodos distintos, la página lo declara («no es una fotografía de un único periodo»).
- Ordenación solo por columna elegida; no hay puntuaciones ni rankings. Los colores del mapa clasifican el resultado, no la calidad.

## Funcionalidades

Constructor accesible (selectores nativos, validación en línea), 5 ejemplos modificables, contadores y cobertura, mapa y tabla coherentes, filtro por resultado, ordenación por columna, selección de 2 a 4 municipios para el Comparador, «Comprobar» TRUST-01 por cifra, descargas CSV y JSON (estados, periodos, unidades, criterios, motivos y cotas), consulta completa en la URL (`?c=indicador~medida~periodo~horizonte~operador~valor&orden=c0:desc&ver=pass`), sin cuentas ni almacenamiento remoto.

Ejemplos reales (calculados con los datos de hoy, 15/12/2026): pequeños con crecimiento (población < 1.000 y +5 años > 0): 61 cumplen, 74 no, 0 indeterminados; renta ≥ 14.000 € y deuda por habitante ≤ 100 €: 56 / 66 / 13 (12 por renta asignada); gasto por habitante entre 1.500 y 2.500 € con ≥ 1.000 habitantes: 22 / 113 / 0.

## Pruebas

`scripts/explore.test.mjs` (19): operadores en sus límites, ceros, cotas, renta asignada, provisional, ausentes y periodos inexistentes, combinaciones (fail + unknown), consultas sin resultados, rupturas, URL (restauración, descarte, límite), ordenación, cache y descarte de respuestas obsoletas, Forcall sin CONPREL, deuda 2024→2025, paro con supresiones, equivalencia exacta entre los ficheros por indicador y el motor en las cinco consultas de ejemplo, coherencia de resumen y exportaciones (JSON y CSV), y salida compilada. Los casos sintéticos y los reales están rotulados.

Resultados (15/12/2026): `astro check` 0 errores; compilación y `verify-build` correctos; `node --test` 252/252; `unittest` 778 OK (1 omitida); `validate_canonical_data` correcto; `statistical-history --check` correcto (1.755 eventos). Navegador real: escritorio oscuro (constructor, ejemplo, URL, ordenación, comprobación TRUST-01, selección para el Comparador) y móvil claro (sin desbordamiento horizontal).

## Rendimiento y limitaciones

- Una consulta descarga 1–5 ficheros (≈ 5–90 KB cada uno) más el catálogo (136 KB); las repetidas se reutilizan. La evaluación de 135 municipios es inmediata.
- Solo AND; sin OR ni negaciones. Sin condiciones entre indicadores (p. ej. ratios).
- Los horizontes de variación exigen que exista el periodo equivalente: las series mensuales de 2026 (paro registrado) no admiten variación a 1 año (indeterminado con su motivo).
- El mapa no tiene zoom ni selección propia; la tabla es su alternativa accesible.
- Al cambiar de indicador o medida, el valor se conserva solo si su significado es el mismo (misma medida y unidad; un porcentaje siempre es «%»); si no, se reinicia con un aviso y la consulta espera un nuevo valor (no se escribe en la URL).
- Móvil (iPhone 12 Pro): contadores, mapa (42/84/9 = contadores), tabla con desplazamiento horizontal, ordenación, selección, Comparador y TRUST-01 verificados tras desplazarse (hit-test de cada elemento, sin desbordamiento). La herramienta de captura devuelve imágenes en blanco o desplazadas cuando la página está desplazada (también en el Atlas): es una limitación de la herramienta, no un fallo de la interfaz; se capturó con las secciones previas ocultas para que el contenido quedara en el origen.
