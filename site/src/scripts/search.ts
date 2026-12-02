import { searchExcerpt } from '../lib/presentation/searchContent';
import { INE_MUNICIPALITY, municipalityPath, readMunicipalContext } from '../lib/presentation/municipalityIdentity';
import { publicationCode, searchEntities, type SearchCatalog, type SearchEntity } from '../lib/presentation/searchIdentity';

interface PagefindData {
  readonly url?: unknown;
  readonly meta?: Readonly<Record<string, unknown>>;
}

interface PagefindResult {
  data(): Promise<PagefindData>;
}

interface PagefindApi {
  options(options: { ranking: { metaWeights: { search_context: number } } }): Promise<void>;
  search(query: string | null, options?: { filters: Record<string, string> }): Promise<{ results: readonly PagefindResult[] }>;
}

const PAGE_SIZE = 20;
const ENTITY_LIMIT = 10;
const root = document.querySelector<HTMLElement>('[data-search-root]');

if (root) {
  const form = root.querySelector<HTMLFormElement>('form[role="search"]');
  const input = root.querySelector<HTMLInputElement>('#search-query');
  const status = root.querySelector<HTMLElement>('#search-status');
  const empty = root.querySelector<HTMLElement>('#search-empty');
  const results = root.querySelector<HTMLOListElement>('#search-results');

  if (form && input && status && empty && results) {
    const searchInput = input;
    const searchStatus = status;
    const emptyState = empty;
    const resultList = results;
    let pagefindPromise: Promise<PagefindApi> | undefined;
    let requestNumber = 0;
    const catalogText = root.querySelector('#search-catalog')?.textContent;
    const catalog: SearchCatalog = catalogText ? JSON.parse(catalogText) : { entities: [], municipalActivity: {} };
    const places = catalog.entities.flatMap(entity => entity.kind === 'municipio' && entity.code ? [{ ...entity, code: entity.code }] : []);
    const municipalityInput = root.querySelector<HTMLInputElement>('#search-municipality-code');
    const municipalitySelect = root.querySelector<HTMLSelectElement>('#search-municipality-select');
    const context = root.querySelector<HTMLElement>('#search-context');
    const contextNote = root.querySelector('#search-context-note');
    const contextPlace = root.querySelector<HTMLAnchorElement>('#search-context-place');
    const contextClear = root.querySelector<HTMLAnchorElement>('#search-context-clear');
    const publicationTitle = root.querySelector<HTMLElement>('#search-publications-title');
    const more = root.querySelector<HTMLButtonElement>('#search-more');
    const scopeControls = root.querySelector<HTMLElement>('#search-scope');
    if (scopeControls) scopeControls.hidden = false;

    function getPagefind(): Promise<PagefindApi> {
      pagefindPromise ??= (import(/* @vite-ignore */ new URL('/pagefind/pagefind.js', window.location.origin).href) as Promise<PagefindApi>)
        .then(async (pagefind) => {
          // Context is display-only metadata: its words already exist in the body.
          // Omitted weights retain Pagefind defaults, including the title boost.
          await pagefind.options({ ranking: { metaWeights: { search_context: 0 } } });
          return pagefind;
        });
      return pagefindPromise;
    }

    function metadataString(meta: Readonly<Record<string, unknown>> | undefined, key: string): string | null {
      const value = meta?.[key];
      return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
    }

    function metadataLiteral(meta: Readonly<Record<string, unknown>> | undefined, key: string): string | null {
      const value = meta?.[key];
      return typeof value === 'string' && value.trim().length > 0 ? value : null;
    }

    function publicRecordPath(value: string | null): string | null {
      if (!value) return null;
      try {
        const url = new URL(value, window.location.origin);
        if (url.origin !== window.location.origin || !url.pathname.startsWith('/registro/')) return null;
        return `${url.pathname}${url.search}${url.hash}`;
      } catch {
        return null;
      }
    }

    function appendText(parent: HTMLElement, tagName: keyof HTMLElementTagNameMap, className: string, text: string): HTMLElement {
      const element = document.createElement(tagName);
      if (className) element.className = className;
      element.textContent = text;
      parent.append(element);
      return element;
    }

    function makeResult(data: PagefindData, query: string): HTMLLIElement | null {
      const meta = data.meta;
      if (metadataString(meta, 'kind') !== 'record') return null;

      const path = publicRecordPath(metadataString(meta, 'public_url') ?? (typeof data.url === 'string' ? data.url : null));
      const title = metadataString(meta, 'title');
      if (!path || !title) return null;

      const item = document.createElement('li');
      item.className = 'record-card search-result';

      const badges = document.createElement('p');
      badges.className = 'record-meta';
      const source = metadataString(meta, 'source');
      const category = metadataString(meta, 'category');
      if (source) appendText(badges, 'span', 'source-badge', source);
      if (category) appendText(badges, 'span', 'category-badge', category);
      if (badges.childElementCount > 0) item.append(badges);

      const heading = document.createElement('h3');
      const link = document.createElement('a');
      link.href = path;
      link.textContent = title;
      heading.append(link);
      item.append(heading);

      const authority = metadataString(meta, 'authority');
      const authorityLabel = metadataString(meta, 'authority_label');
      if (authority) appendText(item, 'p', 'search-result-authority', `${authorityLabel ?? 'Organismo'}: ${authority}`);

      const bdnsCallType = metadataLiteral(meta, 'bdns_call_type');
      const bdnsBudgetDisplay = metadataLiteral(meta, 'bdns_budget_display');
      const bdnsBudgetCurrency = metadataLiteral(meta, 'bdns_budget_currency');
      const bdnsBudgetCurrencyNotice = metadataLiteral(meta, 'bdns_budget_currency_notice');
      if (bdnsCallType || bdnsBudgetDisplay) {
        const summary = document.createElement('dl');
        summary.className = 'record-card-bdns-summary search-result-bdns-summary';
        if (bdnsCallType) {
          const fact = document.createElement('div');
          appendText(fact, 'dt', '', 'Tipo de convocatoria');
          appendText(fact, 'dd', '', bdnsCallType);
          summary.append(fact);
        }
        if (bdnsBudgetDisplay) {
          const fact = document.createElement('div');
          appendText(fact, 'dt', '', 'Presupuesto de la convocatoria');
          const value = document.createElement('dd');
          value.append(document.createTextNode(bdnsBudgetDisplay));
          if (bdnsBudgetCurrency) value.append(document.createTextNode(` · ${bdnsBudgetCurrency}`));
          if (bdnsBudgetCurrencyNotice) {
            value.append(document.createTextNode(' · '));
            appendText(value, 'span', 'muted', bdnsBudgetCurrencyNotice);
          }
          fact.append(value);
          summary.append(fact);
        }
        item.append(summary);
      }

      const dateLabel = metadataString(meta, 'primary_date_label');
      const dateValue = metadataString(meta, 'primary_date_value');
      if (dateLabel && dateValue) {
        const dateLine = document.createElement('p');
        dateLine.className = 'search-result-date';
        const label = document.createElement('span');
        label.className = 'date-label';
        label.textContent = `${dateLabel}: `;
        dateLine.append(label);
        const time = document.createElement('time');
        const dateIso = metadataString(meta, 'primary_date_iso');
        if (dateIso) time.dateTime = dateIso;
        time.textContent = dateValue;
        dateLine.append(time);
        item.append(dateLine);
      }

      const excerpt = searchExcerpt(meta?.search_context, query);
      if (excerpt) {
        appendText(item, 'p', 'search-result-excerpt', excerpt);
      }
      return item;
    }

    function renderEntities(group: 'municipalities' | 'organizations', entities: readonly SearchEntity[]): void {
      const section = root?.querySelector<HTMLElement>('#search-' + group);
      const list = section?.querySelector('ul');
      if (!section || !list) return;
      list.replaceChildren();
      for (const entity of entities.slice(0, ENTITY_LIMIT)) {
        const href = entity.kind === 'municipio'
          ? entity.code && INE_MUNICIPALITY.test(entity.code) ? municipalityPath(entity.code) : null
          : /^\/organismos\/[a-z0-9-]+\/$/u.test(entity.href) ? entity.href : null;
        if (!href) continue;
        const row = appendText(list, 'li', '', '');
        const link = document.createElement('a');
        link.href = href;
        link.textContent = entity.name;
        row.append(link);
        const detail = entity.kind === 'municipio' ? 'INE ' + entity.code : 'Agrupación BDNS · nivel 2';
        appendText(row, 'span', 'count-note', detail);
      }
      section.hidden = list.childElementCount === 0;
    }

    async function searchFromUrl(): Promise<void> {
      const currentRequest = ++requestNumber;
      const params = new URLSearchParams(window.location.search);
      const query = params.get('q')?.trim() ?? '';
      const selection = readMunicipalContext(params, places);
      const municipality = selection.kind === 'municipality' ? selection.value : null;
      const invalid = selection.kind === 'invalid';
      searchInput.value = query;
      resultList.replaceChildren();
      if (publicationTitle) publicationTitle.hidden = true;
      if (more) { more.hidden = true; more.onclick = null; }
      if (municipalitySelect) municipalitySelect.value = municipality?.code ?? '';
      if (municipalityInput) {
        municipalityInput.value = municipality?.code ?? (invalid ? params.getAll('municipio').join(',') || 'inválido' : '');
        municipalityInput.disabled = selection.kind === 'none';
      }
      if (context) context.hidden = selection.kind === 'none';
      if (contextNote) contextNote.textContent = municipality ? 'Contexto municipal: ' + municipality.name
        : invalid ? 'El código municipal de la URL no es válido. Elige un municipio o amplía la búsqueda.' : '';
      if (contextPlace) {
        contextPlace.hidden = !municipality;
        if (municipality) contextPlace.href = municipalityPath(municipality.code);
      }
      if (contextClear) contextClear.href = '/buscar/' + (query ? '?' + new URLSearchParams({ q: query }) : '');
      const exactCode = publicationCode(query);
      const entities = selection.kind === 'none' && !exactCode ? searchEntities(catalog.entities, query) : [];
      renderEntities('municipalities', entities.filter(entity => entity.kind === 'municipio'));
      renderEntities('organizations', entities.filter(entity => entity.kind === 'organismo'));

      if (invalid) {
        searchStatus.textContent = 'Contexto municipal no válido.';
        emptyState.textContent = 'Selecciona un municipio del catálogo o elige buscar en toda la provincia.';
        emptyState.hidden = false;
        return;
      }
      if (municipality && !catalog.municipalActivity[municipality.code]) {
        searchStatus.textContent = 'Sin publicaciones con vínculo municipal acreditado.';
        emptyState.textContent = 'Consulta la cobertura del municipio o amplía la búsqueda a toda la provincia.';
        emptyState.hidden = false;
        return;
      }
      if (!query) {
        searchStatus.textContent = 'Introduce un término de búsqueda.';
        emptyState.hidden = false;
        emptyState.textContent = 'Busca por nombre, título o código oficial.';
        return;
      }

      searchStatus.textContent = 'Buscando en las publicaciones…';
      emptyState.hidden = true;

      try {
        const pagefind = await getPagefind();
        const filters = municipality ? { municipality: municipality.code } : undefined;
        const exact = exactCode ? await pagefind.search(null, { filters: { ...filters, official_code: exactCode } }) : null;
        const search = exact?.results.length ? exact : await pagefind.search(query, filters ? { filters } : undefined);
        if (currentRequest !== requestNumber) return;
        const size = search.results.length;
        let offset = 0;
        async function appendBatch(): Promise<void> {
          const batch = search.results.slice(offset, offset + PAGE_SIZE);
          const documents = await Promise.all(batch.map(result => result.data()));
          if (currentRequest !== requestNumber) return;
          offset += batch.length;
          const items = documents.map(item => makeResult(item, query)).filter((item): item is HTMLLIElement => item !== null);
          resultList.append(...items);
          if (publicationTitle) publicationTitle.hidden = resultList.childElementCount === 0;
          if (more) more.hidden = offset >= size;
          if (resultList.childElementCount === 0) {
            searchStatus.textContent = entities.length ? 'Se encontraron coincidencias en el directorio.'
              : 'No se encontraron resultados para «' + query + '».';
            emptyState.textContent = municipality ? 'Ninguna publicación vinculada coincide con la consulta. Puedes quitar el contexto para ampliar.'
              : entities.length ? 'No se encontraron publicaciones para esta consulta.' : 'Prueba con otros términos presentes en las publicaciones.';
            emptyState.hidden = false;
          } else {
            const n = resultList.childElementCount;
            searchStatus.textContent = size > PAGE_SIZE ? 'Mostrando ' + n + ' de ' + size + ' publicaciones para «' + query + '».'
              : n + (n === 1 ? ' publicación' : ' publicaciones') + ' para «' + query + '».';
            emptyState.hidden = true;
          }
        }
        await appendBatch();
        if (more && currentRequest === requestNumber) {
          more.onclick = async () => {
            more.disabled = true;
            const firstNewIndex = resultList.childElementCount;
            try {
              await appendBatch();
              if (currentRequest === requestNumber) {
                resultList.children.item(firstNewIndex)?.querySelector<HTMLAnchorElement>('h3 a')?.focus();
              }
            } catch {
              if (currentRequest === requestNumber) searchStatus.textContent = 'No se pudieron cargar más publicaciones. Puedes volver a intentarlo.';
            } finally {
              more.disabled = false;
            }
          };
        }
      } catch {
        if (currentRequest !== requestNumber) return;
        searchStatus.textContent = 'No se pudo cargar el índice de búsqueda.';
        emptyState.textContent = 'Vuelve a intentarlo más tarde.';
        emptyState.hidden = false;
      }
    }

    window.addEventListener('popstate', () => void searchFromUrl());
    window.addEventListener('pageshow', (event) => {
      if (event.persisted) void searchFromUrl();
    });
    void searchFromUrl();
  }
}
