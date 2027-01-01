import fs from 'node:fs';
import path from 'node:path';

export function updateJsonVersion(text, version) {
  const data = JSON.parse(text);
  data.version = version;
  // A lockfile repeats the version in its root package entry.
  if (data.packages?.['']) data.packages[''].version = version;

  return `${JSON.stringify(data, null, 2)}\n`;
}

export function updateVersionFiles({ root, version }) {
  for (const relativePath of ['package.json', 'package-lock.json', 'manifest.json']) {
    const fullPath = path.join(root, relativePath);
    const next = updateJsonVersion(fs.readFileSync(fullPath, 'utf8'), version);
    fs.writeFileSync(fullPath, next);
  }
}
