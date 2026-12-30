#!/usr/bin/env node
// 大型 v2 C++ SDK 实现按显式 source manifest 分片，消费者不得从目录内容反推编译单元。
import { existsSync, lstatSync, readFileSync, readdirSync, unlinkSync } from 'node:fs';
import { basename, dirname, posix, relative, resolve, sep } from 'node:path';

import { assertSafeArtifactDirectory } from './artifact-directory-safety.mjs';
import { buildCppCallbackScopeFriendsByNamespace } from './emit-context-v2-projection.mjs';
import { renderPlannedArtifact } from './expand-templates.mjs';

export const CPP_SDK_ARTIFACT_LIMIT_BYTES = 40_000;
export const CPP_SDK_SOURCE_MANIFEST_FORMAT = 'ofsl.cpp-sdk-sources.v1';

const CPP_SDK_TEMPLATE = 'generator/templates/cpp_sdk/sdk.cpp.ejs';
const CPP_SDK_HEADER_TEMPLATE = 'generator/templates/cpp_sdk/sdk.hpp.ejs';
const CPP_SDK_OWNER_HEADER_TEMPLATE = 'generator/templates/cpp_sdk/sdk-owner.hpp.ejs';
const CPP_SDK_PATH = /^dist[\\/]cpp_sdk[\\/][^\\/]+[\\/](?<surface>[A-Z][A-Za-z0-9]*)\.cpp$/u;
const CPP_SDK_HEADER_PATH = /^dist[\\/]cpp_sdk[\\/][^\\/]+[\\/](?<surface>[A-Z][A-Za-z0-9]*)\.hpp$/u;
// filesystem 组合将 4 个单元合并到同一 include/ 目录，保留各自 unit 命名空间段以免同名 owner 头路径冲突。
const PRESERVE_UNIT_NAMESPACE_IN_OWNER_HEADERS = new Set([
  'filesystem_io',
  'filesystem_meta',
  'filesystem_watch',
  'filesystem_lock',
]);

export function isCppSdkHeaderPlan(plan = {}) {
  return plan.templatePath === CPP_SDK_HEADER_TEMPLATE && CPP_SDK_HEADER_PATH.test(plan.relativeOutputPath ?? '');
}

export function renderCppSdkHeaderPlans(plan, context, failures = [], options = {}) {
  const parts = buildCppSdkOwnerHeaderParts(context, failures);
  if (failures.length > 0) return [];
  const aggregate = renderPlannedArtifact(plan, {
    ...context,
    cppSdkOwnerHeaderParts: parts,
    hasCppSdkOwnerHeaders: context?.isV2 === true,
  }, failures, options);
  if (!aggregate || context?.isV2 !== true) return aggregate ? [aggregate] : [];
  const owners = [];
  for (const part of parts) {
    const ownerPlan = {
      ...plan,
      templatePath: CPP_SDK_OWNER_HEADER_TEMPLATE,
      outputPath: resolve(dirname(plan.outputPath), part.relativePath),
      relativeOutputPath: joinRelative(dirname(plan.relativeOutputPath), part.relativePath),
    };
    const rendered = renderPlannedArtifact(ownerPlan, {
      ...context,
      cppSdkOwnerHeaderPart: part,
    }, failures, options);
    if (rendered) owners.push(rendered);
  }
  return [aggregate, ...owners];
}

