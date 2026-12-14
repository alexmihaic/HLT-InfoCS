/** TRUST-01 · Copia la referencia textual de la cifra. Sin Clipboard API se selecciona el texto para copiarlo a mano. */
export function bindCopy(root: HTMLElement): void {
  const button = root.querySelector<HTMLButtonElement>('[data-check-copy]');
  const area = root.querySelector<HTMLTextAreaElement>('textarea');
  if (!button || !area) return;
  button.addEventListener('click', () => {
    const done = () => {
      button.textContent = 'Referencia copiada';
      setTimeout(() => { button.textContent = 'Copiar referencia'; }, 2000);
    };
    const fallback = () => { area.focus(); area.select(); };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(area.value).then(done, fallback);
    else fallback();
  });
}
