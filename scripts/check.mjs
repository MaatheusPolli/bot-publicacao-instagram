import { readdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';

for (const directory of ['src', 'scripts']) {
  for (const name of await readdir(directory)) {
    if (name.endsWith('.mjs')) execFileSync(process.execPath, ['--check', `${directory}/${name}`], { stdio: 'inherit' });
  }
}
