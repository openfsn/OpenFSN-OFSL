import { resolve } from 'node:path';

import { resolveOfslOutputLayoutBinding } from '../../scripts/lib/ofsl-output-layout.mjs';
import { validateMaterializationRoots } from '../../scripts/fs/materialization-roots.mjs';

const layoutOptions = new Set(['--output-root', '--mode', '--candidate-id', '--output-target']);

export function parseRunnerLayoutOptions(args = process.argv.slice(2)) {
  const values = {};
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    const equals = argument.indexOf('=');
    const option = equals < 0 ? argument : argument.slice(0, equals);
    if (!layoutOptions.has(option)) continue;
    const value = equals < 0 ? args[index + 1] : argument.slice(equals + 1);
    if (values[option] !== undefined) throw new Error(`${option} 只能指定一次`);
    if (!value || value.startsWith('--')) throw new Error(`${option} 缺少值`);
    values[option] = value;
    if (equals < 0) index += 1;
  }
  return values;
}

export function resolveRunnerLayout({ sourceRoot, args = process.argv.slice(2), defaultOutputTarget }) {
  const layout = resolveOfslOutputLayoutBinding({
    sourceRoot,
    args,
    environment: process.env,
    defaultOutputTarget,
  });
  validateMaterializationRoots(layout.paths.outputBaseRoot, sourceRoot);
  return layout;
}

export function runnerLayoutArguments(paths) {
  return [
    '--output-root', paths.outputBaseRoot,
    '--mode', paths.mode,
    '--output-target', paths.outputTarget,
    ...(paths.candidateId ? ['--candidate-id', paths.candidateId] : []),
  ];
}
