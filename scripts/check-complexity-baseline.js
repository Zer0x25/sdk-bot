// Gate progresivo de complejidad ciclomática del gateway (M3).
// ESLint marca `complexity` como warn sobre el umbral; este presupuesto por
// fichero impide que un hotspot crezca o que nazca uno nuevo sobre el
// umbral. Los topes solo pueden bajar al refactorizar (como knip-baseline).
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const gatewayDir = path.join(root, 'apps', 'gateway');
const eslintBin = path.join(gatewayDir, 'node_modules', '.bin', 'eslint');
if (!fs.existsSync(eslintBin)) {
  console.error('eslint no instalado: ejecuta `npm --prefix apps/gateway ci`');
  process.exit(2);
}
const baseline = JSON.parse(fs.readFileSync(path.join(root, 'complexity-baseline.json'), 'utf8'));

let stdout;
try {
  stdout = execFileSync(eslintBin, ['.', '--format', 'json'], { cwd: gatewayDir, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
} catch (err) {
  if (!err.stdout) { console.error(err.message); process.exit(2); }
  stdout = err.stdout;
}
const results = JSON.parse(stdout);
const actual = new Map();
for (const file of results) {
  let max = 0;
  for (const m of file.messages) {
    if (m.ruleId !== 'complexity') continue;
    const match = /complexity of (\d+)/.exec(m.message);
    if (match) max = Math.max(max, Number(match[1]));
  }
  if (max > baseline.threshold) {
    actual.set(path.relative(root, file.filePath), max);
  }
}

let failed = false;
for (const [file, max] of actual) {
  const cap = baseline.files[file];
  if (cap === undefined) {
    failed = true;
    console.error(`complejidad: ${file} llega a ${max} (sobre ${baseline.threshold}) sin entrada en el baseline`);
  } else if (max > cap) {
    failed = true;
    console.error(`complejidad: ${file} llega a ${max} y supera su presupuesto ${cap}`);
  }
}
for (const [file, cap] of Object.entries(baseline.files)) {
  const max = actual.get(file) || 0;
  if (max < cap) console.log(`complejidad: ${file} = ${max} (presupuesto ${cap}): baja el presupuesto`);
}
if (failed) {
  console.error('presupuesto de complejidad superado: parte la función o documenta el nuevo presupuesto en complexity-baseline.json.');
  process.exit(1);
}
console.log('complexity baseline OK');
