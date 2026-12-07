import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const SCRIPT = join(process.cwd(), 'ops', 'clean-test-orders.sh');

function entornoFalso(opciones: { dry?: string; resultados?: string[]; antes?: string; despues?: string }) {
  const dir = mkdtempSync(join(tmpdir(), 'midas-w5-'));
  const resultados = [...(opciones.resultados ?? ['2|1', '0|0'])];
  const shim = `#!/usr/bin/env bash
set -euo pipefail
printf '%s\\n' "$*" >> "$DIR/argv.log"
SQL="$(cat)"
printf '%s\\n---\\n' "$SQL" >> "$DIR/sql.log"
if printf '%s' "$SQL" | grep -q 'coalesce(sum("priceClp"),0)'; then
  N=$(cat "$DIR/snaps" 2>/dev/null || echo 0)
  if [ "$N" -eq 0 ]; then echo 1 > "$DIR/snaps"; printf '%s\\n' '${opciones.antes ?? '1:4990:5'}';
  else printf '%s\\n' '${opciones.despues ?? opciones.antes ?? '1:4990:5'}'; fi
  exit 0
fi
if printf '%s' "$SQL" | grep -qE '^[[:space:]]*delete[[:space:]]+from[[:space:]]+jobs'; then
  IDX=$(cat "$DIR/idx" 2>/dev/null || echo 0)
  echo $((IDX + 1)) > "$DIR/idx"
  # Replica psql -tA real: imprime etiquetas BEGIN y COMMIT además de la fila N|M.
  printf 'BEGIN\\n'
  case "$IDX" in
${resultados.map((r, i) => `    ${i}) printf '%s\\n' '${r}';;`).join('\n')}
    *) printf '0|0\\n';;
  esac
  printf 'COMMIT\\n'
  exit 0
fi
printf '%s\\n' '${opciones.dry ?? '2|1'}'
`;
  const dockerPath = join(dir, 'docker');
  writeFileSync(dockerPath, shim.replaceAll('$DIR', dir));
  chmodSync(dockerPath, 0o755);
  const env = { ...process.env, PATH: `${dir}:${process.env.PATH ?? ''}`, SECRETO_PRUEBA: 'no-debe-imprimirse' };
  return {
    dir,
    run: (arg: string) => spawnSync('bash', [SCRIPT, arg], { env, encoding: 'utf8' }),
    leerSql: () => readFileSync(join(dir, 'sql.log'), 'utf8'),
    leerArgv: () => readFileSync(join(dir, 'argv.log'), 'utf8'),
    limpiar: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test('W5 clean-test-orders: sintaxis válida, --help sin docker y rechazo de flags desconocidos', () => {
  execFileSync('bash', ['-n', SCRIPT]);
  const help = spawnSync('/bin/bash', [SCRIPT, '--help'], { encoding: 'utf8', env: { PATH: '/nonexistent' } });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /manual_test_001/);
  const bad = spawnSync('bash', [SCRIPT, '--borrar-todo'], { encoding: 'utf8' });
  assert.equal(bad.status, 2);
});

test('W5 dry-run no ejecuta DELETE y pasa manual_test_001 como variable psql citada', () => {
  const fx = entornoFalso({ dry: '3|2' });
  try {
    const r = fx.run('--dry-run');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /modo=dry-run jobs_objetivo=3 ordenes_objetivo=2 manual_test_001=1:4990:5/);
    assert.ok(!r.stdout.includes('no-debe-imprimirse'));
    const sql = fx.leerSql();
    assert.ok(!/delete\s+from/i.test(sql), 'dry-run no debe borrar');
    assert.match(sql, /j\.order_id::text = t\.id::text/);
    assert.match(sql, /is distinct from :'protected_mp'/);
    assert.match(sql, /o\."mpPaymentId" is null/);
    assert.match(fx.leerArgv(), /-v protected_mp=manual_test_001/);
  } finally {
    fx.limpiar();
  }
});

test('W5 apply borra hijos con cast uuid::text = text::text en transacción y segunda pasada es 0|0', () => {
  const fx = entornoFalso({ resultados: ['1|1', '0|0'] });
  try {
    const r1 = fx.run('--apply');
    assert.equal(r1.status, 0, r1.stderr);
    assert.match(r1.stdout, /jobs_borrados=1 ordenes_borradas=1 manual_test_001=1:4990:5 \(intacto\)/);
    const r2 = fx.run('--apply');
    assert.equal(r2.status, 0, r2.stderr);
    assert.match(r2.stdout, /jobs_borrados=0 ordenes_borradas=0/);
    const sql = fx.leerSql();
    assert.match(sql, /begin;/);
    assert.match(sql, /where j\.order_id::text = t\.id::text/);
    assert.match(sql, /where o\.id::text = t\.id::text/);
    assert.match(sql, /commit;/);
    assert.ok(sql.indexOf('delete from jobs') < sql.indexOf('delete from "Order"'), 'primero jobs hijos');
  } finally {
    fx.limpiar();
  }
});

test('W5 aborta si el invariante de manual_test_001 cambiara tras apply', () => {
  const fx = entornoFalso({ antes: '1:4990:5', despues: '0:0:0', resultados: ['0|0'] });
  try {
    const r = fx.run('--apply');
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /cambió el invariante de manual_test_001/);
  } finally {
    fx.limpiar();
  }
});

test('W5 Makefile expone clean-test-orders y clean-test-orders-dry', () => {
  const mk = readFileSync(join(process.cwd(), 'Makefile'), 'utf8');
  assert.match(mk, /^clean-test-orders:\n\tbash ops\/clean-test-orders\.sh --apply/m);
  assert.match(mk, /^clean-test-orders-dry:\n\tbash ops\/clean-test-orders\.sh --dry-run/m);
});
