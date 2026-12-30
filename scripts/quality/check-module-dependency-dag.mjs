// @aiep ofsl-storage-plan-0001-overview#feature/core-real
// 全仓 C++ 模块内部源码级分层 DAG 依赖与防循环引用自动化门禁。
// 同时覆盖 "..." 与 <...> 包含、裸文件名 / -I 搜索路径解析、僵尸豁免检测与文件/模块双级环检测。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveModuleBinaryUnit } from '../generator/load-sdk-targets.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CONFIG_PATH = path.join(ROOT_DIR, 'config', 'module-dependency-dag.json');

function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out);
    } else if (/\.(h|hpp|c|cpp|inc)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function stripCppComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, '');
}

function resolveModuleOwner(relPath) {
  const m = relPath.match(/^cpp\/(core|pal|runtime|c_api)(?:\/([^/]+))?/);
  if (!m) return null;
  if (m[1] === 'runtime') return 'runtime';
  if (m[1] === 'c_api') return `c_api/${m[2] ?? ''}`;
  return `${m[1]}/${m[2]}`;
}

function detectCycles(adjacencyMap) {
  const state = new Map();
  const stack = [];
  const cycles = [];

  function dfs(node) {
    state.set(node, 1);
    stack.push(node);
    const neighbors = [...(adjacencyMap.get(node) ?? [])].sort();
    for (const next of neighbors) {
      const st = state.get(next) ?? 0;
      if (st === 1) {
        const idx = stack.indexOf(next);
        cycles.push([...stack.slice(idx), next]);
      } else if (st === 0 && adjacencyMap.has(next)) {
        dfs(next);
      }
    }
    stack.pop();
    state.set(node, 2);
  }

  for (const node of [...adjacencyMap.keys()].sort()) {
    if ((state.get(node) ?? 0) === 0) {
      dfs(node);
    }
  }
  return cycles;
}

function resolveIncludeTarget(relFile, rawInclude, allFilesSet, byBasename) {
  // 1. 优先按相对当前文件目录解析（必须命中真实存在文件，杜绝把不存在的裸文件名误判成同目录）。
  const relativeCandidate = path.posix.normalize(path.posix.join(path.posix.dirname(relFile), rawInclude));
  if (allFilesSet.has(relativeCandidate)) {
    return relativeCandidate;
  }

  // 2. 按 CMake 全局/常规 include 搜索目录解析（cpp/c_api、cpp/runtime、cpp/core、cpp/pal）。
  const cleanInclude = rawInclude.replace(/^\/+/, '');
  for (const prefix of ['cpp/c_api', 'cpp/runtime', 'cpp/core', 'cpp/pal', 'cpp']) {
    const candidate = path.posix.normalize(`${prefix}/${cleanInclude}`);
    if (allFilesSet.has(candidate)) {
      return candidate;
    }
  }

  // 3. 按 basename 精确索引解析（拦截 CMake target_include_directories 引入的跨模块裸文件名，如 "crypto_internal.h"）。
  const base = path.posix.basename(cleanInclude);
  const matches = byBasename.get(base) ?? [];
  if (matches.length === 1) {
    return matches[0];
  }
  if (matches.length > 1) {
    const suffixMatches = matches.filter((m) => m.endsWith(`/${cleanInclude}`));
    if (suffixMatches.length === 1) return suffixMatches[0];
  }
  return null;
}

function resolveUnitFromOwner(owner) {
  if (!owner || owner === 'runtime') return null;
  if (owner.startsWith('c_api/')) {
    const m = owner.match(/^c_api\/ofsn_([a-z][a-z0-9_]*)\.h$/);
    return m ? m[1] : null;
  }
  const m = owner.match(/^(?:core|pal)\/([a-z][a-z0-9_]*)$/);
  return m ? m[1] : null;
}

/**
 * 纯函数分析入口：供 CLI 门禁与负例单元测试共用。
 * @param {Map<string, string>} filesMap 仓库相对 POSIX 路径 -> 源码内容
 * @param {Record<string, any>} config DAG 配置对象
 * @param {{ modulesRegistry?: Record<string, any> }} [options]
 */
