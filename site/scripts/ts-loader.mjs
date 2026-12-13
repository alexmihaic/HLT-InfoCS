// Solo para pruebas: permite importar en Node los módulos de datos del portal tal como los compila Vite
// (importaciones sin extensión y `?raw`). No se usa en la compilación ni en producción.
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

export function installViteImports() {
  registerHooks({
    resolve(specifier, context, next) {
      if (specifier.endsWith('?raw')) {
        const resolved = next(specifier.slice(0, -4), context);
        return { ...resolved, url: resolved.url + '?raw', shortCircuit: true };
      }
      try {
        return next(specifier, context);
      } catch (error) {
        if (error.code === 'ERR_MODULE_NOT_FOUND' && /^\.{1,2}\//.test(specifier) && !/\.\w+$/.test(specifier)) {
          return next(specifier + '.ts', context);
        }
        throw error;
      }
    },
    load(url, context, next) {
      if (!url.endsWith('?raw')) return next(url, context);
      const text = readFileSync(fileURLToPath(url.slice(0, -4)), 'utf8');
      return { format: 'module', source: 'export default ' + JSON.stringify(text), shortCircuit: true };
    },
  });
}
