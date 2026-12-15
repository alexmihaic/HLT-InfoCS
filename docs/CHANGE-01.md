# CHANGE-01 · Historial estadístico de InfoCs

## Evidencia y línea base

**Comprobado el 14 de diciembre de 2026.** El registro de CHANGE-01 selecciona árboles de `main` y fechas de despliegue satisfactorio en GitHub Pages. El primer árbol contiene los seis conjuntos de datos de DATA-01. Se usa como línea base sin generar novedades por las observaciones que ya incluía. El historial Git de las seis proyecciones conserva sus altas iniciales y dos cambios de cifras publicados después de la línea base.

| Edición de InfoCs | Evidencia verificable | Efecto |
| --- | --- | --- |
| `3442995` · 11/12/2026 05:30 CET | [Despliegue](https://api.github.com/repos/alexmihaic/HLT-InfoCS/deployments/8462332009/statuses) | Línea base de M17, actividad y empleo, vivienda, deuda, liquidaciones y gasto funcional. |
| `763432c` · 11/12/2026 23:00 CET | [Despliegue](https://api.github.com/repos/alexmihaic/HLT-InfoCS/deployments/8484260455/statuses) · [Aprobación #46](https://github.com/alexmihaic/HLT-InfoCS/pull/46) | Noviembre de 2026 en el paro registrado (CSV), 117 valores publicables y 18 supresiones. |
| `8b720c2` · 11/12/2026 23:51 CET | [Despliegue](https://api.github.com/repos/alexmihaic/HLT-InfoCS/deployments/8485230396/statuses) · [Aprobación #49](https://github.com/alexmihaic/HLT-InfoCS/pull/49) | Noviembre de 2026 en 12 indicadores de actividad y empleo del SEPE (XLS), con sus marcas de disponibilidad. |

El repositorio contiene el histórico normalizado. La cadena local de M17 (`vigente.json`, `previous_generation`) aporta el mecanismo de ediciones y la proyección versionada conserva su generación y capturas. Los originales que faltan para reproducir íntegramente el corte inicial están identificados en [H2_M17.md](H2_M17.md). Las primeras publicaciones de cada familia quedan fuera del recuento de novedades al carecer de un corte previo comparable.

La adquisición del CSV consta en la captura M17 y la del XLS en el recibo `archive/incoming/auto-02/20261211T223711Z-uvrh8juz/sepe/descargas/manifiesto_descargas.json`. En el XLS se cotejó la huella del recibo, el cuerpo archivado y la proyección versionada. Para ambos originales la fecha de publicación oficial queda sin determinar. El éxito de GitHub Pages acredita cuándo estuvo disponible la edición de InfoCs. Los recibos de AUTO-01 y AUTO-02 acreditan la adquisición que describen.

## Contrato y presentación

La comparación usa la clave de DATA-01 `indicador / código INE / periodo`. Cada evento contiene el identificador estable `stats-v1 / edición posterior / tipo / clave`, las dos ediciones, la observación previa y la posterior con unidad, valor, estado, marcas y procedencia, y una variación opcional. La fecha de incorporación consta en la referencia de edición. La publicación oficial y la adquisición acreditada pertenecen a la observación y pueden ser nulas. Una fecha de consulta de la colección conserva ese alcance.

- Un periodo recién publicado se identifica en la serie, con eventos municipales para las observaciones que publica el original. Una cifra revisada conserva su periodo. Una reaparición de un periodo ya conocido queda fuera de las incorporaciones.
- Las supresiones y cotas conservan su marca y su disponibilidad. Una omisión de fila solo sustenta un cambio de cobertura si hay un estado acreditado con evidencia explícita. Las rupturas metodológicas requieren evidencia publicada y un cambio de método.
- Se calcula una variación únicamente entre revisiones del mismo periodo con cifras directas compatibles, misma unidad y método acreditado. El porcentaje usa `(posterior − anterior) / |anterior| × 100` cuando el valor anterior es distinto de cero. TRUST-01 presenta la fórmula, los valores y su origen. Se excluyen los indicadores derivados del inventario de novedades de fuente.
- La cronología presenta 13 grupos reales con 1.755 observaciones municipales. En el corte CSV de noviembre, Castelló de la Plana figura con 12.120 personas. `20 → 25` y su diferencia de `+5` (`+25 %`) pertenecen a las pruebas sintéticas. La comparación de las ediciones registradas no detectó revisiones ni rupturas metodológicas reales.

El filtro de municipio usa el vínculo acreditado de H1.4 para las novedades administrativas. En las estadísticas se filtran las observaciones por código INE. Las fichas municipales y los municipios guardados enlazan a esa selección. El detalle conserva la procedencia histórica en TRUST-01 y enlaza las herramientas de consulta del portal.

## Actualización posterior y RSS

La compilación consume el JSONL versionado. Su regeneración es local y determinista con los blobs de los commits registrados y los adaptadores de DATA-01. Desde `site`, ejecutar `node scripts/statistical-history.mjs` y `node scripts/statistical-history.mjs --check`. El comando comprueba la pertenencia y el orden de los commits en `origin/main`. Los cambios de esquema de los conjuntos de datos requieren mantener la lectura de las ediciones anteriores.

**Propuesta para autorización posterior.** Tras confirmar la publicación de una edición estadística aprobada, añadir a `scripts/statistical-editions.json` el commit, el ID y la hora del despliegue satisfactorio. Incorporar, cuando proceda, la adquisición por SHA-256 o una anotación de cobertura o método con referencia oficial, indicador, periodo y ámbito municipal acreditado. Para cobertura, la observación de entrada debe expresar el estado explícito. Para método, se conserva su ID desde el despliegue indicado en las observaciones afectadas. Regenerar y revisar el JSONL en el siguiente cambio editorial del portal. Este paso puede automatizarse tras Pages si se autoriza el registro de esa evidencia en el procedimiento de publicación.

**RSS evaluado.** Puede añadirse un canal estático provincial `/rss/estadisticas.xml` en la ruta RSS existente, con un ítem por grupo, GUID estable y fecha de incorporación a InfoCs. Los canales municipales podrían compartir esos grupos con un enlace al municipio dentro del detalle. El seguimiento personal sigue en el navegador. Los RSS administrativos conservan su semántica y el canal estadístico queda como propuesta.