export function buildCppSdkOwnerHeaderParts(context, failures = []) {
  if (context?.isV2 !== true) return [];
  const models = context.cppSdkDeclarationModels ?? [];
  const callbackScopeFriendsByNamespace = buildCppCallbackScopeFriendsByNamespace(models);
  const paths = new Map();
  const parts = models.map((owner) => {
    const namespaceParts = owner.cppNamespace.split('::');
    if (namespaceParts[0] === context.moduleName && !PRESERVE_UNIT_NAMESPACE_IN_OWNER_HEADERS.has(context.moduleName)) {
      namespaceParts.shift();
    }
    const pathParts = [...namespaceParts, owner.className];
    if (pathParts.some((part) => !/^[A-Za-z_][A-Za-z0-9_]*$/u.test(part))) {
      failures.push(`${owner.owner}: C++ SDK 头路径段不是安全标识符`);
      return null;
    }
    const relativePath = `owners/${pathParts.join('/')}.hpp`;
    const key = relativePath.normalize('NFC').toLowerCase();
    const previous = paths.get(key);
    if (previous) failures.push(`${owner.owner}: C++ SDK 头路径与 ${previous} 存在大小写或 Unicode 规范等价冲突`);
    paths.set(key, owner.owner);
    return {
      ...owner,
      callbackScopeFriends: callbackScopeFriendsByNamespace.get(owner.cppNamespace) ?? [],
      relativePath,
      includeSpecifier: relativePath,
      includeGuard: `OPENFSN_OFSL_${context.moduleName}_${pathParts.join('_')}_HPP`.toUpperCase(),
      callbackScopeGuard: owner.callbackScopeGuard ?? `OPENFSN_OFSL_NS_${owner.cppNamespace}_CALLBACK_SCOPE_HPP`.replace(/[^A-Za-z0-9_]/gu, '_').toUpperCase(),
      cppPublicTypeIncludes: (context.cppPublicTypeIncludes ?? []).map((include) => {
        const localPath = /^"(\.\.\/[^"]+)"$/u.exec(include)?.[1];
        return localPath ? `"${relativeCppHeaderSpecifier(relativePath, localPath)}"` : include;
      }),
    };
  }).filter(Boolean);
  if (failures.length > 0) return [];
  const byOwner = new Map(parts.map((part) => [part.owner, part]));
  for (const part of parts) {
    part.dependencies = (part.cppTypeDependencies ?? []).map((owner) => {
      const dependency = byOwner.get(owner);
      if (!dependency) {
        failures.push(`${part.owner}: C++ owner 头依赖未纳入当前 SDK 计划：${owner}`);
        return null;
      }
      return {
        owner,
        includeSpecifier: relativeCppHeaderSpecifier(part.relativePath, dependency.relativePath),
      };
    }).filter(Boolean);
  }
  if (failures.length > 0) return [];
  for (const part of parts) part.declaresCallbackScope = true;
  return parts.sort((left, right) => left.relativePath < right.relativePath ? -1 : left.relativePath > right.relativePath ? 1 : 0);
}

function relativeCppHeaderSpecifier(sourcePath, targetPath) {
  return posix.relative(posix.dirname(sourcePath), targetPath);
}

export function isCppSdkImplementationPlan(plan = {}) {
  return plan.templatePath === CPP_SDK_TEMPLATE && CPP_SDK_PATH.test(plan.relativeOutputPath ?? '');
}

export function renderCppSdkImplementationPlans(plan, context, failures = [], options = {}) {
  const limit = options.maxArtifactBytes ?? CPP_SDK_ARTIFACT_LIMIT_BYTES;
  const rendered = renderPlannedArtifact(plan, context, failures, options);
  if (!rendered) return [];
  const surface = basename(plan.relativeOutputPath, '.cpp');
  if (context?.isV2 !== true) {
    if (byteLength(rendered.text) >= limit) failures.push(`${plan.relativeOutputPath}: legacy C++ SDK 实现超过40K，禁止隐式分片`);
    return failures.length === 0
      ? [rendered, buildManifestPlan(plan, context, surface, [basename(plan.relativeOutputPath)], [])]
      : [];
  }

  if (byteLength(rendered.text) < limit) {
    return [rendered, buildManifestPlan(plan, context, surface, [basename(plan.relativeOutputPath)], [])];
  }

  const supportPlans = buildSupportPlans(plan, context, surface, failures, { ...options, maxArtifactBytes: limit });
  const implementationParts = buildImplementationParts(plan, context, surface, failures, { ...options, maxArtifactBytes: limit });
  if (failures.length > 0 || supportPlans.length === 0 || implementationParts.length === 0) return [];
  const entry = renderPlannedArtifact(plan, {
    ...context,
    cppSdkDeclarationModels: [],
    cppV2SupportCode: '',
    cppSdkPrivateSupportInclude: '',
  }, failures, options);
  if (!entry || byteLength(entry.text) >= limit) {
    failures.push(`${plan.relativeOutputPath}: C++ SDK entry 必须小于 ${limit} bytes`);
    return [];
  }
  const sources = [basename(entry.relativeOutputPath), ...implementationParts.map((part) => basename(part.relativeOutputPath))];
  const privateSupport = supportPlans.map((part) => basename(part.relativeOutputPath));
  return [entry, ...implementationParts, ...supportPlans, buildManifestPlan(plan, context, surface, sources, privateSupport)];
}

