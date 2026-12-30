#!/usr/bin/env node
// OFSL 生态包自举构建脚本（RFC-0042 / Plan0051 P51-CD）：
// 严格仅使用 Node 内置模块（node:fs、node:path、node:url）与本仓 typescript Compiler API 在进程内编译，
// 零工作区包导入且零子进程调用，按 10 包无环 DAG 拓扑顺序输出至各包 dist/ 目录。

import { existsSync, lstatSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { PACKAGE_DAG_ORDER } from '../lib/package-dag.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const packagesRoot = resolve(repoRoot, 'packages');

// 复用 scripts/lib/package-dag.mjs 唯一 10 包无环 DAG 拓扑顺序，并保留原导出兼容既有调用方。
export { PACKAGE_DAG_ORDER };

const KNOWN_PACKAGES = new Set(PACKAGE_DAG_ORDER);

/**
 * 解析命令行参数，支持 --only <comma-list> 与 --check。
 */
export function parseCliArgs(argv) {
  const onlyList = [];
  let check = false;
  let help = false;

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--check') {
      check = true;
      continue;
    }
    if (token === '--help' || token === '-h') {
      help = true;
      continue;
    }
    if (token === '--only') {
      const next = argv[index + 1];
      if (!next || next.startsWith('--')) {
        throw new Error('--only 需要提供逗号分隔的包名列表');
      }
      index += 1;
      for (const item of next.split(',')) {
        const trimmed = item.trim();
        if (trimmed) onlyList.push(trimmed);
      }
      continue;
    }
    if (token.startsWith('--only=')) {
      const value = token.slice('--only='.length);
      for (const item of value.split(',')) {
        const trimmed = item.trim();
        if (trimmed) onlyList.push(trimmed);
      }
      continue;
    }
    throw new Error(`未知参数: ${token}`);
  }

  for (const name of onlyList) {
    if (!KNOWN_PACKAGES.has(name)) {
      throw new Error(`未知的 DAG 包名: ${name}（允许范围: ${PACKAGE_DAG_ORDER.join(', ')}）`);
    }
  }

  const targetSet = onlyList.length > 0 ? new Set(onlyList) : null;
  const targets = targetSet
    ? PACKAGE_DAG_ORDER.filter((name) => targetSet.has(name))
    : [...PACKAGE_DAG_ORDER];

  return { targets, check, help };
}

/**
 * 递归收集目录下所有普通文件的最新与最旧修改时间戳（毫秒）以及非空文件计数。
 */
function inspectDirectoryFiles(dirPath) {
  let fileCount = 0;
  let nonEmptyCount = 0;
  let minMtimeMs = Infinity;
  let maxMtimeMs = -Infinity;

  function walk(currentDir) {
    const entries = readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = join(currentDir, entry.name);
      const linkInfo = lstatSync(fullPath);
      if (linkInfo.isSymbolicLink()) {
        throw new Error(`拒绝访问符号链接或 Junction: ${fullPath}`);
      }
      if (entry.isDirectory()) {
        walk(fullPath);
        continue;
      }
      if (entry.isFile()) {
        const info = statSync(fullPath);
        fileCount += 1;
        if (info.size > 0) nonEmptyCount += 1;
        if (info.mtimeMs < minMtimeMs) minMtimeMs = info.mtimeMs;
        if (info.mtimeMs > maxMtimeMs) maxMtimeMs = info.mtimeMs;
      }
    }
  }

  walk(dirPath);
  return { fileCount, nonEmptyCount, minMtimeMs, maxMtimeMs };
}

/**
 * 校验目标包的 dist/ 是否存在、非空且不早于 src/ 最新修改时间。
 */
export function checkPackageDistFreshness(packageName) {
  const packageDir = resolve(packagesRoot, packageName);
  const srcDir = resolve(packageDir, 'src');
  const distDir = resolve(packageDir, 'dist');
  const tsconfigPath = resolve(packageDir, 'tsconfig.json');
  const baseTsconfigPath = resolve(repoRoot, 'tsconfig.packages.base.json');

  if (!existsSync(baseTsconfigPath)) {
    return `${packageName}: 缺少根 tsconfig.packages.base.json`;
  }
  if (!existsSync(tsconfigPath)) {
    return `${packageName}: 缺少 tsconfig.json`;
  }
  if (!existsSync(srcDir) || !statSync(srcDir).isDirectory()) {
    return `${packageName}: 缺少 src/ 目录`;
  }
  if (!existsSync(distDir) || !statSync(distDir).isDirectory()) {
    return `${packageName}: 缺少 dist/ 目录，请先运行 build-packages.mjs`;
  }

  const srcStats = inspectDirectoryFiles(srcDir);
  if (srcStats.fileCount === 0) {
    return `${packageName}: src/ 目录为空`;
  }

  const distStats = inspectDirectoryFiles(distDir);
  if (distStats.fileCount === 0 || distStats.nonEmptyCount === 0) {
    return `${packageName}: dist/ 目录为空`;
  }

  const tsconfigMtime = statSync(tsconfigPath).mtimeMs;
  const baseTsconfigMtime = statSync(baseTsconfigPath).mtimeMs;
  const requiredFloorMtime = Math.max(srcStats.maxMtimeMs, tsconfigMtime, baseTsconfigMtime);
  if (distStats.minMtimeMs < requiredFloorMtime) {
    return `${packageName}: dist/ 已过期（早于 src/、tsconfig.json 或 tsconfig.packages.base.json 最新修改时间）`;
  }

  return null;
}

