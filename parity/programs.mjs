// The comparison programs. One program with every operation needs more memory than most computers have.
import { execFileSync } from 'node:child_process';

const operations = {
  runs: ['text-run', 'text-timeout', 'stream-run', 'stream-timeout', 'claude-call', 'telemetry-events', 'completion'],
  services: ['service-gap', 'gateway-gap', 'model-gaps', 'model-live', 'saved-history', 'repairs', 'tool-routes', 'provider-gap', 'experimental', 'answers-run'],
  agents: ['agent-parts', 'agent-context', 'input-events', 'tool-schema-agent', 'background', 'discovery', 'replay-ui', 'replay-agent', 'model-prompt', 'output-stream', 'element-steps', 'structured', 'stream-object', 'generate-object'],
  ui: ['agent-ui-gaps', 'ui-gaps'],
  audits: ['audit-run', 'audit-abort'],
};
const programs = { trace: 'parity.main', ...Object.fromEntries(Object.keys(operations).map(name => [name, `parity.${name}.main`])) };
const folder = process.env.PARITY_PROGRAMS ?? 'parity';
export const pathOf = name => `${folder}/${name}${process.platform === 'win32' ? '.exe' : ''}`;

/** The program that runs `native <operation>`. */
export function programOf(operation) {
  if (operation.startsWith('audit-')) return pathOf('audits');
  return pathOf(Object.keys(operations).find(name => operations[name].includes(operation)) ?? 'trace');
}

/** Builds the named programs one after another, or all of them. */
export function buildPrograms(cwd, names = Object.keys(programs)) {
  for (const name of names) execFileSync('blood', ['build', programs[name], '--dev', '-o', pathOf(name)], { cwd, stdio: 'inherit' });
}

if (process.argv[1]?.endsWith('programs.mjs')) buildPrograms(new URL('../', import.meta.url), process.argv.length > 2 ? process.argv.slice(2) : undefined);
