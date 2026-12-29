import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('Blood calls every family through the Node worker', () => {
  const cwd = fileURLToPath(new URL('../../',import.meta.url));
  execFileSync('blood',['run','--dev','roundtrip.main'],{cwd,stdio:'inherit',timeout:180000});
});
