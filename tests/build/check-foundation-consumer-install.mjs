#!/usr/bin/env node
// 基础包仓外安装 smoke：只从受管 tgz 安装 codegen-kit 与 consumer-kit，并在 offline 模式真实导入公开入口。
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { npmArtifactFileName, parseArtifactRoot, runShell as runCommand } from '../../scripts/sdk/sdk-packages.mjs';
import { findOfslPackage, loadOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan-loader.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const tempRoot = resolve(repoRoot, 'temp');

function main() {
  const args = process.argv.slice(2);
  const version = readArg('--version');
  if (!version) {
    fail('usage: node tests/build/check-foundation-consumer-install.mjs --version <semver>');
  }
  const artifacts = resolveFoundationConsumerArtifacts(version, args);
  for (const artifact of artifacts) {
    if (!existsSync(artifact)) fail(`缺少基础包产物：${artifact}`);
  }

  const workDir = resolve(tempRoot, `foundation-consumer-${process.pid}-${Date.now()}`);
  assertTempPath(workDir);
  mkdirSync(workDir, { recursive: true });
  try {
    writeFileSync(resolve(workDir, 'package.json'), `${JSON.stringify({
      name: 'ofsl-foundation-consumer-smoke',
      version: '1.0.0',
      private: true,
      type: 'module',
    }, null, 2)}\n`, 'utf8');
    runNpm([
      'install',
      '--offline',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--package-lock=false',
      ...artifacts,
    ], workDir);
    assertInstalledPackageIsolation(workDir);
    writeFileSync(resolve(workDir, 'smoke.mjs'), "const restricted=await import('@openfsn/codegen-kit/restricted-ts'); const consumer=await import('@openfsn/ofsl-consumer-kit'); const parsed=restricted.parseRestrictedTsSource({fileName:'smoke.ts',sourceText:'export interface Payload { text: string; }'}); const projected=restricted.createRestrictedTsCanonicalAstProjection({fileName:'smoke.ts',sourceText:'export type Count = int32;'}); const serialized=restricted.serializeRestrictedTsCanonicalAstProjection(projected.projection); if(!parsed.ok||!projected.ok||!serialized.includes('restricted-ts-canonical-ast-v1')||typeof consumer.loadConsumerManifest!=='function') process.exit(1); console.log(JSON.stringify({ok:true,diagnostics:parsed.diagnostics,version:restricted.restrictedTsCanonicalAstSchemaVersion}));\n", 'utf8');
    runNode(['smoke.mjs'], workDir);
    console.log(`[foundation:install-smoke] PASS version=${version} mode=offline-cache-assisted`);
  } finally {
    assertTempPath(workDir);
    rmSync(workDir, { recursive: true, force: true });
  }
}

export function resolveFoundationConsumerArtifacts(version, args = [], { rootDir = repoRoot, packagePlan = loadOfslPackagePlan({ rootDir }) } = {}) {
  if (packagePlan.suiteVersion !== version) throw new Error('独立安装 smoke 套件版本与 Source 包计划不一致');
  const artifactRoot = parseArtifactRoot(args, { rootDir });
  const codegen = JSON.parse(readFileSync(resolve(rootDir, 'packages', 'codegen-kit', 'package.json'), 'utf8'));
  const consumer = findOfslPackage(packagePlan, 'support:consumer-kit');
  return [
    resolve(artifactRoot, npmArtifactFileName(codegen.name, codegen.version)),
    resolve(artifactRoot, npmArtifactFileName(consumer.name, consumer.version)),
  ];
}

export function assertResolvedPathInside(resolvedPath, allowedRoot) {
  const normalizedPath = resolve(resolvedPath).toLowerCase();
  const normalizedRoot = resolve(allowedRoot).toLowerCase();
  if (!normalizedPath.startsWith(`${normalizedRoot}${sep}`)) {
    throw new Error(`安装包解析到 fresh consumer node_modules 之外：${resolvedPath}`);
  }
}

function assertInstalledPackageIsolation(workDir) {
  const nodeModulesRoot = realpathSync(resolve(workDir, 'node_modules'));
  const packageRoots = [
    realpathSync(resolve(nodeModulesRoot, '@openfsn', 'codegen-kit')),
    realpathSync(resolve(nodeModulesRoot, '@openfsn', 'ofsl-consumer-kit')),
  ];
  const forbiddenRoots = [repoRoot, dirname(repoRoot)]
    .flatMap((path) => [path, path.replaceAll('\\', '/')])
    .map((path) => path.toLowerCase());

  for (const packageRoot of packageRoots) {
    assertResolvedPathInside(packageRoot, nodeModulesRoot);
    for (const file of listFiles(packageRoot)) {
      const text = readFileSync(file, 'utf8').toLowerCase();
      const leakedRoot = forbiddenRoots.find((root) => text.includes(root));
      if (leakedRoot) {
        throw new Error(`安装包含工作区绝对路径泄漏：${file}`);
      }
    }
  }
}

function listFiles(root) {
  const files = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = resolve(root, entry.name);
    if (entry.isDirectory()) files.push(...listFiles(path));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

function readArg(name) {
  const args = process.argv.slice(2);
  const inline = args.find((arg) => arg.startsWith(`${name}=`));
  if (inline) return inline.slice(name.length + 1);
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : null;
}

function runNpm(args, cwd) {
  runCommand(['npm', ...args].map(quoteCommandArg).join(' '), cwd);
}

function runNode(args, cwd) {
  runCommand([process.execPath, ...args].map(quoteCommandArg).join(' '), cwd);
}

function quoteCommandArg(value) {
  const text = String(value);
  if (!/[\s"']/.test(text)) return text;
  if (text.includes('"')) fail(`命令参数包含不支持的双引号：${text}`);
  return `"${text}"`;
}

function assertTempPath(path) {
  const prefix = `${tempRoot}${sep}`.toLowerCase();
  if (!resolve(path).toLowerCase().startsWith(prefix)) {
    throw new Error(`拒绝操作 temp 根之外的路径：${path}`);
  }
}

function fail(message) {
  throw new Error(message);
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`[foundation:install-smoke] ${error.message}`);
    process.exit(1);
  }
}
