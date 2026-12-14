# PRODUCT-01 · Sistema visual de InfoCs

**Estado:** sistema visual aprobado en `main`. Sustituye a `INFOCS_DESIGN_SYSTEM_v1.md` en los puntos que se indican aquí.
**Alcance:** portada, navegación global, buscador, ficha municipal y observatorio, Atlas y Comparador. PRODUCT-01C extiende el sistema a los directorios, publicaciones, seguimiento, cobertura y páginas informativas con filas y secciones separadas por filetes.

## Concepto

Un observatorio ciudadano que se lee como una publicación de datos: la cifra es el titular, la fuente es la firma y la metodología es la nota al pie. La estructura la dan filetes, columnas y jerarquía tipográfica, no tarjetas.

Principios aplicados:

- **El dato manda.** Cada pantalla responde a una pregunta: cuánto, cuándo, de qué fuente y con qué estado.
- **Menos cajas.** Se sustituyen las tarjetas con borde y radio por secciones con filete superior y filas separadas por líneas.
- **Un solo color de acción.** El azul corporativo se reserva a enlaces, controles y datos. Los colores semánticos solo describen estados de disponibilidad, nunca subidas o bajadas.
- **Significado sin depender del color.** Cada estado tiene una marca dibujada; en el Comparador cada municipio tiene su trazo además de su color.
- **El territorio como identidad.** La portada usa los límites de los 135 municipios del Atlas y su escala de población del último periodo publicado como acceso directo a cada ficha.

## Arquitectura de información

Navegación principal: **Inicio · Mi municipio · Explorar · Actividad pública · Cambios · Datos y fuentes**.

- **Mi municipio** lleva a la ficha del municipio que se sigue en el navegador (`infocs-follow-v1`) y, si no hay ninguno, al directorio.
- **Explorar** agrupa Atlas municipal, Comparador y Directorio municipal. Se abre con clic o teclado, se cierra con Escape o al pulsar fuera.
- El **buscador** está en la cabecera de todas las páginas, salvo en `/buscar/`, donde la página ofrece el buscador principal.
- **Administraciones**, **Cómo trabaja InfoCs** y **Mi seguimiento** pasan a navegación secundaria (menú móvil y pie).
- Se mantienen todas las rutas públicas, los parámetros compartibles y Pagefind.

## Tokens

Los nombres de token se conservan; cambian los valores. Fuentes: `site/src/styles/tokens.css`, `themes.css` y `components.css`.

| Grupo | Decisión |
| --- | --- |
| Color | Oscuro «tinta» (`#07111d`, acento `#2f8cff`, el de los iconos de marca). Claro «papel» (`#f4f1ea`, texto `#10202f`, acento `#0f5fc4`). |
| Escala de mapas | Un solo tono (`--ramp-1` a `--ramp-5`): en oscuro más valor es más claro; en claro, más oscuro. |
| Tipografía | IBM Plex Sans (300, 400, 500, 600, 700) e IBM Plex Mono. Titulares en peso ligero con tracking negativo; etiquetas, periodos y estados en monoespaciada. |
| Radios | 2–6 px. Se eliminan las esquinas redondeadas de tarjeta. |
| Contenedor | 1280 px máximo; lectura 800 px; gutters de 16, 24 y 32 px. |
| Foco | Contorno de 2 px en el color de foco, con desplazamiento de 3 px. |

## Componentes

- **Etiqueta de disponibilidad** (`.tag[data-state]`): marca dibujada por estado (sólido, hueco, punteado, rayado, discontinuo) más texto.
- **Cifra** (`.figure`): número en peso ligero, unidad y periodo separados; el estado va en la misma línea que el periodo.
- **Sección con filete** (`.rule-section`, `.rule-head`): filete superior, antetítulo en monoespaciada y título.
- **Fila de indicador** (`.ind`): nombre, última cifra, periodo, estado, variación y minigráfico; al desplegarla, gráfico, procedencia, tabla y descargas.
- **Respuesta estadística**: columna principal con la cifra, las advertencias y las alternativas; columna lateral con la fuente visible y la interpretación desplegable. Las acciones permanecen junto a la respuesta.
- **Cabecera y pie**: cabecera fija con buscador; pie en cuatro columnas con las tres áreas de navegación.

## Visualización

- La escala de portada muestra los intervalos de población en un desplegable accesible con teclado.

- Las supresiones, mínimos y ausencias nunca se muestran como cifra: conservan su marca de origen y su estado. Una marca suprimida no lleva unidad junto a ella.
- Las variaciones se muestran en texto neutro, con signo y fórmula; no se usan rojo ni verde.
- Las rupturas metodológicas cortan la línea y aparecen como fila propia en las tablas.
- El Atlas mantiene los patrones de suprimido y mínimo; el Comparador identifica cada municipio por color, trazo y nombre.

## Accesibilidad comprobada

- Contraste de texto ≥ 4,5:1 (≥ 3:1 en texto grande) en claro y oscuro en las páginas intervenidas.
- Navegación por teclado: desplegable de «Explorar» (Enter, Tab, Escape), filas de indicador (enlace desde «Lo esencial» abre y enfoca la fila).
- Controles táctiles de 44 px o más; sin desbordes horizontales a 390 px.
- El SVG de portada se omite en lectores de pantalla (`aria-hidden`, `tabindex="-1"`). El selector permite localizar y abrir cualquier municipio y anuncia su dato de población mediante `role="status"`.

## Referencias consultadas

Se visitaron las ocho referencias con el navegador y se observó su estructura (navegación, tipografía, fondo y proporción de elementos con esquinas redondeadas o caja). No se copiaron composiciones ni código.

| Referencia | Rasgo observado | Relación con InfoCs |
| --- | --- | --- |
| Our World in Data | Navegación mínima, fondo blanco, pocas cajas | Confirma la jerarquía editorial y el predominio del contenido |
| Datawrapper | Titular grande, fondo casi blanco | Refuerza la cifra como titular |
| Census Reporter | Fondo cálido, sin esquinas redondeadas | Avala el tema «papel» y los filetes |
| Cómo va España | IBM Plex Sans, sin esquinas redondeadas, fecha de los datos visible | Cercano en familia tipográfica y en mostrar la fecha del dato |
| Datadicto y SpainOS | Tarjetas redondeadas y navegación por temas | Se evita el aspecto de panel de control; se conserva el descubrimiento por categorías |
| Financial Times y The Pudding | Composición plana, tipografía como identidad | Referencia de dirección editorial |

## Capturas de revisión conservadas localmente

`capturas/antes/` (siete) y `capturas/despues/` (quince): portada, buscador, ficha de Castelló de la Plana, ficha de Castell de Cabres, Atlas y Comparador, en escritorio (1440 px) y móvil (390 px), en ambos modos.

PRODUCT-01B.1 conserva esas capturas y añade 14 vistas en `capturas/refinado/`. La portada se muestra en los dos temas y tamaños. Las capturas del observatorio muestran el salto a «Dinero público».

PRODUCT-01C añade 22 vistas en `capturas/consolidado/`, con ejemplos de las páginas secundarias, la respuesta estadística compacta, la escala desplegada y el corte en la gráfica de deuda.

## Validación de PRODUCT-01C

Chrome a 1440 y 390 px en ambos temas. Se comprobaron los filtros de actividad y del directorio, el seguimiento local, las descargas de deuda y la apertura por teclado de la escala y de la interpretación estadística. Queda pendiente la validación con lectores de pantalla y dispositivos físicos.