export function validateCppSdkArtifactSizes(plans = [], failures = [], limit = CPP_SDK_ARTIFACT_LIMIT_BYTES) {
  for (const plan of plans) {
    if (typeof plan?.text !== 'string') continue;
    const path = String(plan.relativeOutputPath ?? '').replaceAll('\\', '/');
    if (!path.startsWith('dist/cpp_sdk/') || !/\.(?:cpp|hpp|inc|json)$/u.test(path)) continue;
    const size = byteLength(plan.text);
    if (size >= limit) failures.push(`${plan.relativeOutputPath}: v2 C++ SDK 产物 ${size} bytes，必须小于 ${limit}`);
  }
}

export function reconcileCppSdkArtifacts(plans = [], options = {}) {
  const root = resolve(options.root ?? process.cwd());
  const failures = options.failures ?? [];
  const check = options.check === true;
  reconcileCppSdkOwnerHeaders(plans, root, check, failures);
  for (const plan of plans.filter(isCppSdkSourceManifestPlan)) {
    let manifest;
    try {
      manifest = JSON.parse(plan.text);
    } catch (error) {
      failures.push(`${plan.relativeOutputPath}: C++ SDK source manifest 无法解析：${error.message}`);
      continue;
    }
    const directory = dirname(plan.outputPath);
    if (!assertSafeArtifactDirectory(root, directory, failures, 'C++ SDK')) continue;
    if (!isInside(root, directory) || !existsSync(directory)) continue;
    const expected = new Set([...manifest.sources, ...manifest.privateSupport, basename(plan.relativeOutputPath)]);
    const pattern = cppSdkArtifactPattern(manifest.surface);
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isFile() || !pattern.test(entry.name) || expected.has(entry.name)) continue;
      const path = resolve(directory, entry.name);
      if (!isInside(directory, path)) {
        failures.push(`${plan.relativeOutputPath}: C++ SDK stale part 路径越界`);
      } else if (check) {
        failures.push(`${plan.relativeOutputPath}: C++ SDK 存在过期或额外 part：${entry.name}`);
      } else {
        unlinkSync(path);
      }
    }
    readCppSdkSourceManifest(directory, { surface: manifest.surface, failures, checkExactSet: true });
  }
}

