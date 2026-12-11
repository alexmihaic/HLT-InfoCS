# AUTO-01 · Actualización estadística

AUTO-01 contrasta el CSV municipal del SEPE con la edición versionada del portal. Descubre los archivos anuales en el catálogo oficial y valora los meses que contienen. Comprueba los SHA-256 de los cuerpos, reutiliza la validación y la proyección M17 y registra altas de periodos, ampliaciones históricas, revisiones y retiradas. Conserva las marcas históricas de periodo no disponible y mantiene la supresión oficial.

```powershell
$env:PYTHONPATH = 'src'
python scripts/prepare_statistics_candidate.py --output C:/workspace/INFOCS_AUTO_01_PILOTO
```

Cada ejecución crea un directorio con `ejecucion.json`, recibos y originales. Si hay cambios estadísticos validados, incorpora `observatorio.json` y, con `--base-archive`, la edición M17 completa con exportaciones e inventario de hashes. El CLI solo escribe en el directorio de ejecución. `--sepe-year 2025` incorpora un año histórico anunciado y `--expect-period 2026-11` permite exigir un mes ya anunciado. `--base-archive RUTA` recupera los originales del INE de la edición exacta si fallan sus descargas o si el origen ya sirve otros bytes. Ante un fallo, el portal conserva su edición versionada.

La ejecución remota verifica los CSV del SEPE y actualiza su serie en la proyección M17 versionada. Reutiliza el parser y los estados de disponibilidad de M17, comprueba los 135 códigos y la cobertura mensual y conserva las series y procedencias del INE ya verificadas. De este modo, la revisión de paro no depende de la disponibilidad del INE. La generación de la proyección candidata se identifica por su contenido y la generación de partida. Para reconstruir el archivo M17 completo se usa `--base-archive` con los originales exactos del INE. Si coinciden los SHA-256 del SEPE y se satisface el periodo exigido, el flujo detecta que no hay cambios a partir de los cuerpos verificados.

El workflow se ejecuta los lunes a las 06:37 (Europe/Madrid) y admite el disparo manual. Ambas vías comparten una cola de ejecución y permisos de solo lectura. La vía semanal comprueba todos los meses de los CSV anuales ya usados en la edición y del año en curso cuando lo anuncia el catálogo. Usa como mínimo el último periodo publicado por InfoCS. El disparo manual permite exigir un periodo oficial acreditado o incorporar un CSV anual adicional.

Si la comparación con la edición publicada no encuentra cambios estadísticos, registra `sin_cambios`. Cuando hay novedades, compila el portal con la proyección candidata para revisión. La integración y publicación de un candidato requieren aprobación manual. El workflow conserva el diagnóstico y, para cada adquisición válida, los CSV oficiales, sus recibos y la atribución. El candidato queda disponible como artefacto si pasan sus controles. Los artefactos conservan 30 días de retención. Las cifras se leen del CSV oficial y el catálogo sirve de índice de descubrimiento.

## Cobertura

