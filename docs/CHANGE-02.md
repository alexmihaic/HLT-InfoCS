# CHANGE-02 · Continuidad del historial estadístico

Candidato local sobre `main` (sin commit). Reutiliza la arquitectura de [CHANGE-01](CHANGE-01.md): `statistical-editions.json` → `statistical-history.mjs` → `statistical-history.jsonl`. No hay reconstrucción histórica nueva ni un segundo sistema de eventos.

## Registro de una edición publicada

Desde `site`, tras un despliegue satisfactorio de GitHub Pages aprobado:

```
node scripts/register-statistical-edition.mjs <id-despliegue> [--dry-run] [--acquisition <sha256>=<fecha-iso>] [--evidence archivo.json]
```

Sin `--evidence` consulta la API de GitHub en lectura (`gh api`). El archivo de evidencia permite trabajar sin red (`{deployment, statuses}`). El comando decide:

| Resultado | Condición | Efecto |
| --- | --- | --- |
| `registrar` | Despliegue en `github-pages` con estado `success`, commit en `origin/main`, posterior al último registrado, y blobs de alguna proyección estadística distintos de la última edición registrada | Añade `{id, commit, incorporatedAt, families}`, regenera el JSONL y resume los eventos por familia y tipo |
| `ya-registrada` | Mismo ID y commit ya registrados | Sin cambios (idempotente) |
| `tecnica` | Sin cambios en las proyecciones: modificación técnica, documental o administrativa, incluidas las adquisiciones automáticas de BOE/BDNS | No se registra |
| `rechazada` (código 1) | Despliegue sin `success`, fallido o en curso, otro entorno, commit fuera de `origin/main`, orden cronológico roto o pareja ID/commit contradictoria | Sin cambios |

`incorporatedAt` es la hora del primer estado `success`. Los candidatos pendientes y las adquisiciones automáticas no llegan a `main` como ediciones: solo cuenta lo desplegado. Si la regeneración falla, se restauran el registro y el JSONL. No hace commit ni push.

Las entradas nuevas incluyen `families`; la regeneración comprueba que coincide con los datos del commit (las tres ediciones de CHANGE-01 no lo llevan y siguen siendo válidas). Las anotaciones de cobertura o método se siguen añadiendo a mano al registro con su evidencia oficial, y el generador las valida.

## Regeneración y seguridad frente a la fecha de publicación

`node scripts/statistical-history.mjs` regenera y `--check` verifica. El resultado depende solo del registro y de los blobs de los commits registrados. Se conservan las 1.755 observaciones y los 13 grupos: `--check` pasa sin cambios sobre el JSONL.

Una edición no puede conocer su propia fecha de despliegue. Por ello el registro es siempre un paso **posterior**: edición aprobada → despliegue → registro y regeneración en un cambio editorial siguiente. Ese cambio solo toca el registro y el JSONL, así que su despliegue es `tecnica` y no genera otra edición ni un bucle.

## RSS estadístico

- Provincial: `/rss/estadisticas.xml`.
- Municipal (135 canales): `/rss/estadisticas/municipios/<INE>.xml`. Se separan de `/rss/municipios/<INE>.xml` (administrativos, intactos).
- Un elemento por grupo (edición, indicador, periodo y tipo; máximo 50). Título con tipo, indicador y periodo; GUID `infocs:stats:<grupo>[:<INE>]`; `pubDate` = incorporación a InfoCS; enlace al detalle (con `#municipio-<INE>` en los municipales); descripción con cobertura («N municipios de 135») y, en los municipales, la cifra del municipio.

Implementación: `src/lib/statisticalChanges/rss.ts`, enlazada en `src/pages/rss/[...feed].xml.ts`.

## Integración ciudadana

Enlaces añadidos (sistema visual PRODUCT-01 existente, sin JS nuevo salvo un enlace en la lista guardada): página de cambios (provincial), ficha municipal (canal municipal + `<link rel=alternate>`), detalle de cada grupo (canal por municipio) y seguimiento (provincial y, en cada municipio guardado, su canal estadístico). Las preferencias siguen solo en el navegador.

## Pruebas

`scripts/statistical-registry.test.mjs`: registro repetido, edición técnica, despliegue fallido/en curso/no publicado/otro entorno, orden cronológico, serialización, regeneración determinista e idempotente con una edición sintética con cambios reales (conserva eventos previos, sin IDs duplicados, variación 20→21 = +1, +5 %), RSS (agrupación, orden, enlaces, sin duplicados, 136 canales), y comprobaciones sobre `dist` (XML bien formado, 135 canales municipales, RSS administrativos sin `infocs:stats:`).

Resultados del 15/12/2026: `astro check` 0 errores; compilación completa y `verify-build` correctos; `node --test` 220/220; `unittest` 778 OK (1 omitida); `validate_canonical_data` correcto; 136 XML estadísticos bien formados; navegador real: ficha, seguimiento con municipio guardado, cambios filtrados y detalle correctos. Dato real: los dos despliegues recientes (`e203a3c` BOE y `b09c9a6` CHANGE-01) se clasifican como `tecnica`, por lo que no hay edición que registrar ahora.

Nota de entorno: la compilación requiere Python con `jsonschema` y `tzdata` fijados; se usó un venv fuera del repositorio con `PYTHONPATH=src`.

## Limitaciones

- Sin eventos nuevos desde CHANGE-01: no se ha inventado ninguna edición.
- «Cambio real» = blob de proyección distinto; si no hay diferencias de observación, el registro avisa (en `--dry-run` conviene revisarlo antes de confirmar).
- Solo se registran adquisiciones por `--acquisition`; las anotaciones siguen siendo manuales.
- La fecha de publicación oficial sigue sin constar en los originales actuales.
- Los canales municipales se generan para los 135 municipios aunque estén vacíos (como los administrativos).

## Propuesta mínima de automatización (no activada)

Workflow `workflow_run` sobre `deploy-pages.yml` con `conclusion == success`, que ejecuta el registrador y abre un **PR** (no push directo a `main`) con registro + JSONL, para mantener la aprobación expresa.

- **Permisos**: `contents: write` y `pull-requests: write` solo en ese workflow; lectura de `deployments`. Hoy no se amplía nada.
- **Concurrencia**: `concurrency: group: statistical-register, cancel-in-progress: false`, y reintento tras `git fetch` para convivir con las ejecuciones de BOE y BDNS, que solo cambian datos administrativos.
- **Despliegues fallidos**: el workflow solo corre con `success` y el registrador rechaza cualquier otro estado.
- **Bucles**: el PR de registro cambia solo registro y JSONL; su despliegue es `tecnica` (sin cambio de blobs), el registrador sale sin escribir y no hay segundo PR. Además, ignorar commits cuyo autor sea el bot de registro.
- **Aprobación**: las cifras nuevas siguen requiriendo aprobación expresa antes del despliegue; el PR solo documenta lo ya publicado.
