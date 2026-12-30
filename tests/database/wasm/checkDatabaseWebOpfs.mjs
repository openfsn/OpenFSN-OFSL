#!/usr/bin/env node
// database 模块正式 Web OPFS 浏览器发布门禁包装器：按显式参数定位完整 Web 组件槽并真实执行多浏览器 OPFS 套件。
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCommandResult } from '../../framework/run-command.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

function parseOption(argv, name) {
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === name && argv[i + 1]) return argv[i + 1];
    if (argv[i].startsWith(`${name}=`)) return argv[i].slice(name.length + 1);
  }
  return null;
}

function isCompleteWebComponentPackage(candidate) {
  return Boolean(candidate)
    && existsSync(resolve(candidate, 'package.json'))
    && existsSync(resolve(candidate, 'wasm/database.wasm'))
    && existsSync(resolve(candidate, 'wasm/sqlite3-opfs-async-proxy.js'))
    && existsSync(resolve(candidate, '../ofsl-runtime/package.json'))
    && existsSync(resolve(candidate, '../ofsl-runtime/js/index.js'));
}

function findWebComponentInRoot(rootPath) {
  const root = resolve(repoRoot, rootPath);
  const candidates = [
    resolve(root, 'openfsn_modules/openfsn/ofsl-database'),
    root,
  ];
  return candidates.find(isCompleteWebComponentPackage) ?? null;
}

function packEphemeralWebComponentSlot() {
  const slotRoot = mkRepoTempDir(repoRoot, ['database-web-opfs-slot'], 'run');
  const packEnv = { ...process.env };
  for (const key of [
    'OPENFSN_OFSL_OUTPUT_LAYOUT', 'OFSL_OUTPUT_MODE', 'OFSL_CANDIDATE_ID',
    'OFSL_OUTPUT_TARGET', 'OFSL_OUTPUT_ROOT', 'OPENFSN_OUTPUT_ROOT',
  ]) {
    delete packEnv[key];
  }
  const packResult = runCommandResult(
    process.execPath,
    ['scripts/sdk/pack.mjs', '--module', 'database', '--output-target', 'web', '--mode', 'development', '--output-root', slotRoot],
    { cwd: repoRoot, env: packEnv, windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
  );
  if (packResult.error || packResult.status !== 0) {
    cleanupRepoTempDir(repoRoot, slotRoot);
    throw new Error(`正式 Web 组件槽打包失败（exit=${packResult.status ?? 1}）：${packResult.stderr ?? packResult.stdout ?? ''}`);
  }
  const version = JSON.parse(readFileSync(resolve(repoRoot, 'openfsn.package.json'), 'utf8')).version;
  const packageRoot = resolve(slotRoot, 'dist', 'web', `dev-${version}`, 'openfsn_modules', 'openfsn', 'ofsl-database');
  if (!isCompleteWebComponentPackage(packageRoot)) {
    cleanupRepoTempDir(repoRoot, slotRoot);
    throw new Error(`新打包 Web 组件槽缺少必需资产：${packageRoot}`);
  }
  return { slotRoot, packageRoot };
}

function resolveTargetPackage(argv) {
  // 显式命令行参数始终优先于环境变量，禁止旧环境变量静默覆盖本轮目标。
  const explicitWebRoot = parseOption(argv, '--web-package-root');
  if (explicitWebRoot) {
    const found = findWebComponentInRoot(explicitWebRoot);
    if (!found) throw new Error(`--web-package-root 不是完整的 Web 组件槽：${explicitWebRoot}`);
    return { packageRoot: found, cleanupSlotRoot: null };
  }
  const deliveryRoot = parseOption(argv, '--delivery-root');
  if (deliveryRoot) {
    const found = findWebComponentInRoot(deliveryRoot);
    if (found) return { packageRoot: found, cleanupSlotRoot: null };
    const materializedWasm = resolve(repoRoot, deliveryRoot, 'modules/database/wasm/database.wasm');
    if (existsSync(materializedWasm)) {
      const packed = packEphemeralWebComponentSlot();
      return { packageRoot: packed.packageRoot, cleanupSlotRoot: packed.slotRoot };
    }
    throw new Error(`--delivery-root 既不是完整 Web 组件槽，也不是已物化的 database 交付目录：${deliveryRoot}`);
  }
  if (process.env.OFSL_DATABASE_OPFS_WEB_PACKAGE_ROOT) {
    const found = findWebComponentInRoot(process.env.OFSL_DATABASE_OPFS_WEB_PACKAGE_ROOT);
    if (!found) throw new Error(`OFSL_DATABASE_OPFS_WEB_PACKAGE_ROOT 不是完整的 Web 组件槽：${process.env.OFSL_DATABASE_OPFS_WEB_PACKAGE_ROOT}`);
    return { packageRoot: found, cleanupSlotRoot: null };
  }
  throw new Error('缺少 --web-package-root、--delivery-root 或 OFSL_DATABASE_OPFS_WEB_PACKAGE_ROOT');
}

const { packageRoot, cleanupSlotRoot } = resolveTargetPackage(process.argv.slice(2));
const evidenceRoot = process.env.OFSL_BROWSER_AUTHORIZATION_EVIDENCE_ROOT
  ? resolve(process.env.OFSL_BROWSER_AUTHORIZATION_EVIDENCE_ROOT)
  : resolve(repoRoot, 'temp', 'database-web-opfs-gate-evidence');
mkdirSync(evidenceRoot, { recursive: true });

try {
  const tests = [
    'tests/database/wasm/officialOpfsBrowser.test.mjs',
    'tests/database/wasm/officialOpfsG3Contention.test.mjs',
    'tests/database/wasm/officialOpfsG3QuotaMatrix.test.mjs',
  ];
  const result = runCommandResult(process.execPath, ['--test', ...tests], {
    cwd: repoRoot,
    env: {
      ...process.env,
      OFSL_DATABASE_OPFS_WEB_PACKAGE_ROOT: packageRoot,
      OFSL_BROWSER_AUTHORIZATION_EVIDENCE_ROOT: evidenceRoot,
    },
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  process.exitCode = result.error ? 1 : (result.status ?? 1);
} finally {
  if (cleanupSlotRoot) cleanupRepoTempDir(repoRoot, cleanupSlotRoot);
}
