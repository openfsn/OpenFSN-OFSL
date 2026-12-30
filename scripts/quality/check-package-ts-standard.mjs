#!/usr/bin/env node
// OFSL 包级 TypeScript 工程标准与 DAG 静态门禁（RFC-0042 / Plan0051 P51-CD）：
// 仅使用 node:fs、node:path、node:url 与纯 Schema 校验工具，不引入外部进程模块。
// 校验内容：
//   1. 根 package.json workspaces 显式列举全部 10 个本仓包（拒绝通配符与 packages/docs）；
//   2. 每包均具备 src/**/*.ts、零手写 src/**/*.js/.mjs/.cjs、存在 tsconfig.json、license 为 Apache-2.0；
//   3. 每包 openfsn 元数据通过 package-metadata.v1.schema.json；exports/bin/main/types 不得指向 ./src/；
//   4. 每份 src/**/*.ts 文件字节数 <= 40,960 B；
//   5. 10 包间依赖与源码导入严格遵循 Layer A -> Layer B -> Layer C 无环 DAG。

import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  assertNoFailures,
  validateJsonAgainstSchema,
} from '../lib/ofsl-contract-utils.mjs';
import { PACKAGE_DAG_LAYERS } from '../lib/package-dag.mjs';

const defaultRepoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** 单文件大小上限：40 KB（40,960 B）。 */
export const MAX_TS_SOURCE_BYTES = 40_960;

/** 复用 scripts/lib/package-dag.mjs 唯一 10 包无环 DAG 分层真源，并保留原导出兼容既有调用方。 */
export { PACKAGE_DAG_LAYERS };

const EXPECTED_WORKSPACES = PACKAGE_DAG_LAYERS.map((entry) => entry.dir);
const PACKAGE_BY_NAME = new Map(PACKAGE_DAG_LAYERS.map((entry) => [entry.name, entry]));
const DISALLOWED_SOURCE_JS_EXTS = ['.js', '.mjs', '.cjs', '.jsx'];

/**
 * 读取并解析 JSON 文件；读取失败时返回 null 并记录诊断。
 */
function readJsonSafe(filePath, label, failures) {
  let info;
  try {
    info = lstatSync(filePath);
  } catch {
    failures.push(`${label}: 缺少文件`);
    return null;
  }
  if (info.isSymbolicLink() || !info.isFile()) {
    failures.push(`${label}: 必须是普通文件且禁止符号链接或 Junction`);
    return null;
  }
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (error) {
    failures.push(`${label}: JSON 解析失败（${error instanceof Error ? error.message : String(error)}）`);
    return null;
  }
}

/**
 * 校验根 package.json 的 workspaces 是否显式且精确列举全部 10 个本仓包。
 */
function validateRootWorkspaces(rootPkg, failures) {
  if (!rootPkg || typeof rootPkg !== 'object' || Array.isArray(rootPkg)) {
    return;
  }
  const workspaces = rootPkg.workspaces;
  if (!Array.isArray(workspaces)) {
    failures.push('package.json.workspaces: 必须是显式数组，禁止对象或缺失');
    return;
  }

  const seen = new Set();
  for (const rawEntry of workspaces) {
    if (typeof rawEntry !== 'string' || rawEntry.trim() === '') {
      failures.push(`package.json.workspaces: 包含无效条目 ${JSON.stringify(rawEntry)}`);
      continue;
    }
    const entry = rawEntry.replaceAll('\\', '/').replace(/\/+$/u, '');
    if (entry.includes('*') || entry.includes('?') || entry.includes('[')) {
      failures.push(`package.json.workspaces: 禁止使用通配符（${rawEntry}）`);
    }
    if (entry === 'packages/docs' || entry.startsWith('packages/docs/')) {
      failures.push(`package.json.workspaces: 严禁包含外部文档 Junction packages/docs（${rawEntry}）`);
    }
    if (seen.has(entry)) {
      failures.push(`package.json.workspaces: 存在重复条目 ${entry}`);
    }
    seen.add(entry);
  }

  for (const expected of EXPECTED_WORKSPACES) {
    if (!seen.has(expected)) {
      failures.push(`package.json.workspaces: 缺少必需的本仓包 ${expected}`);
    }
  }
  for (const actual of seen) {
    if (!EXPECTED_WORKSPACES.includes(actual)) {
      failures.push(`package.json.workspaces: 包含未备案包路径 ${actual}`);
    }
  }
}

/**
 * 递归收集对象/数组中的全部字符串叶子路径，校验其是否违规指向 ./src/。
 */
function checkExportLeafTargets(value, fieldLabel, failures) {
  if (typeof value === 'string') {
    const normalized = value.replaceAll('\\', '/');
    if (normalized === './src' || normalized.startsWith('./src/') || normalized === 'src' || normalized.startsWith('src/')) {
      failures.push(`${fieldLabel}: 禁止直接指向 ./src/ 源码目录（${value}），必须指向 ./dist/`);
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => checkExportLeafTargets(item, `${fieldLabel}[${index}]`, failures));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      checkExportLeafTargets(child, `${fieldLabel}.${key}`, failures);
    }
  }
}