function reconcileCppSdkOwnerHeaders(plans, root, check, failures) {
  const modules = new Map();
  for (const plan of plans.filter(isCppSdkOwnerHeaderPlan)) {
    const segments = String(plan.relativeOutputPath).replaceAll('\\', '/').split('/');
    const ownersIndex = segments.indexOf('owners');
    if (ownersIndex < 1) continue;
    const physicalSegments = relative(root, resolve(plan.outputPath)).split(sep).filter(Boolean);
    const physicalOwnersIndex = physicalSegments.indexOf('owners');
    if (physicalOwnersIndex < 1) continue;
    const moduleRoot = resolve(root, ...physicalSegments.slice(0, physicalOwnersIndex));
    const ownersRoot = resolve(moduleRoot, 'owners');
    const expected = modules.get(ownersRoot) ?? new Set();
    expected.add(relative(ownersRoot, plan.outputPath).replaceAll('\\', '/'));
    modules.set(ownersRoot, expected);
  }
  for (const [ownersRoot, expected] of modules) {
    if (!assertSafeArtifactDirectory(root, ownersRoot, failures, 'C++ SDK')) continue;
    if (!isInside(root, ownersRoot) || !existsSync(ownersRoot)) continue;
    reconcileCppOwnerHeaderDirectory(ownersRoot, ownersRoot, expected, root, check, failures);
  }
}

function reconcileCppOwnerHeaderDirectory(directory, ownersRoot, expected, root, check, failures) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isSymbolicLink()) {
      failures.push(`${path}: C++ owner 头目录包含符号链接，拒绝清理`);
      continue;
    }
    if (entry.isDirectory()) {
      if (!assertSafeArtifactDirectory(root, path, failures, 'C++ SDK')) continue;
      reconcileCppOwnerHeaderDirectory(path, ownersRoot, expected, root, check, failures);
      continue;
    }
    if (!entry.isFile() || !/^[A-Z][A-Za-z0-9_]*\.hpp$/u.test(entry.name)) continue;
    const artifact = relative(ownersRoot, path).replaceAll('\\', '/');
    if (expected.has(artifact)) continue;
    if (!isInside(root, path)) {
      failures.push(`${path}: C++ owner header 路径越界`);
    } else if (check) {
      failures.push(`${path}: C++ SDK 存在过期 owner header`);
    } else {
      if (!assertSafeArtifactDirectory(root, dirname(path), failures, 'C++ SDK')) continue;
      unlinkSync(path);
    }
  }
}

function isCppSdkOwnerHeaderPlan(plan = {}) {
  return plan.templatePath === CPP_SDK_OWNER_HEADER_TEMPLATE
    && /^dist[\\/]cpp_sdk[\\/][^\\/]+[\\/]owners[\\/].+\.hpp$/u.test(plan.relativeOutputPath ?? '');
}