/**
 * 格式化 TypeScript 诊断信息，用于 fail-fast 输出。
 */
function formatTsDiagnostics(diagnostics) {
  const host = {
    getCurrentDirectory: () => repoRoot,
    getCanonicalFileName: (fileName) => (ts.sys.useCaseSensitiveFileNames ? fileName : fileName.toLowerCase()),
    getNewLine: () => '\n',
  };
  return ts.formatDiagnostics(diagnostics, host).trim();
}

/**
 * 使用进程内 TypeScript Compiler API 清理并编译单个生态包。
 */
export function buildSinglePackage(packageName) {
  const packageDir = resolve(packagesRoot, packageName);
  const tsconfigPath = resolve(packageDir, 'tsconfig.json');
  const distDir = resolve(packageDir, 'dist');

  if (!existsSync(tsconfigPath)) {
    throw new Error(`${packageName}: 缺少 ${tsconfigPath}`);
  }

  // 编译前清理旧 dist/，杜绝残留陈旧产物。
  rmSync(distDir, { recursive: true, force: true });

  const readResult = ts.readConfigFile(tsconfigPath, ts.sys.readFile);
  if (readResult.error) {
    throw new Error(`${packageName}: 读取 tsconfig.json 失败\n${formatTsDiagnostics([readResult.error])}`);
  }

  const parsedConfig = ts.parseJsonConfigFileContent(
    readResult.config,
    ts.sys,
    packageDir,
    undefined,
    tsconfigPath,
  );
  if (parsedConfig.errors.length > 0) {
    throw new Error(`${packageName}: 解析 tsconfig.json 失败\n${formatTsDiagnostics(parsedConfig.errors)}`);
  }

  const host = ts.createCompilerHost(parsedConfig.options);
  const program = ts.createProgram({
    rootNames: parsedConfig.fileNames,
    options: parsedConfig.options,
    host,
  });

  const emitResult = program.emit();
  const allDiagnostics = ts.getPreEmitDiagnostics(program).concat(emitResult.diagnostics);

  if (allDiagnostics.length > 0 || emitResult.emitSkipped) {
    const details = allDiagnostics.length > 0
      ? formatTsDiagnostics(allDiagnostics)
      : 'TypeScript 跳过产物输出 (emitSkipped=true)';
    throw new Error(`${packageName}: TypeScript 编译失败\n${details}`);
  }

  return parsedConfig.fileNames.length;
}

/**
 * 主执行入口。
 */
export function main(argv = process.argv.slice(2)) {
  const { targets, check, help } = parseCliArgs(argv);
  if (help) {
    console.log([
      '用法: node scripts/tooling/build-packages.mjs [--only pkg1,pkg2] [--check]',
      `DAG 拓扑顺序: ${PACKAGE_DAG_ORDER.join(' -> ')}`,
    ].join('\n'));
    return;
  }

  if (check) {
    const failures = [];
    for (const packageName of targets) {
      const failure = checkPackageDistFreshness(packageName);
      if (failure) failures.push(failure);
    }
    if (failures.length > 0) {
      console.error(`[build-packages] dist 新鲜度校验失败:\n${failures.map((item) => `  - ${item}`).join('\n')}`);
      process.exit(1);
    }
    console.log(`[build-packages] check passed (${targets.length} packages)`);
    return;
  }

  const startedAt = Date.now();
  let totalFiles = 0;
  for (const packageName of targets) {
    const count = buildSinglePackage(packageName);
    totalFiles += count;
    console.log(`[build-packages] built ${packageName} (${count} source files)`);
  }
  console.log(`[build-packages] completed ${targets.length} packages (${totalFiles} files) in ${Date.now() - startedAt}ms`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    console.error(`[build-packages] ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