/**
 * 递归遍历包内 src/ 目录，禁止符号链接与手写 JS，收集 .ts 文件及字节大小。
 */
function scanPackageSrcTree(packageDir, dirLabel, failures) {
  const srcDir = resolve(packageDir, 'src');
  let srcStat;
  try {
    srcStat = lstatSync(srcDir);
  } catch {
    failures.push(`${dirLabel}/src: 缺少 src/ 目录`);
    return [];
  }
  if (srcStat.isSymbolicLink() || !srcStat.isDirectory()) {
    failures.push(`${dirLabel}/src: 必须是普通目录且禁止符号链接或 Junction`);
    return [];
  }

  const tsFiles = [];
  function walk(currentDir) {
    const entries = readdirSync(currentDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const fullPath = join(currentDir, entry.name);
      const relPath = relative(packageDir, fullPath).split(sep).join('/');
      const info = lstatSync(fullPath);
      if (info.isSymbolicLink()) {
        failures.push(`${dirLabel}/${relPath}: 禁止符号链接或 Junction`);
        continue;
      }
      if (info.isDirectory()) {
        walk(fullPath);
        continue;
      }
      if (!info.isFile()) {
        failures.push(`${dirLabel}/${relPath}: 必须是普通文件`);
        continue;
      }
      if (DISALLOWED_SOURCE_JS_EXTS.some((ext) => entry.name.endsWith(ext))) {
        failures.push(`${dirLabel}/${relPath}: src/ 下禁止存在手写 JS 文件`);
        continue;
      }
      if (entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
        if (info.size > MAX_TS_SOURCE_BYTES) {
          failures.push(`${dirLabel}/${relPath}: 文件体积 ${info.size} B 超过上限 ${MAX_TS_SOURCE_BYTES} B`);
        }
        tsFiles.push({ fullPath, relPath });
      }
    }
  }
  walk(srcDir);
  if (tsFiles.length === 0) {
    failures.push(`${dirLabel}/src: 至少需要包含一个 .ts 源文件`);
  }
  return tsFiles;
}

/**
 * 从 TypeScript 源码文本中提取所有 @openfsn/* 包名引用（含子路径归一化为包名）。
 */
function extractOpenfsnImports(sourceText) {
  const names = new Set();
  const patterns = [
    /\b(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"](@openfsn\/[a-z0-9-]+)(?:\/[^'"]*)?['"]/gu,
    /\bimport\s*\(\s*['"](@openfsn\/[a-z0-9-]+)(?:\/[^'"]*)?['"]\s*\)/gu,
  ];
  for (const pattern of patterns) {
    for (const match of sourceText.matchAll(pattern)) {
      names.add(match[1]);
    }
  }
  return names;
}

/**
 * 校验包间依赖矩阵：禁止跨层逆向/同层依赖，并做显式 DFS 环检测。
 */
function validatePackageDag(edgesByPkg, failures) {
  for (const [fromName, targets] of edgesByPkg.entries()) {
    const fromMeta = PACKAGE_BY_NAME.get(fromName);
    if (!fromMeta) continue;
    for (const targetName of targets) {
      if (targetName === fromName) {
        failures.push(`${fromMeta.dir}: 禁止自引用依赖 ${targetName}`);
        continue;
      }
      const targetMeta = PACKAGE_BY_NAME.get(targetName);
      if (!targetMeta) continue;
      if (targetMeta.layer >= fromMeta.layer) {
        failures.push(
          `${fromMeta.dir} (${fromMeta.layerName}) 禁止依赖同层或高层包 ${targetName} (${targetMeta.layerName})`,
        );
      }
    }
  }

  // DFS 显式环路检测（三色标记：0=未访问, 1=访问中, 2=已完成）
  const state = new Map();
  const stack = [];
  function visit(node) {
    state.set(node, 1);
    stack.push(node);
    for (const next of edgesByPkg.get(node) ?? []) {
      const nextState = state.get(next) ?? 0;
      if (nextState === 1) {
        const cycleStart = stack.indexOf(next);
        const cyclePath = [...stack.slice(cycleStart), next].join(' -> ');
        failures.push(`检测到包间循环依赖: ${cyclePath}`);
      } else if (nextState === 0) {
        visit(next);
      }
    }
    stack.pop();
    state.set(node, 2);
  }
  for (const entry of PACKAGE_DAG_LAYERS) {
    if ((state.get(entry.name) ?? 0) === 0) {
      visit(entry.name);
    }
  }
}