export function readCppSdkSourceManifest(directory, options = {}) {
  const failures = options.failures ?? [];
  const initialFailureCount = failures.length;
  const surface = options.surface;
  if (typeof surface !== 'string' || !/^[A-Z][A-Za-z0-9]*$/u.test(surface)) {
    failures.push(`${directory}: C++ SDK surface 非法或缺失`);
    return null;
  }
  const root = resolve(directory);
  const manifestPath = resolve(root, `${surface}.sources.json`);
  if (!existsSync(manifestPath)) {
    failures.push(`${manifestPath}: C++ SDK source manifest 缺失`);
    return null;
  }
  if (!isRegularFile(manifestPath) || lstatSync(manifestPath).size >= CPP_SDK_ARTIFACT_LIMIT_BYTES) {
    failures.push(`${manifestPath}: manifest 必须是小于40K的普通文件`);
    return null;
  }
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  } catch (error) {
    failures.push(`${manifestPath}: source manifest 无法解析：${error.message}`);
    return null;
  }
  if (manifest.format !== CPP_SDK_SOURCE_MANIFEST_FORMAT || manifest.surface !== surface
      || (options.moduleName !== undefined && manifest.module !== options.moduleName)
      || typeof manifest.module !== 'string' || !/^[a-z][a-z0-9_]*$/u.test(manifest.module)) {
    failures.push(`${manifestPath}: source manifest identity 无效`);
    return null;
  }
  if (!Array.isArray(manifest.sources) || manifest.sources.length === 0
      || manifest.sources[0] !== `${surface}.cpp` || !Array.isArray(manifest.privateSupport)) {
    failures.push(`${manifestPath}: sources/privateSupport 结构无效`);
    return null;
  }
  const sourcePattern = new RegExp(`^${escapeRegExp(surface)}(?:\\.part-\\d{3})?\\.cpp$`, 'u');
  const supportPattern = new RegExp(`^${escapeRegExp(surface)}\\.support(?:\\.hpp|\\.part-\\d{3}\\.inc)$`, 'u');
  const all = [...manifest.sources, ...manifest.privateSupport];
  if (new Set(all).size !== all.length
      || manifest.sources.some((name) => !sourcePattern.test(name))
      || manifest.privateSupport.some((name) => !supportPattern.test(name))) {
    failures.push(`${manifestPath}: source manifest 包含重复、越界或非 canonical 路径`);
    return null;
  }
  for (const name of all) {
    const path = resolve(root, name);
    if (!isInside(root, path) || !isRegularFile(path)) {
      failures.push(`${manifestPath}: manifest part 缺失或不是普通文件：${name}`);
      continue;
    }
    const size = lstatSync(path).size;
    if (size >= CPP_SDK_ARTIFACT_LIMIT_BYTES) failures.push(`${manifestPath}: manifest part 超过40K：${name}=${size}`);
  }
  if (options.checkExactSet !== false) {
    const expected = new Set([...all, `${surface}.sources.json`]);
    const pattern = cppSdkArtifactPattern(surface);
    const actual = readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isFile() && pattern.test(entry.name))
      .map((entry) => entry.name);
    for (const name of actual) if (!expected.has(name)) failures.push(`${manifestPath}: C++ SDK 存在过期或额外 part：${name}`);
  }
  return failures.length === initialFailureCount ? {
    ...manifest,
    directory: root,
    manifestPath,
    sourcePaths: manifest.sources.map((name) => resolve(root, name)),
    privateSupportPaths: manifest.privateSupport.map((name) => resolve(root, name)),
  } : null;
}

function buildSupportPlans(plan, context, surface, failures, options) {
  const limit = options.maxArtifactBytes;
  const fragments = splitUtf8ByLines(context.cppV2SupportCode, limit - 1024, failures, `${surface}.support`);
  if (fragments.length === 0) return [];
  const fragmentPlans = fragments.map((text, index) => derivedPlan(
    plan,
    `${surface}.support.part-${String(index).padStart(3, '0')}.inc`,
    `${text.trimEnd()}\n`,
  ));
  const umbrellaText = `#pragma once\n#include "${surface}.hpp"\n${fragmentPlans.map((part) => `#include "${basename(part.relativeOutputPath)}"`).join('\n')}\n`;
  const umbrella = derivedPlan(plan, `${surface}.support.hpp`, umbrellaText);
  if (byteLength(umbrella.text) >= limit) {
    failures.push(`${plan.relativeOutputPath}: C++ SDK support umbrella 超过 ${limit} bytes`);
    return [];
  }
  return [umbrella, ...fragmentPlans];
}

function buildImplementationParts(plan, context, surface, failures, options) {
  const owners = (context.cppSdkDeclarationModels ?? []).filter(ownerHasImplementation);
  const parts = [];
  for (const owner of owners) {
    const ownerParts = renderOwnerParts(plan, context, owner, surface, failures, options);
    for (const rendered of ownerParts) {
      const index = parts.length;
      parts.push({
        ...rendered,
        outputPath: resolve(dirname(plan.outputPath), `${surface}.part-${String(index).padStart(3, '0')}.cpp`),
        relativeOutputPath: joinRelative(dirname(plan.relativeOutputPath), `${surface}.part-${String(index).padStart(3, '0')}.cpp`),
      });
    }
  }
  return parts;
}

