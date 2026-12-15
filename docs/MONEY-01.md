# MONEY-01 · Explorador del dinero público municipal

Candidato local sobre `main` (sin commit). No hay fuentes nuevas ni cambios en datos, historial estadístico ni workflows.

## Qué incorpora

- **Resumen económico** (`MoneySummary.astro`, `lib/money/data.ts`): ingresos liquidados, gastos liquidados, gasto por habitante, deuda viva y deuda viva por habitante. Cada cifra conserva su ejercicio, fase y perímetro (ayuntamiento). No se restan ingresos y gastos ni se presenta superávit, resultado presupuestario o ahorro.
- **¿En qué gasta dinero tu ayuntamiento?** (`FunctionalSpending.astro`): barra de «cada 100 €», lectura alternable (por cada 100 €, importe, porcentaje, euros por habitante), selector de ejercicio y detalle plegable Área → Política → Grupo de programas con código oficial, importe, parte del total y parte de la categoría superior (solo si es válida).
- **Evolución** de la categoría elegida (selector y botón «Ver evolución» en cada fila).
- **Comparación** (`lib/money/comparison.ts`, `/comparador/gasto-funcional.json`): bloque «Gasto por áreas» del Comparador, con la misma selección de 2 a 4 municipios; importe, euros por habitante o porcentaje, mismo ejercicio; diferencia máxima en puntos porcentuales. Solo áreas (mismo código y denominación oficial).
- **Comprobar el gasto** (`lib/money/check.ts`): reutiliza el modelo y el renderizado de TRUST-01 con ejercicio, municipio, código, nivel, denominación, importe, denominador, fórmula, padrón, fichero CONPREL, SHA-256, clasificación y distribuciones de InfoCS.

## Reglas de integridad

- Se calcula con los céntimos originales y el gasto total liquidado; los porcentajes **no se renormalizan**. Las diferencias entre niveles y total se muestran; los niveles no se suman entre sí.
- La barra proporcional solo se dibuja con total positivo, áreas no negativas y suma de áreas ≤ total (el resto aparece rayado). En otro caso se muestra el motivo y la tabla.
- Categoría ausente = «Sin importe publicado» (no es cero); un cero publicado se muestra «cero oficial». Un positivo menor que el redondeo se muestra «<0,01 €» / «<0,1 %» y su segmento conserva un ancho mínimo.
- Sin padrón compatible no hay euros por habitante. La deuda conserva la interrupción de precisión 2024→2025 (miles redondeados / Excel).
- No se inventan fechas de consulta por fichero ni filas originales: «Comprobar el gasto» las declara como no conservadas y cita la fecha de la colección.

## Pruebas

`scripts/money.test.mjs` (12): modelo con fixtures (negativos, totales nulos o cero, suma de áreas superior al total, huérfanas, umbrales, ceros), comparación, comprobación, datos reales de Castelló, Aín, Castell de Cabres, Forcall, Onda y Vila-real, ruptura de deuda y salida compilada.

Resultados (15/12/2026): `astro check` 0 errores; compilación y `verify-build` correctos; `node --test` 232/232; `unittest` 778 OK (1 omitida); `validate_canonical_data` correcto; `statistical-history --check` correcto (1.755 eventos). Navegador real: escritorio oscuro y móvil claro (iPhone 12 Pro), sin desbordamiento horizontal; modos, ejercicio, árbol, evolución, comprobación y comparación probados.

## Limitaciones

- La comparación se limita a áreas; políticas y grupos no se comparan automáticamente.
- Datos CONPREL 2022–2024 con cobertura parcial (128, 133 y 129 municipios): los municipios sin desglose se muestran como «Sin desglose». Forcall no tiene liquidación CONPREL.
- El gasto por habitante usa el padrón a 1 de enero del mismo ejercicio; si falta, no se calcula.
- La barra mantiene siempre el ancho real; una parte inferior al 0,5 % no se dibuja y se indica aparte (aro en la fila y nota). La barra proporcional usa colores por área definidos en el componente (no en los tokens globales).
- Los dos modos «por cada 100 €» y «porcentaje» expresan el mismo cociente con distinta unidad.
- El selector de lectura y ejercicio no se guarda en la URL.
