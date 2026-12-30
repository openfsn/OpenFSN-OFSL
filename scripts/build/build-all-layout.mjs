import { isAbsolute, relative, resolve, sep } from 'node:path';
import { validateMaterializationRoots } from '../fs/materialization-roots.mjs';
import { resolveOfslOutputLayoutBinding } from '../lib/ofsl-output-layout.mjs';
import { assertReleaseVersion, assertRegularFilePath } from '../release/lib/release-utils.mjs';

export function consumeBuildLayoutOption(args, index, parsed, sourceRoot) {
  const argument = args[index];
  const option = argument.split('=')[0];
  const key = { '--output-root': 'outputRoot', '--mode': 'mode', '--candidate-id': 'candidateId', '--output-target': 'outputTarget' }[option];
  if (!key) return null;
  const hasEquals = argument.includes('=');
  const value = hasEquals ? argument.slice(argument.indexOf('=') + 1) : args[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`build:all ${option} 需要值`);
  if (Object.hasOwn(parsed, key)) throw new Error(`build:all ${option} 只能指定一次`);
  parsed[key] = key === 'outputRoot' ? resolve(sourceRoot, value) : value;
  return hasEquals ? index : index + 1;
}

export function resolveModuleBuildLayout({ version, outputRoot, mode, candidateId, outputTarget, sourceRoot, environment = process.env }) {
  assertReleaseVersion(version);
  const args = [];
  if (outputRoot !== undefined) args.push('--output-root', outputRoot);
  if (mode !== undefined) args.push('--mode', mode);
  if (candidateId !== undefined) args.push('--candidate-id', candidateId);
  if (outputTarget !== undefined) args.push('--output-target', outputTarget);
  const layout = resolveOfslOutputLayoutBinding({ sourceRoot, args, environment });
  validateMaterializationRoots(layout.paths.outputBaseRoot, sourceRoot);
  if (layout.paths.version !== version) throw new Error(`build:all 版本 ${version} 与 Source 布局版本 ${layout.paths.version} 不一致`);
  return layout;
}

export function buildDeliveryRoot(version, sdkProfile, layout) {
  assertReleaseVersion(version);
  if (!/^[a-z][a-z0-9_-]*$/u.test(sdkProfile)) throw new Error(`build:all delivery profile 无效：${sdkProfile}`);
  if (!layout || layout.paths.version !== version) throw new Error('build:all delivery root 缺少匹配的输出布局');
  return resolve(layout.paths.sdk, 'modules', sdkProfile);
}

export function resolveCandidateManifestPath(manifestPath, outputRoot, allowMissing = false) {
  if (typeof manifestPath !== 'string') return manifestPath;
  const absolutePath = resolve(outputRoot, manifestPath);
  const relation = relative(outputRoot, absolutePath);
  if (relation === '' || relation === '..' || relation.startsWith(`..${sep}`) || isAbsolute(relation)) {
    throw new Error('candidate manifest 必须位于 fresh output-root 内');
  }
  if (!allowMissing) assertRegularFilePath(relation, { rootDir: outputRoot });
  return absolutePath;
}
