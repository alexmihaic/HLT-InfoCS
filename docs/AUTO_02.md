# AUTO-02 · Actividad y empleo municipal

El piloto conserva los contratos de `actividad-empleo-municipal.json` y `observatorio.json`. Usa los lectores de actividad y empleo, el catálogo municipal y los recibos y hashes de M17. El workflow AUTO-01 sigue dedicado al paro en CSV. Su archivo solo admite ese inventario, por lo que AUTO-02 conserva cada ejecución en `archive/incoming/auto-02`, fuera de Git. El mismo motor se ejecuta localmente y en Ubuntu mediante AUTO-02.2.

Con el entorno Python del proyecto y curl del sistema, instala los lectores opcionales desde PyPI y ejecuta el piloto desde la raíz.

```powershell
python -m pip install -r scripts/requirements-auto02.txt
$env:PYTHONPATH = 'src'
python scripts/prepare_multisource_candidate.py
```

Se puede repetir `--source dirce|tgss|ive|sepe|poblacion|adrh` para limitar la consulta. Sin `--previous` se fuerza la comprobación. Con `--previous RUTA/ejecucion.json` se respetan los plazos propuestos desde la última consulta válida de ese informe. Son 30 días para DIRCE, 14 para IVE y 7 para TGSS y SEPE. Las fuentes fallidas pueden reintentarse de inmediato.

