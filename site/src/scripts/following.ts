import type { FollowCatalog, FollowEvent, FollowRecord } from '../lib/presentation/followCatalog';
import { municipalityFeed, recordFeed, statisticalMunicipalityFeed } from '../lib/presentation/followPaths';
import { attachChangeFilters } from './changeFilters';
import {
  FOLLOW_KEY, MAX_BACKUP_BYTES, beginVisit, emptyPreferences, followsRecord, isNewObservation,
  markVisited, mergePreferences, parsePreferences, serializePreferences, togglePreference,
  type FollowKind, type FollowPreferences, type VisitReference,
} from '../lib/presentation/followPreferences';

const central = document.querySelector<HTMLElement>('[data-follow-page]');
const changes = document.querySelector<HTMLElement>('[data-follow-changes]');
const controls = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-follow-kind]'));
const changeFilters = changes ? attachChangeFilters(changes) : null;

const dateFormat = new Intl.DateTimeFormat('es-ES', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Madrid' });
const formatDate = (time: number | string) => dateFormat.format(new Date(time));

function link(text: string, href: string): HTMLAnchorElement {
  const node = document.createElement('a');
  node.textContent = text;
  node.href = href;
  return node;
}

function readPreferences(): FollowPreferences {
  const value = window.localStorage.getItem(FOLLOW_KEY);
  return value === null ? emptyPreferences() : parsePreferences(value);
}

function announce(root: ParentNode, message: string): void {
  const element = root.querySelector<HTMLElement>('[data-follow-message],.follow-feedback');
  if (element) {
    element.textContent = message;
    element.hidden = false;
  }
}

function updatePreferences(update: (value: FollowPreferences) => FollowPreferences): FollowPreferences {
  const next = update(readPreferences());
  window.localStorage.setItem(FOLLOW_KEY, serializePreferences(next));
  return next;
}

function renderControls(preferences: FollowPreferences): void {
  for (const button of controls) {
    const kind = button.dataset.followKind as FollowKind;
    const key = button.dataset.followId!;
    button.setAttribute('aria-pressed', String(preferences[kind].includes(key)));
    button.hidden = false;
  }
}

function sessionStore(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function describeVisit(visit: VisitReference): string {
  return visit.since === null
    ? 'Primera visita a Seguimiento o Cambios. Esta visita sirve de referencia para las siguientes.'
    : 'Comparación con la visita del ' + formatDate(visit.since) + ' (hora peninsular).';
}

function attachChangeControls(root: HTMLElement, initial: VisitReference): void {
  let visit = initial;
  const rows = Array.from(root.querySelectorAll<HTMLElement>('[data-change-observed]'));
  const status = root.querySelector<HTMLElement>('[data-visit-status]')!;
  const box = root.querySelector<HTMLInputElement>('[data-change-only]')!;
  const mark = root.querySelector<HTMLButtonElement>('[data-mark-visit]')!;
  const render = () => {
    let count = 0;
    for (const row of rows) {
      const isNew = isNewObservation(row.dataset.changeObserved!, visit.since);
      if (isNew) count++;
      row.querySelector<HTMLElement>('[data-change-new]')!.hidden = !isNew;
    }
    const label = count === 1 ? '1 novedad desde entonces.' : count + ' novedades desde entonces.';
    status.textContent = describeVisit(visit) + (visit.since === null ? '' : ' ' + label);
    box.disabled = visit.since === null;
    mark.disabled = count === 0;
    if (box.disabled) box.checked = false;
    changeFilters?.setVisitPredicate(row => !box.checked || isNewObservation(row.dataset.changeObserved!, visit.since));
  };
  root.querySelector<HTMLElement>('[data-change-controls]')!.hidden = false;
  render();
  box.addEventListener('change', render);
  mark.addEventListener('click', () => {
    try {
      visit = markVisited(window.localStorage, sessionStore(), Date.now());
      render();
    } catch {
      announce(root, 'No se pudo guardar la nueva referencia.');
    }
  });
}

const BATCH_SIZE = 15;
type Group = 'create' | 'update' | 'followed';

function eventNode(event: FollowEvent, record: FollowRecord): HTMLElement {
  const row = document.createElement('li');
  const label = document.createElement('span');
  label.className = 'change-type' + (event.kind === 'update' ? ' update' : '');
  label.textContent = event.kind === 'create' ? 'Incorporación' : 'Actualización';
  const date = document.createElement('time');
  date.dateTime = event.observedAt;
  date.textContent = formatDate(event.observedAt);
  const title = link(record.title, '/registro/' + record.slug + '/');
  title.className = 'follow-title';
  const detail = document.createElement('p');
  detail.className = 'fact-note';
  detail.textContent = record.source + ' · ' + event.description;
  const meta = document.createElement('p');
  meta.className = 'follow-event-meta';
  meta.append(label, date);
  row.append(meta, title, detail);
  return row;
}

function emptyRow(text: string): HTMLLIElement {
  const row = document.createElement('li');
  row.className = 'fact-note';
  row.textContent = text;
  return row;
}

function attachCentral(root: HTMLElement, initial: VisitReference, initialPreferences: FollowPreferences): (value: FollowPreferences) => void {
  const catalog: FollowCatalog = JSON.parse(root.querySelector('#follow-catalog')!.textContent!);
  const records = new Map(catalog.records.map(record => [record.slug, record]));
  const places = new Map(catalog.municipalities.map(municipality => [municipality.code, municipality]));
  const scope = root.querySelector<HTMLInputElement>('[data-follow-only]')!;
  const status = root.querySelector<HTMLElement>('[data-visit-status]')!;
  const mark = root.querySelector<HTMLButtonElement>('[data-mark-visit]')!;
  const limits: Record<Group, number> = { create: BATCH_SIZE, update: BATCH_SIZE, followed: BATCH_SIZE };
  let visit = initial;
  let preferences = initialPreferences;

  function renderGroup(group: Group, events: FollowEvent[], empty: string): void {
    const list = root.querySelector<HTMLOListElement>('[data-event-list="' + group + '"]')!;
    const more = root.querySelector<HTMLButtonElement>('[data-follow-more="' + group + '"]')!;
    list.replaceChildren(...(events.length > 0
      ? events.slice(0, limits[group]).map(event => eventNode(event, records.get(event.slug)!))
      : [emptyRow(empty)]));
    more.hidden = events.length <= limits[group];
  }

  function renderEvents(): void {
    const followed = catalog.events.filter(event => followsRecord(preferences, records.get(event.slug)!));
    const recent = catalog.events.filter(event => isNewObservation(event.observedAt, visit.since));
    const displayed = scope.checked ? recent.filter(event => followsRecord(preferences, records.get(event.slug)!)) : recent;
    const adds = displayed.filter(event => event.kind === 'create');
    const updates = displayed.filter(event => event.kind === 'update');
    status.textContent = describeVisit(visit) + (visit.since === null ? '' :
      ' Incorporaciones: ' + adds.length + '. Actualizaciones: ' + updates.length + '.');
    mark.disabled = recent.length === 0;
    renderGroup('create', adds, 'Sin incorporaciones en esta selección.');
    renderGroup('update', updates, 'Sin actualizaciones en esta selección.');
    renderGroup('followed', followed.filter(event => event.kind === 'update'), 'Sin actualizaciones observadas en lo que sigues.');
  }

  function renderSaved(): void {
    for (const kind of ['records', 'municipalities'] as const) {
      const list = root.querySelector<HTMLElement>('[data-saved-list="' + kind + '"]')!;
      list.replaceChildren();
      for (const key of preferences[kind]) {
        const record = kind === 'records' ? records.get(key) : undefined;
        const municipality = kind === 'municipalities' ? places.get(key) : undefined;
        const row = document.createElement('li');
        row.dataset.savedKey = key;
        if (record) row.append(link(record.title, '/registro/' + record.slug + '/'));
        else if (municipality) {
          row.append(link(municipality.name, '/municipios/' + municipality.code + '/'));
          if (municipality.coverage === 0) {
            const coverage = document.createElement('p');
            coverage.className = 'fact-note';
            coverage.textContent = 'Sin publicaciones con vínculo acreditado en la cobertura actual.';
            row.append(coverage);
          }
        } else {
          row.textContent = kind === 'records' ? 'Publicación fuera del catálogo actual' : 'Municipio fuera del catálogo actual · ' + key;
        }
        const actions = document.createElement('div');
        actions.className = 'follow-actions';
        if (record || municipality) {
          const rss = link('RSS', record ? recordFeed(record.slug) : municipalityFeed(municipality!.code));
          rss.type = 'application/rss+xml';
          rss.setAttribute('aria-label', 'RSS de ' + (record?.title ?? municipality!.name));
          actions.append(rss);
          if (municipality) {
            const stats = link('RSS estadístico', statisticalMunicipalityFeed(municipality.code));
            stats.type = 'application/rss+xml';
            stats.setAttribute('aria-label', 'RSS de novedades estadísticas de ' + municipality.name);
            actions.append(stats);
          }
        }
        const remove = document.createElement('button');
        const name = record?.title ?? municipality?.name ?? 'elemento guardado';
        remove.type = 'button';
        remove.className = 'follow-button';
        remove.textContent = 'Quitar';
        remove.setAttribute('aria-label', 'Quitar ' + name);
        remove.addEventListener('click', () => {
          try {
            const next = updatePreferences(current => ({ ...current, [kind]: current[kind].filter(item => item !== key) }));
            refresh(next);
            const nextControl = list.querySelector<HTMLButtonElement>('button');
            if (nextControl) nextControl.focus();
            else root.querySelector<HTMLElement>('#guardados-heading')?.focus();
            announce(root, 'Se ha quitado de tu seguimiento.');
          } catch {
            announce(root, 'No se pudo actualizar el seguimiento.');
          }
        });
        actions.append(remove);
        row.append(actions);
        list.append(row);
      }
      if (!preferences[kind].length) list.append(emptyRow(kind === 'records' ? 'Todavía no has guardado publicaciones.' : 'Todavía no sigues municipios.'));
    }
  }

  const refresh = (value: FollowPreferences) => {
    preferences = value;
    renderSaved();
    renderEvents();
  };

  root.querySelectorAll<HTMLElement>('[data-follow-personal]').forEach(element => { element.hidden = false; });
  scope.addEventListener('change', () => {
    limits.create = limits.update = BATCH_SIZE;
    renderEvents();
  });
  for (const more of root.querySelectorAll<HTMLButtonElement>('[data-follow-more]')) {
    more.addEventListener('click', () => {
      const group = more.dataset.followMore as Group;
      const before = limits[group];
      limits[group] += BATCH_SIZE;
      renderEvents();
      root.querySelectorAll<HTMLAnchorElement>('[data-event-list="' + group + '"] .follow-title')[before]?.focus();
    });
  }
  mark.addEventListener('click', () => {
    try {
      visit = markVisited(window.localStorage, sessionStore(), Date.now());
      renderEvents();
    } catch {
      announce(root, 'No se pudo guardar la nueva referencia.');
    }
  });
  root.querySelector<HTMLButtonElement>('[data-follow-export]')?.addEventListener('click', () => {
    try {
      const blob = new Blob([serializePreferences(readPreferences())], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const download = link('Descargar preferencias', url);
      download.download = 'infocs-seguimiento.json';
      download.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      announce(root, 'Preferencias preparadas para descargar.');
    } catch {
      announce(root, 'No se pudieron exportar las preferencias.');
    }
  });
  const input = root.querySelector<HTMLInputElement>('[data-follow-import]')!;
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file) return;
    input.disabled = true;
    try {
      if (file.size > MAX_BACKUP_BYTES) throw new Error('El archivo de seguimiento supera 256 KiB.');
      const imported = parsePreferences(await file.text());
      refresh(updatePreferences(current => mergePreferences(current, imported)));
      announce(root, 'Preferencias importadas y combinadas.');
    } catch (error) {
      announce(root, error instanceof Error ? error.message : 'No se pudieron importar las preferencias.');
    } finally {
      input.value = '';
      input.disabled = false;
    }
  });
  refresh(preferences);
  return refresh;
}

