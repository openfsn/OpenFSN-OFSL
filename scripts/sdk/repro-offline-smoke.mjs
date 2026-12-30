#!/usr/bin/env node
// 专用离线验收重现脚本：清理目标目录并导出离线包，然后给出标准复现命令。
import { existsSync, rmSync } from 'node:fs';
import { parse, resolve } from 'node:path';
import { repoRoot, runShell } from './sdk-packages.mjs';
import { runExportOffline } from './export-offline-smoke.mjs';

const reproConfig = {
  smokeRoot: process.env.OFSL_SMOKE_ROOT || parse(repoRoot).root,
  smokeName: process.env.OFSL_SMOKE_NAME || 'OpenFSN-OFSL-SmokeTest',
};

const args = applyNpmConfig(parseArgs(process.argv.slice(2)), process.env);
const defaultTarget = resolve(smokeRootDrive(args), reproSmokeName(args));
const target = resolve(args.target ?? defaultTarget);
const packageLock = resolve(target, 'package-lock.json');
const localCacheDefault = resolve(target, '.npm-cache');
const offlineCache = resolve(args.offlineCache ?? localCacheDefault);
const registry = args.registry ?? 'http://127.0.0.1:9/';

try {
  await main();
} catch (error) {
  console.error(error?.stack ?? error);
  process.exitCode = 1;
}

async function main() {
  if (args.help) {
    printUsage();
    return;
  }

  if (args.skipInstall && !args.skipAcceptance) {
    throw new Error('skipInstall 为 true 时，skipAcceptance 不能为 false。若不执行安装，则无法直接运行 acceptance。');
  }

  process.env.NPM_CONFIG_CACHE = offlineCache;

  if (existsSync(target)) {
    rmSync(target, { recursive: true, force: true });
  }

  await runExportOffline(buildExportArgs(), {
    ...process.env,
    OFSL_SMOKE_ROOT: args.smokeRoot || reproConfig.smokeRoot,
    OFSL_SMOKE_NAME: reproSmokeName(args),
  });

  if (existsSync(packageLock)) {
    rmSync(packageLock, { force: true });
  }

  if (!args.skipInstall) {
    runNpm([
      'install',
      '--offline',
      '--no-audit',
      '--no-fund',
      '--ignore-scripts',
      '--userconfig',
      './.npmrc',
      '--registry',
      registry,
      '--cache',
      toPosixPath(offlineCache),
    ]);
  }
  if (!args.skipAcceptance) {
    runNpm(['run', 'acceptance']);
  }

  printReproGuide();
}

function printUsage() {
  console.log([
    '[OFSL smoke repro] Usage:',
    '  node scripts/sdk/repro-offline-smoke.mjs [--target <path>] [--skip-build] [--skip-install] [--skip-acceptance] [--registry <url>] [--offline-cache <path>] [--help]',
    '  或使用 --smoke-root 与 --smoke-name 控制默认目录（例如：--smoke-root <smoke-root> --smoke-name <smoke-name>）',
    '',
    `Default target: ${defaultTarget}`,
    `Default registry: ${registry}`,
    `Default cache dir: ${offlineCache}`,
    '',
    'Examples:',
    `  node scripts/sdk/repro-offline-smoke.mjs --target "<smoke-root>/<smoke-name>"`,
    `  node scripts/sdk/repro-offline-smoke.mjs --skip-build --smoke-root <smoke-root> --smoke-name <smoke-name>`,
  ].join('\n'));
}

