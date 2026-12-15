/** EXPLORE-01 · Caché de recursos con reintento tras un fallo y protección frente a respuestas obsoletas. */
export function createLoader<T>(fetcher: (id: string) => Promise<T>) {
  const pending = new Map<string, Promise<T>>();
  const stats = { requested: 0, reused: 0 };
  return {
    stats,
    load(id: string): Promise<T> {
      const hit = pending.get(id);
      if (hit) { stats.reused++; return hit; }
      stats.requested++;
      const promise = fetcher(id);
      pending.set(id, promise);
      // Una descarga fallida no se conserva: la siguiente consulta vuelve a intentarla.
      promise.catch(() => { if (pending.get(id) === promise) pending.delete(id); });
      return promise;
    },
  };
}

/** Solo la última petición iniciada puede presentar resultados. */
export function createGuard() {
  let current = 0;
  return { next: () => ++current, isCurrent: (token: number) => token === current };
}
