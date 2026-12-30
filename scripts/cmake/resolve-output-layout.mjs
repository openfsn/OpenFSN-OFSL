import { resolve } from 'node:path';

import { resolveOfslNativeOutputRoots, resolveOfslOutputLayoutBinding } from '../lib/ofsl-output-layout.mjs';
import { resolveNativeArtifactTarget } from '../native/native-artifact-specs.mjs';

const args = process.argv.slice(2);
const sourceIndex = args.indexOf('--source-root');
if (sourceIndex < 0 || !args[sourceIndex + 1]) throw new Error('CMake 输出布局缺少 sourceRoot');
const sourceRoot = resolve(args[sourceIndex + 1]);
const wasm = args.includes('--wasm');
const keyIndex = args.indexOf('--configuration-key');
const configurationKey = keyIndex < 0 ? null : args[keyIndex + 1];
if (keyIndex >= 0 && !configurationKey) throw new Error('CMake 输出布局缺少 configurationKey');
if (wasm && configurationKey !== null) throw new Error('WASM 不能绑定 Native configurationKey');
const omitted = new Set([sourceIndex, sourceIndex + 1, ...(keyIndex < 0 ? [] : [keyIndex, keyIndex + 1])]);
const layoutArgs = args.filter((value, index) => !omitted.has(index)
  && value !== '--wasm');
const layout = resolveOfslOutputLayoutBinding({ sourceRoot, args: layoutArgs, defaultOutputTarget: wasm ? 'web' : undefined });
const hostTarget = resolveNativeArtifactTarget().outputTarget;
if (layout.paths.outputTarget === 'portable'
    || (wasm ? !['web', hostTarget].includes(layout.paths.outputTarget) : layout.paths.outputTarget !== hostTarget)) {
  throw new Error('CMake 实际构建与交付目标不一致');
}
const native = resolveOfslNativeOutputRoots(layout, { configurationKey }).build;
process.stdout.write(JSON.stringify({ outputTarget: layout.paths.outputTarget, runRoot: layout.paths.runRoot,
  generated: layout.paths.generated, native }));
