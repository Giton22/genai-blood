import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('Blood family calls match provider codecs and traverse the offline SDK worker', async () => {
  const cwd = fileURLToPath(new URL('../../',import.meta.url));
  const runner = process.platform === 'win32' ? 'parity/trace.exe' : 'parity/trace';
  execFileSync('blood',['build','parity.main','--dev','-o',runner],{cwd,stdio:'inherit'});
  const { compareNative } = await import('./native.mjs');
  await compareNative(cwd,runner);
  await (await import('./embedding.mjs')).compareEmbeddings(cwd,runner);
  await (await import('./rerank.mjs')).compareRerank(cwd,runner);
  await (await import('./gemini.mjs')).compareGemini(cwd,runner);
  const { testSocket } = await import('./socket.mjs');
  await testSocket(cwd,runner);
  execFileSync(runner,['families'],{cwd,stdio:'inherit',timeout:45000});
});
