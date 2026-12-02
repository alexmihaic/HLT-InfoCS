import { entityQuery, municipalityPath, readMunicipalContext } from '../lib/presentation/municipalityIdentity';

const directory = document.querySelector('[data-municipal-directory]');
const input = directory?.querySelector<HTMLInputElement>('input[type="search"]');
const filter = directory?.querySelector<HTMLElement>('.municipal-directory-filter');
const count = directory?.querySelector('[data-directory-count]');
const invalid = directory?.querySelector<HTMLElement>('[data-directory-invalid]');

if (directory && input && filter && count && invalid) {
  const entries = [...directory.querySelectorAll<HTMLElement>('[data-ine]')].map(row => ({
    row, code: row.dataset.ine!, keys: (JSON.parse(row.dataset.terms!) as string[]).map(entityQuery),
  }));
  const context = readMunicipalContext(new URLSearchParams(window.location.search), entries);
  if (context.kind === 'municipality') {
    window.location.replace(municipalityPath(context.value.code));
  } else {
    filter.hidden = false;
    invalid.hidden = context.kind !== 'invalid';
    const refresh = () => {
      const query = entityQuery(input.value);
      let matches = 0;
      for (const entry of entries) {
        entry.row.hidden = !entry.keys.some(key => key.includes(query));
        if (!entry.row.hidden) matches++;
      }
      count.textContent = matches === 0 ? 'Ningún municipio coincide con la búsqueda.'
        : matches + (matches === 1 ? ' municipio' : ' municipios');
    };
    input.addEventListener('input', refresh);
    window.addEventListener('pageshow', refresh);
    refresh();
  }
}
