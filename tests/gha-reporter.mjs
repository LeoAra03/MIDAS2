import { spec } from 'node:test/reporters';

const esc = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');

/**
 * Mantiene la salida `spec` en consola y, dentro de GitHub Actions, añade anotaciones `::error`
 * para que el fallo exacto sea consultable en la API de check-runs sin descargar logs.
 */
export default async function* ghaReporter(source) {
  if (process.env.GITHUB_ACTIONS !== 'true') {
    yield* spec(source);
    return;
  }
  async function* annotated() {
    for await (const event of source) {
      yield event;
      if (event.type === 'test:fail') {
        const { name, details } = event.data;
        const err = details?.error;
        const code = err?.code ? ` [${err.code}]` : '';
        const msg = esc(err?.message ?? err ?? 'test failed').slice(0, 1400);
        yield { type: 'test:stdout', data: { file: event.data.file, message: `::error::${esc(name)}${esc(code)}: ${msg}\n` } };
      }
    }
  }
  yield* spec(annotated());
}
