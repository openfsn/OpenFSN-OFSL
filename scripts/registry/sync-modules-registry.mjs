#!/usr/bin/env node
// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2e-six-dim-declarations
// 模块注册表分片 SSOT 同步工具：确定性合并 ofsl/registry/modules/*.json 生成 ofsl/registry/modules.json。
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { repoRoot } from '../lib/ofsl-contract-utils.mjs';

const SHARD_ORDER = Object.freeze([
  'meta.json',
  'ofstd.json',
  'crypto.json',
  'filesystem.json',
  'network.json',
  'platform.json',
  'standalone.json',
  'compositions.json',
]);
const MAX_SHARD_BYTES = 25 * 1024;

export function buildMergedModulesRegistry(rootDir = repoRoot) {
  const shardDir = resolve(rootDir, 'ofsl/registry/modules');
  if (!existsSync(shardDir)) {
    throw new Error(`缺少模块分片目录：${shardDir}`);
  }
  const actualFiles = readdirSync(shardDir).filter((name) => name.endsWith('.json')).sort();
  const expectedFiles = [...SHARD_ORDER].sort();
  if (JSON.stringify(actualFiles) !== JSON.stringify(expectedFiles)) {
    throw new Error(`分片文件清单不匹配：actual=${actualFiles.join(',')} expected=${expectedFiles.join(',')}`);
  }

  let meta = null;
  const modules = {};
  const sdkCompositions = {};

  for (const fileName of SHARD_ORDER) {
    const filePath = resolve(shardDir, fileName);
    const sizeBytes = statSync(filePath).size;
    if (sizeBytes > MAX_SHARD_BYTES) {
      throw new Error(`分片 ${fileName} 超出 25 KB 上限：${sizeBytes} B`);
    }
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
    if (fileName === 'meta.json') {
      meta = parsed;
      continue;
    }
    if (parsed.modules) {
      for (const [unitId, unitSpec] of Object.entries(parsed.modules)) {
        if (Object.hasOwn(modules, unitId)) {
          throw new Error(`分片 ${fileName} 重复声明单元：${unitId}`);
        }
        modules[unitId] = unitSpec;
      }
    }
    if (parsed.sdkCompositions) {
      for (const [compId, compSpec] of Object.entries(parsed.sdkCompositions)) {
        if (Object.hasOwn(sdkCompositions, compId)) {
          throw new Error(`分片 ${fileName} 重复声明组合：${compId}`);
        }
        sdkCompositions[compId] = compSpec;
      }
    }
  }

  if (!meta) {
    throw new Error('缺少 meta.json 分片');
  }

  const merged = {
    $schema: meta.$schema,
    contractVersion: meta.contractVersion,
    activeProfiles: meta.activeProfiles,
    modules,
    familyValueShapes: meta.familyValueShapes,
    familyValueBindings: meta.familyValueBindings,
    sdkCompositions,
  };
  return `${JSON.stringify(merged, null, 2)}\n`;
}

export function syncModulesRegistry({ mode = 'check', rootDir = repoRoot } = {}) {
  const expectedText = buildMergedModulesRegistry(rootDir);
  const targetPath = resolve(rootDir, 'ofsl/registry/modules.json');
  const currentText = existsSync(targetPath) ? readFileSync(targetPath, 'utf8') : '';
  const inSync = currentText === expectedText;

  if (mode === 'check') {
    if (!inSync) {
      throw new Error('ofsl/registry/modules.json 与 ofsl/registry/modules/*.json 分片不一致，请运行 npm run sync:modules-registry');
    }
    return { inSync: true, targetPath, unitCount: Object.keys(JSON.parse(expectedText).modules).length };
  }

  if (!inSync) {
    writeFileSync(targetPath, expectedText, 'utf8');
  }
  return { inSync: true, updated: !inSync, targetPath, unitCount: Object.keys(JSON.parse(expectedText).modules).length };
}

function main() {
  const args = process.argv.slice(2);
  const hasWrite = args.includes('--write');
  const hasCheck = args.includes('--check');
  const unknown = args.filter((arg) => arg !== '--write' && arg !== '--check');
  if (unknown.length > 0 || (hasWrite && hasCheck)) {
    console.error(`用法：node scripts/registry/sync-modules-registry.mjs [--write | --check]`);
    process.exit(1);
  }
  const mode = hasWrite ? 'write' : 'check';
  const result = syncModulesRegistry({ mode });
  console.log(`[OFSL modules registry] ${mode} PASS (${result.unitCount} units)`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