try {
  const preferences = readPreferences();
  renderControls(preferences);
  changeFilters?.setSaved(preferences.municipalities);
  for (const button of controls) {
    button.addEventListener('click', () => {
      const kind = button.dataset.followKind as FollowKind;
      const key = button.dataset.followId!;
      const parent = button.closest('.follow-actions')!;
      try {
        const next = updatePreferences(current => togglePreference(current, kind, key));
        renderControls(next);
        const message = next[kind].includes(key)
          ? (kind === 'records' ? 'Publicación guardada.' : 'Municipio añadido a tu seguimiento.')
          : 'Se ha quitado de tu seguimiento.';
        announce(parent, message);
      } catch {
        announce(parent, 'No se pudo guardar. Comprueba el espacio disponible y los permisos del navegador.');
      }
    });
  }
  const visit = central || changes ? beginVisit(window.localStorage, sessionStore(), Date.now()) : null;
  const refresh = central && visit ? attachCentral(central, visit, preferences) : undefined;
  if (changes && visit) attachChangeControls(changes, visit);
  window.addEventListener('storage', event => {
    if (event.key !== FOLLOW_KEY && event.key !== null) return;
    try {
      const current = readPreferences();
      renderControls(current);
      changeFilters?.setSaved(current.municipalities);
      refresh?.(current);
    } catch {
      // Retain the current view until a valid state is available again.
    }
  });
} catch {
  const warning = central?.querySelector<HTMLElement>('[data-follow-unavailable]');
  if (warning) warning.hidden = false;
  for (const button of controls) {
    announce(button.closest('.follow-actions')!, 'El navegador no permite usar el guardado local.');
  }
}
