// Gate progresivo de código muerto (plan de modernización M3).
// Ejecuta knip y compara los conteos contra knip-baseline.json: se puede
// bajar el baseline (al borrar exports/tipos), nunca subirlo para meter
// código nuevo muerto. Los ficheros muertos tienen presupuesto 0 siempre.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const knipBin = path.join(root, 'node_modules', '.bin', 'knip');
if (!fs.existsSync(knipBin)) {
  console.error('knip no instalado: ejecuta `npm ci` en la raiz');
  process.exit(2);
}
const baseline = JSON.parse(fs.readFileSync(path.join(root, 'knip-baseline.json'), 'utf8'));

let stdout;
try {
  stdout = execFileSync(knipBin, ['--reporter', 'json'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
} catch (err) {
  // knip sale con código 1 cuando hay issues; el JSON va igualmente a stdout.
  if (!err.stdout) { console.error(err.message); process.exit(2); }
  stdout = err.stdout;
}
const report = JSON.parse(stdout);
// knip 5: report.files (lista plana). knip 6: cada issue lleva su `files`.
const deadFiles = report.files ?? report.issues.flatMap((entry) => entry.files ?? []);
const counts = { files: deadFiles.length };
for (const key of Object.keys(baseline)) {
  if (key === 'files') continue;
  counts[key] = 0;
  for (const entry of report.issues) {
    const val = entry[key];
    if (Array.isArray(val)) counts[key] += val.length;
    else if (val && typeof val === 'object') counts[key] += Object.keys(val).length;
  }
}

let failed = false;
for (const [key, cap] of Object.entries(baseline)) {
  const actual = counts[key] ?? 0;
  if (actual > cap) {
    failed = true;
    console.error(`knip: ${key} = ${actual} supera el baseline ${cap} (+${actual - cap})`);
    if (key === 'files') for (const f of deadFiles) console.error(`  muerto: ${f}`);
    if (key === 'exports' || key === 'types') {
      let shown = 0;
      for (const entry of report.issues) {
        for (const item of entry[key] || []) {
          if (shown++ >= 10) break;
          console.error(`  ${entry.file}: ${item.name || JSON.stringify(item)}`);
        }
        if (shown >= 10) break;
      }
    }
  } else if (actual < cap) {
    console.log(`knip: ${key} = ${actual} (baseline ${cap}, margen ${cap - actual}: baja el baseline)`);
  }
}
if (failed) {
  console.error('knip baseline superado: elimina el código nuevo muerto o, si es un falso positivo, ajusta knip.json.');
  process.exit(1);
}
console.log('knip baseline OK');