* [DIRCE](https://www.ine.es/jaxiT3/Tabla.htm?t=4721) revisa toda la tabla, con límite de 200 MB. Se mantiene la ruptura 2022–2023 en la presentación.
* [IVE](https://datos.gob.es/es/catalogo/a10002983-estadistica-de-trabajadores-afiliados-a-la-seguridad-social-personas-afiliadas-a-la-seguridad-social-por-lugar-de-residencia-segun-sector-de-actividad-y-sexo) revisa los 20 trimestres y mantiene la procedencia de los que salgan de la ventana.
* [TGSS](https://www.seg-social.es/wps/portal/wss/internet/EstadisticasPresupuestosEstudios/Estadisticas/est8/est10/est305/c43ad8ea-fe79-4329-ac8e-e5758f3c4d7a/6609c55f-65e4-4e64-b1ab-8917fce27a84/141281) y [SEPE](https://www.sepe.es/HomeSepe/que-es-el-sepe/estadisticas/datos-estadisticos/municipios) usan HTML solo para localizar distribuciones XLSX y XLS desde el último mes publicado, inclusive. TGSS incluye además meses marcados «Revisado» del mismo año. Quedan fuera las revisiones silenciosas anteriores. El total de paro del XLS sigue separado del CSV de AUTO-01.

Cada carpeta contiene los originales e índices consultados con recibos por fuente. Revisar `ejecucion.json` antes de usar el candidato. Los fallos devuelven código 1 y conservan la parte publicada de esa fuente. El JSON candidato solo se genera si hay cambios estadísticos válidos. La fecha global indica el día del candidato. Las consultas efectivas constan en los recibos. Las alertas son locales.

## AUTO-02.1 · Padrón y Atlas de distribución de renta de los hogares

`--source poblacion --source adrh` limita la consulta a las tablas anuales del INE. Se propone un intervalo de 30 días. Cada consulta descubre los años en los CSV completos y compara todas las observaciones. El [Padrón](https://www.ine.es/jaxiT3/Tabla.htm?t=29005) mantiene dos años de corte. La [renta por persona y hogar](https://www.ine.es/jaxiT3/Tabla.htm?t=30962) y el [universo ADRH](https://www.ine.es/jaxiT3/Tabla.htm?t=30970) requieren los mismos años y 135 municipios en cada tabla. Se conserva la metodología M17, incluida la naturaleza pendiente de las cifras posteriores a 2024. Deuda y gasto usan el padrón de 1 de enero del ejercicio de cada importe.

Cuando hay cambios, `candidato_m17` identifica la proyección local `observatorio.json`. Comprobar las revisiones de población de ejercicios con deuda y liquidaciones antes de integrar. Con `--ine-archive RUTA_EJECUCION` se validan de nuevo los cuerpos y recibos conservados fuera de Git, sin red. Se mantienen las fechas originales de consulta.

El 11 de diciembre de 2026 se recuperaron los tres CSV del INE con SHA-256 idéntico al de la primera proyección de R&D 02 (`20da542`). El diagnóstico compara cada adquisición independiente con esas huellas fijas. Los recibos corresponden a la nueva consulta. Los tres cuerpos ya están en el archivo M17. El estado de la paridad completa figura en [H2_M17.md](H2_M17.md#recuperación-de-los-originales-históricos-del-ine).
## AUTO-02.2 · Ejecución manual y archivo

Desde Actions, elegir «AUTO-02 · Estadísticas multifuente» en main y seleccionar una fuente o todas. Un único job ejecuta los lectores de forma secuencial con permisos de lectura. El proceso termina con error si falla alguna fuente. Consultar el estado individual en `ejecucion.json` del artefacto `auto-02-inventario`, que se sube también en ese caso. Una interrupción del runner puede impedir la subida.

```powershell
$env:PYTHONPATH = 'src'
python scripts/collect_statistics_artifacts.py --auto-02 --run-id ID
```

Conservar dentro de los 14 días. El recolector coteja digest y tamaño de GitHub, rutas, ejecución, intento, commit, recibos, originales y candidatos. En el clon principal queda `archive/incoming/auto-02/ID[-intento]` junto a su carpeta con sufijo `-zips`. Repetir reutiliza el ZIP y comprueba la copia sin sustituirla. La recogida correcta de un paquete parcial no certifica que todas las fuentes funcionen. Comparar el campo `base` de cada candidato con el SHA-256 del JSON correspondiente en main actualizado justo antes de cualquier integración futura. Si difieren, regenerar sobre la nueva edición, en particular después del CSV de AUTO-01. No hay publicación automática.

La selección explícita de fuentes fuerza la consulta. En local, repetir `--previous` con los informes verificados permite respetar sus intervalos.

DIRCE ocupa unos 104 MB de los 200 MB admitidos por cuerpo. Se lee en flujo y se solicita compresión HTTP. Se comprime una vez por intento para el archivo remoto, sin matriz ni copia entre jobs. El recolector limita el conjunto descomprimido a 400 MB y 500 entradas. Para reintentos elegir solo la fuente afectada. En disco local presupuestar el ZIP y los cuerpos, más una extracción temporal al verificar.

Linux necesita curl, OpenSSL y las raíces del sistema de Ubuntu. El INE puede omitir el intermedio [AC Componentes Informáticos](https://www.sede.fnmt.gob.es/descargas/certificados-raiz-de-la-fnmt/). Se incluye su [certificado público](https://www.cert.fnmt.es/certs/ACCOMP.crt) convertido a PEM, verificado contra la huella de la FNMT y las raíces del sistema. Solo se añade al paquete temporal del INE, sin cambiar el almacén del equipo. Revisar ante rotación o antes del 24 de junio de 2028. Windows usa Schannel. La paridad histórica completa de M17 sigue pendiente.

## AUTO-02.2B · Coordinador diario

El horario es 05:23 UTC cada día (06:23 en invierno y 07:23 en verano en Madrid). El coordinador ejecuta las fuentes vencidas en el orden habitual y comparte cola con los lanzamientos manuales. Un día sin fuentes vencidas genera un diagnóstico de aplazamiento y un resumen pequeño. Los lanzamientos manuales por fuente en main fuerzan la consulta y actualizan solo las fuentes seleccionadas del estado acumulado.

El artefacto `auto-02-estado` conserva 45 días la fecha UTC de la última consulta válida por fuente, su SHA-256 de partida, el commit, la ejecución, el intento y la racha de fallos. Se sube después del inventario de evidencias, también si alguna fuente falla. La restauración comprueba el SHA-256 y tamaño del ZIP anunciados por GitHub y su pertenencia al workflow en main. Si la API confirma que no hay un estado utilizable por ausencia o caducidad, cada fuente requiere una consulta válida. Un error de acceso o de integridad deja la ejecución en fallo antes de adquirir datos. Para recuperar un fallo operativo, usar un lanzamiento manual nuevo. Los reintentos de un mismo run de GitHub no escriben el resumen acumulado.

Una consulta válida fija el siguiente vencimiento a 7 días para TGSS y SEPE, 14 para IVE y 30 para DIRCE, Población y ADRH. Tras un fallo transitorio de red o HTTP caben dos reintentos de la fuente afectada, separados por al menos 12 horas y ejecutados en las siguientes pasadas diarias elegibles. Tras agotar la tanda o ante un fallo de TLS o validación, se espera el intervalo ordinario desde el fallo. Se conserva la última consulta válida y su procedencia. Los reintentos de transporte de curl siguen acotados dentro de cada consulta. Un lanzamiento manual permite comprobar una fuente antes de plazo.

El workflow tiene permisos de lectura de contenido y de Actions. La opción manual predeterminada «vencidas» aplica los mismos plazos que el horario diario. «verificar» exige que las seis consultas estén vigentes y termina con error si falta alguna, sin contactar con las fuentes. Solo durante la inicialización, con el estado vacío y en modo «verificar», el campo «inventarios» acepta hasta seis IDs separados por comas. Se comprueba cada inventario de main con el recolector habitual, se ordenan los informes por fecha y se conservan las fechas originales. Para una consulta forzada elegir la fuente concreta o «todas».

La tarea de Windows de las 09:00 utiliza el lanzador scripts/collect_statistics_daily.ps1 desde el clon principal. Invoca el script operativo existente de AUTO-01 y recoge AUTO-02 aunque el primero falle. AUTO-02 deja historial y avisos en archive/incoming/auto-02-ops/registros. Para volver a la recogida individual restaurar la ruta anterior del argumento -File, archive/incoming/auto-01-ops/recoger.ps1, en el mismo clon.

Los candidatos siguen siendo artefactos. El recolector avisa si el SHA-256 de partida difiere del checkout. Cualquier integración futura debe verificar ese SHA-256 sobre el main recién obtenido y aplicar el cambio condicionado a que la referencia siga en el commit comprobado. Si AUTO-01 cambia el observatorio entretanto, regenerar el candidato sobre la edición vigente.
