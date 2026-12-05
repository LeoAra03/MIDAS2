const esc = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');

/**
 * Reporter mínimo para node --test: imprime resultado por test y, en GitHub Actions,
 * anotaciones ::error consultables desde la API de check-runs sin descargar logs.
 */
export default async function* ghaReporter(source) {
  const inActions = process.env.GITHUB_ACTIONS === 'true';
  let failures = 0;
  for await (const event of source) {
    if (event.type === 'test:pass' && event.data.details?.type !== 'suite' && event.data.skip === undefined && event.data.todo === undefined) {
      yield `ok - ${event.data.name} (${Math.round(event.data.details?.duration_ms ?? 0)} ms)\n`;
    } else if (event.type === 'test:fail' && event.data.details?.type !== 'suite') {
      failures += 1;
      const { name, details } = event.data;
      const err = details?.error;
      const code = err?.code ? ` [${err.code}]` : '';
      const raw = err?.message ?? String(err ?? 'test failed');
      yield `not ok - ${name}${code}\n  ${String(raw).split('\n').join('\n  ')}\n`;
      if (err?.actual !== undefined || err?.expected !== undefined) {
        yield `  actual: ${JSON.stringify(err.actual)} | expected: ${JSON.stringify(err.expected)}\n`;
      }
      if (inActions) {
        yield `::error::${esc(name)}${esc(code)}: ${esc(raw).slice(0, 1400)}\n`;
      }
    }
  }
  yield `# failed=${failures}\n`;
}
