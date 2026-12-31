import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [engine, input, start, end] = process.argv.slice(2);
const root = path.dirname(fileURLToPath(import.meta.url));
const python = [
  path.join(root, 'portable', 'python', 'python.exe'),
  path.join(os.homedir(), '.cache', 'codex-runtimes', 'codex-primary-runtime', 'dependencies', 'python', 'python.exe'),
].find(existsSync);
try {
  if (python && path.basename(engine) === 'speech.mjs' && existsSync(path.join(root, 'local_speech.py'))) {
    const args = ['-B', path.join(root, 'local_speech.py'), path.dirname(engine), process.execPath, input];
    if (start !== undefined) args.push(start, end);
    const child = spawn(python, args, { windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'] });
    process.exitCode = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', code => resolve(code ?? 1));
    });
  } else {
    const { transcribe } = await import(pathToFileURL(engine).href);
    const range = start === undefined ? undefined : { start: Number(start), end: Number(end) };
    const { segments } = await transcribe(input, '', range);
    process.stdout.write(JSON.stringify(segments));
  }
} catch (error) {
  process.stderr.write(error.message);
  process.exitCode = 1;
}

