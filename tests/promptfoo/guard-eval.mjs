import { evaluateCase } from './server-harness.mjs';

const contextJson = process.argv[4] ?? '{}';
let context = {};
try {
  context = JSON.parse(contextJson);
} catch {
  context = {};
}
const vars = context.vars ?? {};
process.stdout.write(JSON.stringify(await evaluateCase(vars)));
