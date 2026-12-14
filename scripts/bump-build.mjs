import fs from 'fs';
import path from 'path';

const pkgPath = path.resolve(import.meta.dirname, '..', 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(pkg.version || '').trim());
let nextVersion = '1.0.1';

if (match) {
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (major === 1 && minor === 0) {
    nextVersion = `1.0.${patch + 1}`;
  } else {
    nextVersion = '1.0.1';
  }
}

pkg.version = nextVersion;
fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
console.log(`[build] Incremented SnapCarb build version to ${nextVersion}`);
