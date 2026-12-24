import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('Blood family calls traverse the SDK worker using offline providers', () => {
  const cwd = fileURLToPath(new URL('../../',import.meta.url));
  const runner = process.platform === 'win32' ? 'parity/trace.exe' : 'parity/trace';
  execFileSync('blood',['build','parity.main','--dev','-o',runner],{cwd,stdio:'inherit'});
  execFileSync(runner,['families'],{cwd,stdio:'inherit',timeout:45000});
});
