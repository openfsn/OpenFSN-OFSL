#!/usr/bin/env node
// SDK 打包前置：把构建所需的源镜像进各「自包含包」目录，使 pack 出的 tgz 离开仓库也能独立编译 / 加载。
// 单一职责：把 active TS SDK 的 WASM 文件与 JS glue 镜像进包；不跑 tsc、不打包。
// 论证：TypeScript 派生 JavaScript 仍通过 WASM 使用共享 Core，镜像清单由 sdk-packages 唯一维护。
import { cpSync, existsSync, lstatSync, mkdirSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { repoRoot, parseModuleFilter, parseOutputLayout, tsPackage } from './sdk-packages.mjs';
import { resolveGeneratorOutputPath } from '../generator/lib/output-path.mjs';
import { assertOwnedDirectoryTree, assertOwnedPath } from '../fs/assert-owned-path.mjs';
import { assertCandidateWritable, ensureOrdinaryCandidateOwner } from '../build/candidate-dirty-state.mjs';

main();

function main() {
  const args = process.argv.slice(2);
  assertSupportedCopyArgs(args);
  const layout = parseOutputLayout(args);
  assertCandidateWritable(layout);
  const moduleNames = parseModuleFilter(args);
  const copies = [];
  for (const moduleName of moduleNames) {
    copies.push(...packageCopies(tsPackage(moduleName, {
      rootDir: repoRoot,
      registryRoot: repoRoot,
      generatedRoot: layout.paths.generated,
    }), layout.paths.generated));
  }
  ensureOrdinaryCandidateOwner(layout);
  for (const copy of copies) copyPackageFile(copy);
  console.log('[OFSL sdk] 已镜像 active TS SDK 包所需 .wasm glue');
}

function assertSupportedCopyArgs(args) {
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--all-modules' || arg.startsWith('--module=')) continue;
    if (arg === '--module') {
      index += 1;
      continue;
    }
    if (['--output-root', '--mode', '--candidate-id', '--output-target'].includes(arg)) {
      index += 1;
      continue;
    }
    if (['--output-root=', '--mode=', '--candidate-id=', '--output-target='].some((prefix) => arg.startsWith(prefix))) continue;
    if (arg.startsWith('--')) throw new Error(`不支持的 SDK source-copy 参数：${arg}`);
  }
}

function packageCopies(pkg, generatedRoot) {
  return pkg.copies.map((spec) => {
    const source = resolveGeneratorOutputPath(repoRoot, spec.fromDir ?? spec.from, generatedRoot);
    const target = resolve(pkg.dir, spec.to);
    assertOwnedPath({ baseRoot: repoRoot, target: source, label: 'SDK 复制源' });
    assertOwnedPath({ baseRoot: repoRoot, target, label: 'SDK 复制目标' });
    assertExists(source, spec.fromDir ?? spec.from);
    assertOrdinaryCopyPath(source, Boolean(spec.fromDir));
    assertOrdinaryCopyPath(target, Boolean(spec.fromDir));
    if (spec.fromDir) {
      assertOwnedDirectoryTree({ baseRoot: repoRoot, target: source, label: 'SDK 复制源目录' });
      if (existsSync(target)) assertOwnedDirectoryTree({ baseRoot: repoRoot, target, label: 'SDK 复制目标目录' });
    }
    return { source, target, directory: Boolean(spec.fromDir) };
  });
}

function assertOrdinaryCopyPath(path, directory) {
  let current = repoRoot;
  const segments = relative(repoRoot, path).split(sep).filter(Boolean);
  for (const [index, segment] of segments.entries()) {
    current = resolve(current, segment);
    let stat;
    try { stat = lstatSync(current); } catch (error) {
      if (error.code === 'ENOENT') return;
      throw error;
    }
    if (stat.isSymbolicLink()) throw new Error(`SDK 复制路径不得经过 symlink/Junction：${current}`);
    if (index < segments.length - 1 ? !stat.isDirectory() : directory ? !stat.isDirectory() : !stat.isFile()) {
      throw new Error(`SDK 复制路径类型非法：${current}`);
    }
  }
}

function copyPackageFile({ source, target, directory }) {
  mkdirSync(directory ? target : dirname(target), { recursive: true });
  cpSync(source, target, directory ? { recursive: true } : undefined);
}

// 源缺失即 fail-fast：拷贝清单依赖 emit / build:wasm 等前置已产出对应文件，缺失说明流水线步骤缺漏。
function assertExists(absolutePath, relativeLabel) {
  if (!existsSync(absolutePath)) {
    throw new Error(`待拷贝源不存在：${relativeLabel}（请先运行 emit:generator 与 build:wasm 产出前置制品）`);
  }
}