function printReproGuide() {
  const posixTarget = toPosixPath(target);
  console.log('[OFSL smoke repro] 已导出离线消费项目，并清理了旧 lockfile。');
  console.log(`[OFSL smoke repro] 目标路径：${target}`);
  console.log(`[OFSL smoke repro] 可复现步骤：`);
  console.log(`cd "${posixTarget}"`);
  if (!args.skipInstall) {
    console.log(`npm install --offline --no-audit --no-fund --ignore-scripts --userconfig ./.npmrc --registry ${registry} --cache ${toPosixPath(offlineCache)}`);
  }
  if (!args.skipAcceptance) {
    console.log('npm run acceptance');
  }
  if (args.skipInstall && args.skipAcceptance) {
    console.log('[OFSL smoke repro] 已按 --skip-install 与 --skip-acceptance 设置，仅生成项目；若需验收，请手动执行安装与运行 acceptance。');
  }
}

function buildExportArgs() {
  const exportArgs = ['--target', `${toPosixPath(target)}`];
  if (args.skipBuild) {
    exportArgs.push('--skip-build');
  }
  return exportArgs;
}

function runNpm(npmArgs) {
  runShell(`npm ${npmArgs.map(quoteShellArg).join(' ')}`, target);
}

function quoteShellArg(value) {
  const text = String(value);
  if (/^[A-Za-z0-9_./:@\\-]+$/.test(text)) {
    return text;
  }
  return `"${text.replaceAll('"', '\\"')}"`;
}

function parseArgs(argv) {
  const result = {
    target: null,
    skipBuild: false,
    skipInstall: false,
    skipAcceptance: false,
    registry: null,
    offlineCache: null,
    smokeRoot: null,
    smokeName: null,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--target') {
      result.target = argv[++i];
    } else if (arg === '--registry') {
      result.registry = argv[++i];
    } else if (arg === '--smoke-root') {
      result.smokeRoot = argv[++i];
    } else if (arg === '--smoke-name') {
      result.smokeName = argv[++i];
    } else if (arg === '--offline-cache') {
      result.offlineCache = argv[++i];
    } else if (arg === '--skip-build') {
      result.skipBuild = true;
    } else if (arg === '--skip-install') {
      result.skipInstall = true;
    } else if (arg === '--skip-acceptance') {
      result.skipAcceptance = true;
    } else if (arg === '--help' || arg === '-h') {
      result.help = true;
    } else if (!arg.startsWith('-') && result.target === null) {
      result.target = arg;
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }
  return result;
}

function applyNpmConfig(parsedArgs, env) {
  return {
    ...parsedArgs,
    target: parsedArgs.target ?? env.npm_config_target ?? null,
    skipBuild: parsedArgs.skipBuild || isTruthyEnv(env.npm_config_skip_build),
    skipInstall: parsedArgs.skipInstall || isTruthyEnv(env.npm_config_skip_install),
    skipAcceptance: parsedArgs.skipAcceptance || isTruthyEnv(env.npm_config_skip_acceptance),
    registry: parsedArgs.registry ?? env.npm_config_registry ?? null,
    offlineCache: parsedArgs.offlineCache ?? env.npm_config_offline_cache ?? null,
    smokeRoot: parsedArgs.smokeRoot ?? env.npm_config_smoke_root ?? null,
    smokeName: parsedArgs.smokeName ?? env.npm_config_smoke_name ?? null,
  };
}

function isTruthyEnv(value) {
  return value === 'true' || value === '1';
}

function smokeRootDrive(parsedArgs) {
  if (parsedArgs.smokeRoot) {
    return normalizeDriveRoot(parsedArgs.smokeRoot);
  }
  return normalizeDriveRoot(reproConfig.smokeRoot);
}

function reproSmokeName(parsedArgs) {
  return parsedArgs.smokeName || reproConfig.smokeName;
}

function normalizeDriveRoot(raw) {
  const normalized = raw?.trim() ?? '';
  if (!normalized) {
    return parse(repoRoot).root;
  }
  const trimmed = normalized.replace(/[\\/]+$/g, '');
  if (/^[A-Za-z]:$/.test(trimmed)) {
    return `${trimmed}\\`;
  }
  return trimmed;
}

function toPosixPath(input) {
  return input.replaceAll('\\', '/');
}
