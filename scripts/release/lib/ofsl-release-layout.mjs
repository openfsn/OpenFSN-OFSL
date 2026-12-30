import { isAbsolute, relative, resolve, sep } from 'node:path';

import {
  OFSL_OUTPUT_LAYOUT_BINDING_ENV,
  resolveOfslLayoutPath,
  resolveOfslOutputLayoutBinding,
} from '../../lib/ofsl-output-layout.mjs';

export function resolveReleaseOutputLayout({
  sourceRoot,
  outputRoot = null,
  layout = null,
  args = [],
  environment = process.env,
  legacyRootLayout = false,
} = {}) {
  const source = resolve(sourceRoot);
  let selected = layout;
  if (!selected) {
    const hasBinding = environment?.[OFSL_OUTPUT_LAYOUT_BINDING_ENV] !== undefined;
    if (legacyRootLayout && !hasBinding && outputRoot === null && !hasLayoutArgs(args)) return null;
    const bindingArgs = [...args];
    if (outputRoot !== null && !hasOutputRootArg(bindingArgs)) bindingArgs.push('--output-root', resolve(source, outputRoot));
    selected = resolveOfslOutputLayoutBinding({ sourceRoot: source, args: bindingArgs, environment });
  }
  const paths = selected.paths ?? selected;
  const output = resolve(source, outputRoot ?? paths.outputBaseRoot ?? source);
  if (!sameFilesystemPath(paths.sourceRoot, source)) throw new Error('release layout sourceRoot 与调用上下文不一致');
  if (!sameFilesystemPath(paths.outputBaseRoot, output)) throw new Error('release layout outputBaseRoot 与候选工作根不一致');
  return selected;
}

export function resolveReleaseArtifactPath(path, { sourceRoot, layout = null } = {}) {
  if (layout && path.startsWith('cpp/c_api/')) return resolve((layout.paths ?? layout).outputBaseRoot, path);
  return layout
    ? resolveOfslLayoutPath(layout, path)
    : resolve(sourceRoot, path);
}

export function logicalSdkArtifactPath(layout, deliveryRoot, relativePath = '') {
  if (!layout) throw new TypeError('SDK 逻辑路径需要 OFSL 输出布局');
  const sdkRoot = resolve(layout.paths?.sdk ?? layout.sdk);
  const delivery = resolve(deliveryRoot);
  const relation = relative(sdkRoot, delivery);
  if (relation === '..' || relation.startsWith(`..${sep}`) || isAbsolute(relation)) {
    throw new Error(`SDK deliveryRoot 不在布局 sdk 根内：${delivery}`);
  }
  const suffix = relativePath.replaceAll('\\', '/');
  const logicalRoot = ['dist', 'sdk', relation.split(sep).filter(Boolean).join('/')]
    .filter(Boolean).join('/');
  return suffix ? `${logicalRoot}/${suffix}` : logicalRoot;
}

export function assertReleaseOutputLayoutMode(layout, { mode, candidateId } = {}) {
  if (!layout) throw new Error('当前 release readback 缺少 OPENFSN_OFSL_OUTPUT_LAYOUT 绑定');
  const paths = layout.paths ?? layout;
  if (paths.mode !== mode) throw new Error(`release layout mode 必须为 ${mode}`);
  if (candidateId !== undefined && paths.candidateId !== candidateId) {
    throw new Error('release layout candidateId 与 candidate manifest 不一致');
  }
  return layout;
}

function hasOutputRootArg(args) {
  return args.some((argument) => ['--output-root', '--out-dir'].includes(String(argument).split('=')[0]));
}

function hasLayoutArgs(args) {
  return args.some((argument) => ['--output-root', '--out-dir', '--mode', '--candidate-id'].includes(String(argument).split('=')[0]));
}

function sameFilesystemPath(left, right) {
  const normalize = (value) => resolve(value).replaceAll('\\', '/').replace(/\/$/u, '');
  const first = normalize(left);
  const second = normalize(right);
  return process.platform === 'win32'
    ? first.toLowerCase() === second.toLowerCase()
    : first === second;
}
