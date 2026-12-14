# Arquitectura de información frontend v1

Nota (PRODUCT-01, diciembre de 2026): la navegación global y la portada se han reorganizado; véase `design/PRODUCT-01_SISTEMA_VISUAL.md`. Las rutas públicas y los parámetros se mantienen.

Estado: superficies públicas implementadas en 09D sobre la slice Astro de
09A/09B y el sistema visual aprobado de 09C. El
frontend lee Records y Events canónicos en build; no reinterpreta reglas de
negocio ni modifica datos.

**Alcance de implementación:** las rutas Astro descritas aquí son la primera
vertical funcional implementada. No sustituyen el sistema de producto/UI de
InfoCs aprobado previamente, que contempla superficies y rutas adicionales
que se integrarán en fases posteriores de la Fase 09.

## H1.1 · Navegación ciudadana (M03 y M07)

La portada da acceso por intención a /registros/, /organismos/, /cambios/ y /buscar/?q=, con procedencia en /fuentes/. El menú reutiliza esos destinos en móvil y escritorio. La sección principal conserva hasta diez publicaciones y su orden de fecha visible (publicación, recepción BDNS, primera detección). Los estados de ejecución proceden de Health y Manifest; la comprobación individual procede de dates.last_checked_at. La generación del portal es una tercera fecha independiente. El inicio de cobertura continuada no está acreditado.

El contexto provincial y el directorio por literal BDNS nivel 2 no atribuyen un municipio beneficiario. En BOE se mantienen los roles derivados existentes con evidencia por registro. Sin nuevas rutas ni filtros territoriales globales. Las fichas actuales conservan su identidad y enlace oficial. Los estados de reutilización y los criterios de beta se rigen por los contratos vigentes. Los apartados siguientes documentan el corte histórico 09D.

## H1.2 · Exploración municipal y búsqueda (M02 y M06)

- `/municipios/` es el directorio de los 135 municipios del catálogo INE versionado en `config/entities/castellon.json`. Cada municipio tiene una ruta estática y canónica `/municipios/<código-INE>/`. El directorio y las fichas se pueden recorrer sin JavaScript.
- El apartado municipal de actividad proyecta exclusivamente el rol de ayuntamiento convocante acreditado por el título oficial de BOE. Identifica la publicación, fuente, literal y código INE, y enlaza al original. Las menciones geográficas, el lugar de ejecución, la afectación territorial y las agrupaciones BDNS por nivel 2 quedan fuera de esta proyección. Las fichas sin vínculos ofrecen acceso a la actividad provincial y a cobertura.
- `/buscar/?q=<consulta>&municipio=<código-INE>` combina un catálogo ligero de municipios y agrupaciones BDNS con el índice Pagefind de publicaciones. Mantiene las denominaciones acreditadas y normaliza la consulta a efectos de búsqueda. Los resultados por nombre exacto preceden a los parciales en cada grupo. Los códigos oficiales exactos reciben prioridad mediante el índice.
- Elegir el contexto municipal requiere un código conocido y una acción explícita. Un código inválido o repetido bloquea la consulta hasta seleccionar un contexto válido o pedir una búsqueda provincial. La faceta municipal de Pagefind usa la misma proyección que las fichas municipales. No carga publicaciones si el municipio carece de vínculos.
- Los siete parámetros de `/registros/` conservan su comportamiento. Los contratos de datos, las limitaciones de reutilización de BOP y OPEN-001 siguen vigentes.

## H1.3 · Ficha ciudadana (M01)

La ficha conserva su URL, el título literal y los enlaces oficiales. El título y el tipo literal de BDNS preceden al resumen. El acceso a la fuente y la última comprobación aparecen junto al inicio de la ficha. Las preguntas de organismo, destinatarios y fechas utilizan las proyecciones vigentes. En BOE se distingue la sección del boletín del ayuntamiento convocante cuando ese vínculo está acreditado. Los tipos de destinatarios se muestran según BDNS cuando constan.

La publicación, el acto, la recepción en BDNS, la detección de InfoCs, la comprobación individual y las fechas de solicitud se presentan con sus propios rótulos. Las fechas y el texto literal de solicitud se conservan. Se distingue la API oficial de BDNS por su destino, con independencia del formato de la respuesta. Los enlaces a sede, bases, el historial y la procedencia mantienen la validación y las reglas de presentación existentes. El corpus explícito de Pagefind y sus facetas conservan la misma proyección.

## Rutas y navegación en 09D

- `/`: últimas publicaciones disponibles, ordenadas por `publishedAt` y, si
  falta, por `detectedAt`.
