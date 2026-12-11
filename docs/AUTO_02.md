# AUTO-02 · Actividad y empleo municipal

El piloto conserva los contratos de `actividad-empleo-municipal.json` y `observatorio.json`. Usa los lectores de actividad y empleo, el catálogo municipal y los recibos y hashes de M17. El workflow AUTO-01 sigue dedicado al paro en CSV. Su archivo solo admite ese inventario, por lo que AUTO-02 conserva cada ejecución en `archive/incoming/auto-02`, fuera de Git. El motor se ejecuta localmente. La compatibilidad de adquisición con los runners Linux queda pendiente.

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
