const filterNames = ['ambito', 'municipio', 'categoria', 'indicador', 'tipo'] as const;

export function attachChangeFilters(root: HTMLElement) {
  const form = root.querySelector<HTMLFormElement>('[data-change-filters]')!;
  const selects = filterNames.map(name => form.elements.namedItem(name) as HTMLSelectElement);
  const onlySaved = form.elements.namedItem('guardados') as HTMLInputElement;
  const savedControl = root.querySelector<HTMLElement>('[data-change-saved]')!;
  const result = root.querySelector<HTMLElement>('[data-change-results]')!;
  const rows = [...root.querySelectorAll<HTMLElement>('[data-change-scope]')].map(element => ({
    element, codes: element.dataset.changeCodes?.split(' ').filter(Boolean) ?? [],
    detail: element.querySelector<HTMLAnchorElement>('[data-change-detail]'),
    count: element.querySelector<HTMLElement>('[data-change-town-count]'),
  }));
  const sections = [...root.querySelectorAll<HTMLElement>('[data-change-section]')];
  let saved: ReadonlySet<string> | null = null;
  let visitPredicate: (element: HTMLElement) => boolean = () => true;

  function readUrl() {
    const params = new URLSearchParams(location.search);
    for (const select of selects) {
      select.value = params.get(select.name) ?? '';
      if (select.selectedIndex === -1) select.value = '';
    }
    onlySaved.checked = params.get('guardados') === '1';
  }

  function render() {
    const [scope, municipality, category, indicator, kind] = selects.map(select => select.value);
    const savedSelection = onlySaved.checked ? saved : null;
    const counts = { estadisticas: 0, administracion: 0 };
    for (const { element, codes, detail, count } of rows) {
      const { changeScope, changeCategory, changeIndicator, changeKind } = element.dataset;
      const matching = codes.filter(code => (!municipality || code === municipality) && (!savedSelection || savedSelection.has(code)));
      const visible = (!scope || scope === changeScope) && (!category || category === changeCategory) &&
        (!kind || kind === changeKind) && (!indicator || indicator === changeIndicator) &&
        (!(municipality || savedSelection) || matching.length > 0) && visitPredicate(element);
      element.hidden = !visible;
      if (!visible) continue;
      const key = changeScope as keyof typeof counts;
      counts[key]++;
      if (detail && count) {
        detail.search = savedSelection && !municipality ? '?guardados=1' : '';
        detail.hash = matching.length === 1 ? 'municipio-' + matching[0] : '';
        count.textContent = matching.length + (matching.length === 1 ? ' municipio con cambios' : ' municipios con cambios')
          + (matching.length !== codes.length ? ' en tu selección' : '');
      }
    }
    for (const section of sections) {
      const key = section.dataset.changeSection as keyof typeof counts;
      section.hidden = !!scope && scope !== key;
      const empty = section.querySelector<HTMLElement>('[data-change-empty]');
      if (empty) empty.hidden = counts[key] > 0;
    }
    result.textContent = [
      scope !== 'administracion' && `${counts.estadisticas} ${counts.estadisticas === 1 ? 'novedad estadística' : 'novedades estadísticas'}`,
      scope !== 'estadisticas' && `${counts.administracion} ${counts.administracion === 1 ? 'novedad administrativa' : 'novedades administrativas'}`,
      savedSelection?.size === 0 && 'Todavía no tienes municipios guardados en este navegador',
      onlySaved.checked && !saved && 'El seguimiento local no está disponible en este navegador',
    ].filter(Boolean).join(' · ');
  }

  function apply() {
    const url = new URL(location.href);
    for (const select of selects) {
      if (select.value) url.searchParams.set(select.name, select.value);
      else url.searchParams.delete(select.name);
    }
    if (onlySaved.checked) url.searchParams.set('guardados', '1');
    else url.searchParams.delete('guardados');
    if (url.hash === '#administracion' || url.hash === '#estadisticas') url.hash = '';
    history.replaceState(null, '', url);
    render();
  }

  form.hidden = false;
  form.addEventListener('change', apply);
  form.addEventListener('submit', event => { event.preventDefault(); apply(); });
  form.addEventListener('reset', event => {
    event.preventDefault();
    for (const select of selects) select.value = '';
    onlySaved.checked = false;
    apply();
  });
  window.addEventListener('popstate', () => { readUrl(); render(); });
  readUrl();
  render();
  return {
    setSaved(codes: readonly string[]) {
      saved = new Set(codes);
      savedControl.hidden = false;
      render();
    },
    setVisitPredicate(predicate: (element: HTMLElement) => boolean) {
      visitPredicate = predicate;
      render();
    },
  };
}