- `/registro/[slug]/`: ficha estática; el slug hexadecimal reversible codifica el
  ID UTF-8 del Record sin exponerlo como segmento literal de URL.
- `/fuentes/` y `/fuentes/[source]/`: índice y fichas estáticas de fuentes
  editoriales conocidas; muestran Records y Events disponibles, y BOP sólo
  como publicación pendiente sin Records.
- `/cambios/`: Events canónicos ordenados de más reciente a más antiguo y
  enlazados a su Record.
- `/metodologia/`: explicación pública breve de alcance, fechas, cambios,
  privacidad, reutilización y limitaciones.
- `404.html`: recuperación hacia Inicio y Fuentes.

La arquitectura UI aprobada contempla también `/buscar/`, `/estado-fuentes/`
y `/datos/`; aún no están implementadas ni se muestran como enlaces activos.
La búsqueda pertenece a Phase 10. No se mantiene alias `/record/`.

No se crean rutas por categoría.

## Portada

La portada explica el propósito de InfoCs, resume las fuentes y enumera
Records cronológicamente. Cada elemento muestra categoría y fuente con
etiquetas legibles, título, autoridad sólo si existe, geografía canónica si
aporta contexto, fecha principal, disponibilidad de historial y enlace oficial.
No muestra IDs técnicos ni hashes. Los recuentos son discretos y se calculan
desde los datos cargados.

La fecha principal es `publishedAt` con etiqueta «Publicado» cuando existe;
si no, usa `detectedAt` con etiqueta «Detectado por InfoCs». La presentación
no altera la fecha canónica. La lista no tiene paginación v1; habrá que valorar
una solución estática antes de beta si el crecimiento vuelve larga la portada.

## Ficha de publicación

Orden: navegación de retorno, fuente y categoría, título, autoridad cuando
exista, datos de fecha y ámbito disponibles, información de convocatoria BDNS
si está estructurada, enlace oficial, nota breve sobre el procesamiento e
historial.

Para `grants.call` se puede mostrar `grant.call_id` como Código BDNS y un
`grant_amount` sólo si el normalizador lo proporcionó; no se deduce presupuesto
ni se exponen beneficiarios. BOE muestra únicamente campos canónicos y no
extrae autoridad o categoría del título.

Los Events describen observaciones de InfoCs: `create` se presenta como
«InfoCs incorporó esta publicación» y `update` como «InfoCs detectó cambios».
Las rutas de campos conocidas se traducen a etiquetas; las no reconocidas se
resumen como información de la ficha. Un Record sin Event muestra una nota
breve y no recibe un historial inventado.

## Fuentes, método y estados editoriales

BOE y BDNS se presentan como activas porque tienen publicaciones disponibles.
BOP Castellón aparece en Fuentes como «Publicación pendiente»: la integración
técnica está preparada, pero sus Records no se publican mientras las
condiciones de reutilización estén pendientes de aclaración. Este estado no es
un diagnóstico de salud técnica. La atribución BDNS aparece en su ficha de
fuente y en sus Records, no de forma indiscriminada en todo el portal.

La metodología breve indica que InfoCs organiza metadatos oficiales, conserva
enlaces de origen, aplica controles de privacidad, no completa campos sin
respaldo y muestra historial cuando existe un Event. El portal no promete
exhaustividad absoluta, tiempo real, superioridad frente a la fuente ni
asesoramiento jurídico.

## Cambios y método público

La portada y `/cambios/` consumen Events públicos del build. `create` significa
que InfoCs incorporó una publicación y `update` que InfoCs detectó cambios.
`observedAt` se etiqueta como observación de InfoCs, no como fecha
administrativa. No se muestran comparaciones before/after ausentes del modelo
Event v1 ni estados missing/reappeared.

La metodología pública explica territorio, dato oficial/procesado, fechas,
privacidad, reutilización y límites sin exponer reason codes internos ni
prometer exhaustividad o tiempo real.

## Opcionalidad y exclusiones

Autoridad, nivel administrativo, publicación, fecha del acto, importes,
documentos, relaciones y municipio sólo se muestran si existen en el contrato
frontend. No se crean valores de reemplazo ni se repite matching territorial
en TypeScript. El frontend no lee Records BOP, no interpreta Health técnico,
no expone documentos ni texto completo y no incluye búsqueda, feeds o exports
en esta fase.

El portal es HTML estático y la navegación funciona sin JavaScript cliente.
El único JavaScript de esta slice cambia y recuerda la preferencia visual
dark/light; no participa en la carga o semántica de los datos.
