#!/usr/bin/env node
// 脚手架：为白名单模块生成 matrix.manifest.json 与空 smoke 向量。
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadModulesRegistry } from '../generator/load-sdk-targets.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const moduleName = process.argv[2];

if (!moduleName || moduleName.startsWith('-')) {
  console.error('用法: node scripts/matrix/init-module.mjs <module>');
  process.exit(1);
}

const profile = loadModulesRegistry().modules?.[moduleName];
if (!profile) {
  console.error(`未知 registry 模块: ${moduleName}`);
  process.exit(1);
}
if (!profile.matrix || !Array.isArray(profile.matrix.tier1) || !Array.isArray(profile.matrix.tier2)) {
  console.error(`modules.${moduleName}.matrix 配置不完整`);
  process.exit(1);
}

const moduleDir = resolve(repoRoot, 'tests/modules', moduleName);
if (existsSync(moduleDir)) {
  console.error(`目录已存在: ${moduleDir}`);
  process.exit(1);
}

const idlRel = `ofsl/idl/${moduleName}/${moduleName}.json`;
const idlPath = resolve(repoRoot, idlRel);
if (!existsSync(idlPath)) {
  console.error(`IDL 不存在，请先编译契约: ${idlRel}`);
  process.exit(1);
}

mkdirSync(resolve(moduleDir, 'vectors'), { recursive: true });

const manifest = {
  module: moduleName,
  idl: idlRel,
  tier1: [...profile.matrix.tier1],
  tier2: [...profile.matrix.tier2],
  suites: [...profile.matrix.suites],
  build: {},
};

writeFileSync(resolve(moduleDir, 'matrix.manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
writeFileSync(resolve(moduleDir, 'vectors/smoke.json'), '[]\n', 'utf8');
writeFileSync(
  resolve(moduleDir, 'check-matrix.mjs'),
  `// ${moduleName} 模块矩阵测试薄入口。
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runModuleMatrix } from '../../framework/matrix-runner.mjs';

const moduleDir = resolve(dirname(fileURLToPath(import.meta.url)));
await runModuleMatrix(moduleDir);
`,
  'utf8',
);

console.log(`已脚手架: tests/modules/${moduleName}/`);
console.log('下一步: 编辑 vectors/smoke.json，配置 manifest.build，运行 npm run test:matrix -- ' + moduleName);
