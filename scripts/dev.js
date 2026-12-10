// Runs the API and the Vite dev server together; if one exits, the other is stopped.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverDir = path.join(root, 'server');
const clientDir = path.join(root, 'client');

const requireFromClient = createRequire(path.join(clientDir, 'package.json'));
const viteBin = path.join(path.dirname(requireFromClient.resolve('vite/package.json')), 'bin', 'vite.js');

const processes = [
  { cwd: serverDir, args: ['--watch', 'src/index.js'] },
  { cwd: clientDir, args: [viteBin] },
].map(({ cwd, args }) => spawn(process.execPath, args, { cwd, stdio: 'inherit' }));

let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of processes) child.kill();
}

for (const child of processes) child.on('exit', (code) => stop(code ?? 0));
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