function renderOwnerParts(plan, context, owner, surface, failures, options) {
  const full = renderOwnerPlan(plan, context, owner, surface, failures, options);
  if (!full) return [];
  if (byteLength(full.text) < options.maxArtifactBytes) return [full];
  const parts = [];
  if (owner.usesExternalResourceDestructor || owner.resourceCompanion !== null) {
    const destructor = renderOwnerPlan(plan, context, { ...owner, functions: [] }, surface, failures, options);
    if (!destructor || byteLength(destructor.text) >= options.maxArtifactBytes) {
      failures.push(`${plan.relativeOutputPath}:${owner.owner}: external/companion resource destructor 超过40K`);
      return [];
    }
    parts.push(destructor);
  }
  for (const fn of owner.functions ?? []) {
    const single = renderOwnerPlan(plan, context, {
      ...owner,
      functions: [fn],
      resourceCompanion: null,
      hasDispose: fn.sdkSignatureModel?.isDestroy === true,
      usesExternalResourceDestructor: false,
    }, surface, failures, options);
    if (!single || byteLength(single.text) >= options.maxArtifactBytes) {
      failures.push(`${plan.relativeOutputPath}:${owner.owner}.${fn.name}: 单个 C++ SDK method/operation 超过40K`);
      return [];
    }
    parts.push(single);
  }
  return parts;
}

function renderOwnerPlan(plan, context, owner, surface, failures, options) {
  return renderPlannedArtifact(plan, {
    ...context,
    cppSdkDeclarationModels: [owner],
    cppV2SupportCode: '',
    cppSdkPrivateSupportInclude: `\n#include "${surface}.support.hpp"`,
  }, failures, options);
}

function ownerHasImplementation(owner) {
  return (owner.functions?.length ?? 0) > 0 || owner.hasDispose === true || owner.usesExternalResourceDestructor === true;
}

function splitUtf8ByLines(text, budget, failures, label) {
  if (typeof text !== 'string' || text.length === 0) return [];
  const lines = text.match(/[^\n]*\n|[^\n]+$/gu) ?? [];
  const groups = [];
  let current = '';
  for (const line of lines) {
    if (byteLength(line) >= budget) {
      failures.push(`${label}: 单行 support 超过分片预算`);
      return [];
    }
    if (current && byteLength(current + line) >= budget) {
      groups.push(current);
      current = '';
    }
    current += line;
  }
  if (current) groups.push(current);
  return groups;
}

function buildManifestPlan(plan, context, surface, sources, privateSupport) {
  const text = `${JSON.stringify({
    format: CPP_SDK_SOURCE_MANIFEST_FORMAT,
    module: context.moduleName,
    surface,
    sources,
    privateSupport,
  }, null, 2)}\n`;
  return derivedPlan(plan, `${surface}.sources.json`, text);
}

function derivedPlan(plan, filename, text) {
  return {
    ...plan,
    outputPath: resolve(dirname(plan.outputPath), filename),
    relativeOutputPath: joinRelative(dirname(plan.relativeOutputPath), filename),
    text,
  };
}

function isCppSdkSourceManifestPlan(plan) {
  return /\.sources\.json$/u.test(plan?.relativeOutputPath ?? '')
    && String(plan.relativeOutputPath).replaceAll('\\', '/').includes('/cpp_sdk/');
}

function cppSdkArtifactPattern(surface) {
  return new RegExp(`^${escapeRegExp(surface)}(?:\\.part-\\d{3}\\.cpp|\\.cpp|\\.support\\.hpp|\\.support\\.part-\\d{3}\\.inc|\\.sources\\.json)$`, 'u');
}

function joinRelative(directory, filename) {
  return directory === '.' ? filename : `${directory.replaceAll('\\', '/')}/${filename}`;
}

function byteLength(text) {
  return Buffer.byteLength(text ?? '', 'utf8');
}

function isRegularFile(path) {
  return existsSync(path) && lstatSync(path).isFile() && !lstatSync(path).isSymbolicLink();
}

function isInside(root, target) {
  const relation = relative(resolve(root), resolve(target));
  return relation === '' || (relation !== '..' && !relation.startsWith(`..${sep}`));
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}
