import { cpSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const root = process.cwd();
const win = process.argv.includes('--win');
function run(command, args, env = process.env) {
  const result = spawnSync(command, args, { cwd: root, env, stdio: 'inherit', shell: process.platform === 'win32' && command === 'npx' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

// Separate desktop tree is built using the repository's static exporter. This keeps
// ordinary web routes/server APIs intact; Electron only packages the desktop export.
run(process.execPath, ['scripts/build-desktop.mjs'], { ...process.env, NEXT_PUBLIC_IS_DESKTOP_APP: 'true', NEXT_PUBLIC_ELECTRON_APP: 'true' });
run(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.electron.json']);

const output = path.join(root, 'dist-electron');
mkdirSync(output, { recursive: true });
cpSync(path.join(root, 'electron', 'overlay.html'), path.join(output, 'overlay.html'));
if (win) run('npx', ['electron-builder', '--win', 'nsis', '--x64', '--config', 'electron-builder.yml']);
console.log(win ? 'Electron Windows installer build complete.' : 'Electron host and static frontend are ready.');
