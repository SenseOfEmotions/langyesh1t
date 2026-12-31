import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const script = fileURLToPath(new URL('./cutout.py', import.meta.url));
let pending = Promise.resolve();

function pythonPath() {
  const portable=fileURLToPath(new URL('../运行环境/python/python.exe',import.meta.url));
  if(existsSync(portable))return portable;
  if (process.env.CUTOUT_PYTHON) return process.env.CUTOUT_PYTHON;
  const adjacent = path.resolve(path.dirname(process.execPath), '../../python/python.exe');
  if (existsSync(adjacent)) return adjacent;
  const selected = path.join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/selected-framework');
  if (existsSync(selected)) {
    const bundled = path.join(readFileSync(selected, 'utf8').trim(), 'dependencies/python/python.exe');
    if (existsSync(bundled)) return bundled;
  }
  return process.platform === 'win32' ? 'python.exe' : 'python3';
}

export function cutoutImage(inputPath, outputPath) {
  const input = path.resolve(inputPath);
  const output = path.resolve(outputPath);
  if (input === output) throw new Error('请为透明 PNG 选择独立的输出路径');
  const work = pending.then(async () => {
    const { stdout } = await run(pythonPath(), ['-B', script, input, output], {
      windowsHide: true, timeout: 120_000, maxBuffer: 1024 * 1024,
      env: { ...process.env, PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1' }
    });
    return JSON.parse(stdout.trim());
  });
  pending = work.catch(() => {});
  return work;
}

