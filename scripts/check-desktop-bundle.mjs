// Fail early with actionable errors when the exported desktop bundle is incomplete.
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const tauriDir = path.join(root, 'src-tauri');
const config = JSON.parse(readFileSync(path.join(tauriDir, 'tauri.conf.json'), 'utf8'));
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const cargo = readFileSync(path.join(tauriDir, 'Cargo.toml'), 'utf8');
const version = pkg.dependencies['@tauri-apps/api'];
const crateVersion = cargo.match(/^tauri\s*=\s*\{\s*version\s*=\s*"=([^\"]+)"/m)?.[1];
function check(condition, message) { if (!condition) throw new Error(message); }
function present(file) {
  try { return statSync(file).isFile(); } catch { return false; }
}
check(version === pkg.devDependencies['@tauri-apps/cli'] && version === crateVersion,
  'Pin @tauri-apps/api, @tauri-apps/cli and the tauri crate to the same version.');
check(config.identifier && config.identifier !== 'com.tauri.dev', 'Set a non-default bundle identifier.');
check(config.bundle.active && config.bundle.targets.includes('nsis'), 'Enable the NSIS bundle target.');
const frontend = path.resolve(tauriDir, config.build.frontendDist);
check(frontend === path.join(root, 'out') && present(path.join(frontend, 'index.html')),
  `The exported desktop frontend is missing: ${path.join(frontend, 'index.html')}`);
for (const input of [...config.bundle.icon, config.bundle.windows.nsis.installerIcon, config.bundle.windows.nsis.installerHooks]) {
  check(present(path.resolve(tauriDir, input)), `Missing desktop bundle input: ${input}`);
}
console.log(`Desktop bundle inputs OK: Tauri ${version}, ${frontend}, NSIS icons and hooks.`);