| Fuente | Cadencia de la serie usada | Adquisición en AUTO-01 |
| --- | --- | --- |
| [SEPE · Paro municipal, datos abiertos](https://datos.gob.es/es/catalogo/ea0041513-paro-registrado-por-municipio) | Mensual en CSV anual acumulado. El SEPE indica que los CSV se publican en la segunda quincena. | Automatizada. Se comprueba cada año presente en la edición y el del calendario cuando lo anuncia el catálogo. Otros años se eligen explícitamente. |
| [INE · Padrón](https://www.ine.es/jaxiT3/Tabla.htm?t=29005), [renta ADRH](https://www.ine.es/jaxiT3/Tabla.htm?t=30962) y [universo ADRH](https://www.ine.es/jaxiT3/Tabla.htm?t=30970) | Anual | Edición congelada en el piloto de paro. La renovación de estas series queda pendiente. Actualizar conjuntamente ambas tablas ADRH. |
| [INE · DIRCE](https://www.ine.es/jaxiT3/Tabla.htm?t=4721) y [precio de compraventa](https://www.ine.es/jaxiT3/Tabla.htm?t=69330) | Anual | Automatizables mediante los CSV oficiales de tabla. Pendiente conectar sus adaptadores y controlar discontinuidades y cobertura. |
| [INE · Viviendas turísticas](https://www.ine.es/experimental/viv_turistica/experimental_viv_turistica.htm) y [censo de viviendas](https://www.ine.es/jaxi/Tabla.htm?tpx=59525) | Turismo dos veces al año, con referencia en mayo y noviembre. Parque residencial en el corte censal de 2021 usado por InfoCS. | Descarga CSV automatizable. Una edición distinta del parque censal requiere revisar su equivalencia antes de incorporarla. |
| [MIVAU · Transacciones inmobiliarias](https://cdn.transportes.gob.es/estadistica/BoletinOnline2/34010210.xls) y [SERPAVI](https://cdn.mivau.gob.es/portal-web-mivau/vivienda/serpavi/2026-03-18_Metodologia_SERPAVI.pdf) | Transacciones trimestrales. Alquiler anual. | Transacciones automatizables desde el XLS del boletín. SERPAVI requiere seleccionar y validar la edición XLSX hasta automatizar su descubrimiento. |
| [IVE · Afiliación por residencia](https://datos.gob.es/es/catalogo/a10002983-estadistica-de-trabajadores-afiliados-a-la-seguridad-social-personas-afiliadas-a-la-seguridad-social-por-lugar-de-residencia-segun-sector-de-actividad-y-sexo) | Trimestral | CSV oficial automatizable. La distribución usada cubre los últimos 20 trimestres y necesita combinarse con el histórico conservado. |
| [TGSS · Afiliación y autónomos](https://www.seg-social.es/wps/portal/wss/internet/EstadisticasPresupuestosEstudios/Estadisticas/est8/est10/est305/c43ad8ea-fe79-4329-ac8e-e5758f3c4d7a/f83fe4aa-2dee-49c5-8317-98d105813796/muncnae2023) y [SEPE · Contratos y desglose de paro](https://www.sepe.es/HomeSepe/que-es-el-sepe/estadisticas/datos-estadisticos/municipios) | Mensual | Selección manual de enlaces XLS/XLSX hasta automatizar su descubrimiento. Ya existen adaptadores. El total SEPE de esta distribución se conserva como serie propia. |
| [Hacienda · Deuda viva](https://www.hacienda.gob.es/es-ES/CDI/paginas/sistemasfinanciaciondeuda/informacioneells/deudaviva.aspx) y [CONPREL · Liquidaciones y distribución del gasto](https://serviciostelematicosext.hacienda.gob.es/sgfal/conprel) | Anual. CONPREL distingue avances y definitivos. | Selección manual de XLSX de ayuntamientos y del archivo Access definitivo de cada ejercicio. La deuda es automatizable tras validar el descubrimiento; CONPREL requiere además validar el acceso, la condición de definitivo y el proceso con Jackcess. |
| [IGN · Límites municipales](https://api-features.ign.es/collections/administrativeunit) | Ligada a cambios administrativos | Descarga estructurada ya utilizada. La geometría sigue un flujo propio, ajeno a la actualización de indicadores. |

La verificación del candidato comprueba que fichas y descargas municipales usan la proyección M17, que Atlas genera la capa de paro desde esa proyección y que el Comparador usa esa capa para sus periodos, estados y exportación.

## Archivo de originales

El artefacto de Actions sirve para transferir los CSV exactos. El archivo duradero reside en `archive/incoming/auto-01`, ignorado por Git y ajeno a la compilación del portal. Por cada ejecución se guardan el diagnóstico, la atribución, los recibos, los originales efectivamente usados y, si existe, la proyección candidata. Cada cuerpo se coteja con el SHA-256 y tamaño del recibo y con el informe del runner.

La tarea de Windows «InfoCS - Conservacion de originales AUTO-01» ejecuta `scripts/collect_statistics_artifacts.py` a diario a las 09:00 desde el clon principal. Recoge tanto las ejecuciones semanales como las manuales y reintenta las recogidas pendientes cuando vuelve a ejecutarse. Requiere que la cuenta de Windows que dispone de la credencial de GitHub CLI tenga la sesión iniciada. Mientras el equipo está apagado, GitHub sigue adquiriendo datos y no se generan avisos locales. La caducidad de los artefactos sigue corriendo durante ese intervalo.

Como respaldo independiente del disco de trabajo se propone `K:\HLT-Backups\InfoCS\auto-01`, con copias fechadas del árbol completo `archive/incoming/auto-01`. El destino queda pendiente de autorización y configuración.