export function analyzeModuleDependencyDag(filesMap, config, options = {}) {
  const registryOptions = options.modulesRegistry ? { registry: options.modulesRegistry } : {};
  const layers = config.layers ?? {};
  const alwaysAllowed = new Set(config.alwaysAllowedTargets ?? []);
  const allowedEdgeMap = new Map();
  for (const edge of config.allowedModuleEdges ?? []) {
    allowedEdgeMap.set(`${edge.from}->${edge.to}`, edge);
  }
  const legacyEdgeHits = new Map(
    (config.frozenLegacyFileEdges ?? []).map((item) => [`${item.fromFile}->${item.toFile}`, 0])
  );
  const allowedPublicCApi = new Set(config.allowedPublicCApiIncludes ?? []);

  const allFilesSet = new Set(filesMap.keys());
  const byBasename = new Map();
  for (const relFile of allFilesSet) {
    const base = path.posix.basename(relFile);
    if (!byBasename.has(base)) byBasename.set(base, []);
    byBasename.get(base).push(relFile);
  }

  const fileGraph = new Map();
  const moduleGraph = new Map();
  const findings = [];
  let checkedEdges = 0;
  let checkedSameBinaryUnitEdges = 0;
  let checkedCrossBinaryUnitEdges = 0;

  for (const [relFile, rawContent] of [...filesMap.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const srcOwner = resolveModuleOwner(relFile);
    if (!srcOwner) continue;
    const srcUnit = resolveUnitFromOwner(srcOwner);
    const srcBinaryUnit = srcUnit ? resolveModuleBinaryUnit(srcUnit, registryOptions) : null;
    if (!fileGraph.has(relFile)) fileGraph.set(relFile, new Set());
    if (!srcOwner.startsWith('c_api/') && !moduleGraph.has(srcOwner)) {
      moduleGraph.set(srcOwner, new Set());
    }
    if (!srcOwner.startsWith('c_api/') && !(srcOwner in layers)) {
      findings.push(`未在 config/module-dependency-dag.json 登记层级的新目录：${srcOwner}（来源 ${relFile}）`);
    }

    const content = stripCppComments(rawContent);
    const isPublicCApi = relFile.startsWith('cpp/c_api/');

    for (const match of content.matchAll(/^\s*#\s*include\s*(?:"([^"]+)"|<([^>]+)>)/gm)) {
      const quoted = match[1];
      const angled = match[2];
      const rawInclude = quoted ?? angled;
      const resolvedRel = resolveIncludeTarget(relFile, rawInclude, allFilesSet, byBasename);

      if (resolvedRel) {
        fileGraph.get(relFile).add(resolvedRel);
      }

      if (isPublicCApi) {
        if (quoted !== undefined || resolvedRel !== null) {
          if (!allowedPublicCApi.has(path.posix.basename(rawInclude)) || rawInclude.includes('/')) {
            findings.push(`公开 C API 头禁止包含其他业务模块头：${relFile} -> ${quoted !== undefined ? `"${rawInclude}"` : `<${rawInclude}>`}`);
          }
        }
        continue;
      }

      if (!resolvedRel) continue;
      const dstOwner = resolveModuleOwner(resolvedRel);
      if (!dstOwner || dstOwner === srcOwner) continue;
      const dstUnit = resolveUnitFromOwner(dstOwner);
      const dstBinaryUnit = dstUnit ? resolveModuleBinaryUnit(dstUnit, registryOptions) : null;

      if (dstOwner.startsWith('c_api/')) {
        const expectedHeader = `c_api/ofsn_${srcOwner.replace(/^(core|pal)\//, '')}.h`;
        const fileEdgeKey = `${relFile}->${resolvedRel}`;
        if (dstOwner !== expectedHeader) {
          if (legacyEdgeHits.has(fileEdgeKey)) {
            legacyEdgeHits.set(fileEdgeKey, legacyEdgeHits.get(fileEdgeKey) + 1);
            continue;
          }
          if (srcBinaryUnit && dstBinaryUnit && srcBinaryUnit !== dstBinaryUnit) {
            findings.push(`禁止跨 binaryUnit 包含他人公开 C API 头（禁止跨 binaryUnit 传递句柄）：${relFile} (${srcOwner}, binaryUnit=${srcBinaryUnit}) -> ${resolvedRel} (binaryUnit=${dstBinaryUnit})`);
          } else {
            findings.push(`禁止跨模块包含他人公开 C API 头：${relFile} (${srcOwner}) -> ${resolvedRel}`);
          }
        }
        continue;
      }

      checkedEdges += 1;
      const sameBinaryUnit = Boolean(srcBinaryUnit && dstBinaryUnit && srcBinaryUnit === dstBinaryUnit);
      if (sameBinaryUnit) checkedSameBinaryUnitEdges += 1;
      else checkedCrossBinaryUnitEdges += 1;

      const fileEdgeKey = `${relFile}->${resolvedRel}`;
      if (legacyEdgeHits.has(fileEdgeKey)) {
        legacyEdgeHits.set(fileEdgeKey, legacyEdgeHits.get(fileEdgeKey) + 1);
        continue;
      }

      moduleGraph.get(srcOwner)?.add(dstOwner);
      const srcLayer = layers[srcOwner];
      const dstLayer = layers[dstOwner];
      const modEdgeKey = `${srcOwner}->${dstOwner}`;

      if (alwaysAllowed.has(dstOwner)) {
        if (typeof srcLayer === 'number' && typeof dstLayer === 'number' && srcLayer < dstLayer) {
          findings.push(`违反单向分层 DAG（禁止低层指向高层）：${relFile} [L${srcLayer}] -> ${resolvedRel} [L${dstLayer}]`);
        }
        continue;
      }

      const rule = allowedEdgeMap.get(modEdgeKey);
      if (!rule) {
        if (sameBinaryUnit) {
          if (config.allowSameBinaryUnitCollaboration === true) {
            continue;
          }
          findings.push(`同 binaryUnit 受控协作边未在 DAG 白名单登记：${relFile} (${srcOwner}, binaryUnit=${srcBinaryUnit}) -> ${resolvedRel} (${dstOwner})`);
          continue;
        }
        if (srcBinaryUnit && dstBinaryUnit) {
          findings.push(`跨 binaryUnit 未登记依赖（禁止跨 binaryUnit 句柄传递与未登记依赖）：${relFile} (${srcOwner}, binaryUnit=${srcBinaryUnit}) -> ${resolvedRel} (${dstOwner}, binaryUnit=${dstBinaryUnit})`);
          continue;
        }
        findings.push(`未在 DAG 白名单登记的跨模块依赖边：${relFile} (${srcOwner}) -> ${resolvedRel} (${dstOwner})`);
        continue;
      }
      if (typeof srcLayer === 'number' && typeof dstLayer === 'number' && srcLayer < dstLayer) {
        findings.push(`白名单边违反单向分层约束：${srcOwner}[L${srcLayer}] -> ${dstOwner}[L${dstLayer}]`);
      }
      if (Array.isArray(rule.allowedHeaders) && !rule.allowedHeaders.includes(resolvedRel)) {
        findings.push(`跨模块边超出受控共享头范围：${relFile} -> ${resolvedRel}（仅允许 ${rule.allowedHeaders.join(', ')}）`);
      }
    }
  }

  for (const [edgeKey, hits] of legacyEdgeHits.entries()) {
    if (hits === 0) {
      findings.push(`检测到未命中的僵尸历史豁免（frozenLegacyFileEdges 须清理）：${edgeKey}`);
    }
  }

  for (const cycle of detectCycles(fileGraph)) {
    findings.push(`检测到头文件循环引用（文件级环）：${cycle.join(' -> ')}`);
  }
  for (const cycle of detectCycles(moduleGraph)) {
    findings.push(`检测到跨模块循环依赖（模块级环）：${cycle.join(' -> ')}`);
  }

  return {
    scannedFiles: filesMap.size,
    checkedCrossModuleEdges: checkedEdges,
    checkedSameBinaryUnitEdges,
    checkedCrossBinaryUnitEdges,
    findings,
  };
}

export function checkModuleDependencyDag(rootDir = ROOT_DIR) {
  const config = JSON.parse(fs.readFileSync(path.join(rootDir, 'config', 'module-dependency-dag.json'), 'utf8'));
  const modulesRegistry = JSON.parse(fs.readFileSync(path.join(rootDir, 'ofsl', 'registry', 'modules.json'), 'utf8'));
  const cppFiles = [
    ...walkFiles(path.join(rootDir, 'cpp', 'core')),
    ...walkFiles(path.join(rootDir, 'cpp', 'pal')),
    ...walkFiles(path.join(rootDir, 'cpp', 'runtime')),
    ...walkFiles(path.join(rootDir, 'cpp', 'c_api')),
  ];
  const filesMap = new Map();
  for (const absFile of cppFiles) {
    const rel = path.relative(rootDir, absFile).replace(/\\/g, '/');
    filesMap.set(rel, fs.readFileSync(absFile, 'utf8'));
  }
  return analyzeModuleDependencyDag(filesMap, config, { modulesRegistry });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = checkModuleDependencyDag();
  if (result.findings.length > 0) {
    console.error(`[OFSL module DAG check] FAILED (${result.findings.length} finding(s)):`);
    for (const item of result.findings) {
      console.error(`  - ${item}`);
    }
    process.exit(1);
  }
  console.log(
    `[OFSL module DAG check] PASS (scannedFiles=${result.scannedFiles}, checkedCrossModuleEdges=${result.checkedCrossModuleEdges}, cycles=0)`
  );
}