/**
 * 执行全量 OFSL TS 生态包工程标准与 DAG 静态检查。
 *
 * @param {{ sourceRoot?: string, schema?: object }} [options]
 * @returns {{ valid: boolean, packageCount: number, checkedTsFiles: number, failures: string[] }}
 */
export function checkPackageTsStandard(options = {}) {
  const sourceRoot = resolve(options.sourceRoot ?? defaultRepoRoot);
  const failures = [];

  const schemaPath = resolve(sourceRoot, 'ofsl/schema/package-metadata.v1.schema.json');
  const fallbackSchemaPath = resolve(defaultRepoRoot, 'ofsl/schema/package-metadata.v1.schema.json');
  const schema = options.schema ?? readJsonSafe(
    existsSync(schemaPath) ? schemaPath : fallbackSchemaPath,
    'ofsl/schema/package-metadata.v1.schema.json',
    failures,
  );

  const rootPkg = readJsonSafe(resolve(sourceRoot, 'package.json'), 'package.json', failures);
  validateRootWorkspaces(rootPkg, failures);

  const edgesByPkg = new Map(PACKAGE_DAG_LAYERS.map((entry) => [entry.name, new Set()]));
  let checkedTsFiles = 0;

  for (const pkgMeta of PACKAGE_DAG_LAYERS) {
    const pkgDir = resolve(sourceRoot, pkgMeta.dir);
    let dirStat;
    try {
      dirStat = lstatSync(pkgDir);
    } catch {
      failures.push(`${pkgMeta.dir}: 缺少包目录`);
      continue;
    }
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
      failures.push(`${pkgMeta.dir}: 必须是普通目录且禁止符号链接或 Junction`);
      continue;
    }

    const tsconfig = readJsonSafe(resolve(pkgDir, 'tsconfig.json'), `${pkgMeta.dir}/tsconfig.json`, failures);
    if (tsconfig !== null && (typeof tsconfig !== 'object' || Array.isArray(tsconfig))) {
      failures.push(`${pkgMeta.dir}/tsconfig.json: 必须是 JSON 对象`);
    }

    const pkgJson = readJsonSafe(resolve(pkgDir, 'package.json'), `${pkgMeta.dir}/package.json`, failures);
    if (pkgJson !== null) {
      if (pkgJson.name !== pkgMeta.name) {
        failures.push(`${pkgMeta.dir}/package.json.name: 期望 ${pkgMeta.name}，实际 ${String(pkgJson.name)}`);
      }
      if (pkgJson.license !== 'Apache-2.0') {
        failures.push(`${pkgMeta.dir}/package.json.license: 必须为 "Apache-2.0"，实际为 ${JSON.stringify(pkgJson.license)}`);
      }
      if (schema) {
        if (!pkgJson.openfsn || typeof pkgJson.openfsn !== 'object' || Array.isArray(pkgJson.openfsn)) {
          failures.push(`${pkgMeta.dir}/package.json.openfsn: 缺少必需的 OpenFSN 元数据对象`);
        } else {
          for (const schemaError of validateJsonAgainstSchema(pkgJson.openfsn, schema)) {
            failures.push(`${pkgMeta.dir}/package.json.openfsn${schemaError.replace(/^\$/u, '')}`);
          }
        }
      }
      if (pkgJson.exports !== undefined) {
        checkExportLeafTargets(pkgJson.exports, `${pkgMeta.dir}/package.json.exports`, failures);
      }
      for (const field of ['main', 'types', 'bin']) {
        if (pkgJson[field] !== undefined) {
          checkExportLeafTargets(pkgJson[field], `${pkgMeta.dir}/package.json.${field}`, failures);
        }
      }
      for (const depField of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
        const deps = pkgJson[depField];
        if (deps && typeof deps === 'object' && !Array.isArray(deps)) {
          for (const depName of Object.keys(deps)) {
            if (PACKAGE_BY_NAME.has(depName)) {
              edgesByPkg.get(pkgMeta.name).add(depName);
            }
          }
        }
      }
    }

    const tsFiles = scanPackageSrcTree(pkgDir, pkgMeta.dir, failures);
    checkedTsFiles += tsFiles.length;
    for (const { fullPath } of tsFiles) {
      const sourceText = readFileSync(fullPath, 'utf8');
      for (const importedPkg of extractOpenfsnImports(sourceText)) {
        if (PACKAGE_BY_NAME.has(importedPkg)) {
          edgesByPkg.get(pkgMeta.name).add(importedPkg);
        }
      }
    }
  }

  validatePackageDag(edgesByPkg, failures);

  return {
    valid: failures.length === 0,
    packageCount: PACKAGE_DAG_LAYERS.length,
    checkedTsFiles,
    failures,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = checkPackageTsStandard();
  assertNoFailures(
    result.failures,
    `TS 生态包工程标准门禁：已校验 ${result.packageCount} 个包（${result.checkedTsFiles} 个 .ts 源文件），workspaces、元数据、导出、体积与 DAG 全部通过`,
  );
}
