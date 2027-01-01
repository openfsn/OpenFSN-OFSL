#!/usr/bin/env node
// Header-Only C++ SDK 发射、40 KB 安全分片（.part-NNN.inl）与过期产物对账。
import { existsSync, readdirSync, unlinkSync } from 'node:fs';
import { basename, dirname, posix, relative, resolve, sep } from 'node:path';

import { assertSafeArtifactDirectory } from './artifact-directory-safety.mjs';
import { buildV2CppOwnerJsonSupport } from './emit-context-sdk-v2-canonical-support.mjs';
import { renderPlannedArtifact } from './expand-templates.mjs';

export const CPP_SDK_ARTIFACT_LIMIT_BYTES = 40_000;
export const CPP_SDK_HEADER_SHARD_BUDGET_BYTES = 34_000;

const CPP_SDK_HEADER_TEMPLATE = 'generator/templates/cpp_sdk/sdk.hpp.ejs';
const CPP_SDK_OWNER_HEADER_TEMPLATE = 'generator/templates/cpp_sdk/sdk-owner.hpp.ejs';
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

export function isCppSdkImplementationPlan() {
  return false;
}

export function renderCppSdkImplementationPlans() {
  return [];
}

export function renderCppSdkHeaderPlans(plan, context, failures = [], options = {}) {
  const parts = buildCppSdkOwnerHeaderParts(context, failures);
  if (failures.length > 0) return [];
  const aggregate = renderPlannedArtifact(plan, {
    ...context,
    cppSdkOwnerHeaderParts: parts,
    hasCppSdkOwnerHeaders: true,
  }, failures, options);
  if (!aggregate) return [];
  const limit = options.maxArtifactBytes ?? CPP_SDK_ARTIFACT_LIMIT_BYTES;
  const shardBudget = Math.min(CPP_SDK_HEADER_SHARD_BUDGET_BYTES, limit - 2048);
  const outputs = [aggregate];
  for (const part of parts) {
    const ownerPlan = {
      ...plan,
      templatePath: CPP_SDK_OWNER_HEADER_TEMPLATE,
      outputPath: resolve(dirname(plan.outputPath), part.relativePath),
      relativeOutputPath: joinRelative(dirname(plan.relativeOutputPath), part.relativePath),
    };
    const inlineChunks = buildOwnerCppInlineChunks(part);
    const fullInline = inlineChunks.join('\n\n');
    const single = renderPlannedArtifact(ownerPlan, {
      ...context,
      cppSdkOwnerHeaderPart: {
        ...part,
        hasInlineCode: fullInline.length > 0,
        cppInlineCode: fullInline,
        cppInlinePartIncludes: [],
      },
    }, failures, options);
    if (!single) continue;
    if (byteLength(single.text) <= shardBudget || inlineChunks.length === 0) {
      outputs.push(single);
      continue;
    }
    const inlPlans = buildOwnerInlineShardPlans(ownerPlan, part, inlineChunks, context.moduleName, shardBudget, failures);
    if (inlPlans.length === 0) continue;
    const shardedHeader = renderPlannedArtifact(ownerPlan, {
      ...context,
      cppSdkOwnerHeaderPart: {
        ...part,
        hasInlineCode: false,
        cppInlineCode: '',
        cppInlinePartIncludes: inlPlans.map((item) => basename(item.relativeOutputPath)),
      },
    }, failures, options);
    if (shardedHeader) outputs.push(shardedHeader, ...inlPlans);
  }
  return outputs;
}

export function buildCppSdkOwnerHeaderParts(context, failures = []) {
  if (context?.isV2 !== true) return [];
  const models = context.cppSdkDeclarationModels ?? [];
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
    const cppJsonSupportCode = buildV2CppOwnerJsonSupport(owner, context);
    const needsCppJson = ownerNeedsCppJsonHeader(owner, cppJsonSupportCode, context);
    return {
      ...owner,
      relativePath,
      includeSpecifier: relativePath,
      includeGuard: `OPENFSN_OFSL_${context.moduleName}_${pathParts.join('_')}_HPP`.toUpperCase(),
      cppJsonSupportCode,
      hasCppJsonSupport: cppJsonSupportCode.length > 0,
      needsCppJson,
      hasInlineCode: false,
      cppInlineCode: '',
      cppInlinePartIncludes: [],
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
  return parts.sort((left, right) => left.relativePath < right.relativePath ? -1 : left.relativePath > right.relativePath ? 1 : 0);
}

function ownerNeedsCppJsonHeader(owner, cppJsonSupportCode, context) {
  if (!context?.cppSdkNeedsJson) return false;
  if (cppJsonSupportCode.length > 0) return true;
  const usesJsonInFunctions = (owner.functions ?? []).some((fn) => (
    fn.cAbi?.returns?.abiKind === 'utf8_json'
    || fn.cAbi?.returns?.abiKind === 'union'
    || (fn.cAbi?.params ?? []).some((param) => param.abiKind === 'utf8_json' || param.abiKind === 'union')
    || Boolean(fn.operationModel?.metadataPayload)
  ));
  if (usesJsonInFunctions) return true;
  const hasJsonValueRef = (value) => typeof value === 'string' && value.includes('::openfsn::JsonValue');
  if (hasJsonValueRef(owner.aliasPublicTypes?.cpp_sdk)) return true;
  if ((owner.fields ?? []).some((field) => hasJsonValueRef(field.cppType))) return true;
  if ((owner.variants ?? []).some((variant) => (variant.fields ?? []).some((field) => hasJsonValueRef(field.cppType)))) return true;
  return (owner.resultModels ?? []).some((model) => (model.fields ?? []).some((field) => hasJsonValueRef(field.cppType)));
}

function buildOwnerCppInlineChunks(owner) {
  const chunks = [];
  if (owner.hasDispose) {
    chunks.push(`inline ${owner.className}::~${owner.className}() noexcept { dispose(); }`);
  }
  if (owner.resourceCompanion) {
    chunks.push(`inline void ${owner.className}::dispose() noexcept {
  if (handle_ == nullptr || !has_resource_companion_) return;
  (void)${owner.resourceCompanion.cleanup}(resource_owner_.data(), static_cast<uint64_t>(resource_owner_.size()),
      resource_companion_, static_cast<uint64_t>(sizeof(resource_companion_)));
  bindingMarkDestroyed();
}`);
  }
  if (owner.usesExternalResourceDestructor) {
    chunks.push(`inline ${owner.className}::~${owner.className}() noexcept {
  if (handle_ == nullptr || owner_tag_ == nullptr) return;
  const ofsn_status_t ofsl_status_ = ${owner.resourceDestroyCName}(handle_);
  if (ofsl_status_ == OFSN_OK) bindingMarkDestroyed();
}`);
  }
  for (const fn of owner.functions ?? []) {
    if (fn.isAsyncOperation === true && fn.operationSdkProjection?.cppSourceCode) {
      chunks.push(fn.operationSdkProjection.cppSourceCode.trimEnd());
    }
  }
  for (const fn of owner.functions ?? []) {
    const templateBody = fn.sdkSignatureModel.isDestroy
      ? (fn.cAbi?.sdk?.cppV2DisposeBody ?? '')
      : (fn.sdk?.cppBody ?? '');
    if (!templateBody) continue;
    const materialized = templateBody
      .replaceAll('__V2_RESULT_RETURN_TYPE__', fn.sdkSignatureModel.cppReturnType)
      .replaceAll('__V2_VALUE_TYPE__', fn.sdkSignatureModel.cppValueType)
      .replaceAll('__V2_OPTIONAL_ITEM_TYPE__', fn.sdkSignatureModel.cppOptionalItemType)
      .replaceAll('__V2_OWNER_CLASS__', owner.className)
      .replaceAll('__V2_METHOD__', fn.cppMethod)
      .replaceAll('__V2_PARAM_LIST__', fn.sdkSignatureModel.cppParamList);
    chunks.push(materialized.trimEnd());
  }
  return chunks;
}

function buildOwnerInlineShardPlans(ownerPlan, part, chunks, moduleName, budget, failures) {
  const dir = dirname(ownerPlan.outputPath);
  const relDir = dirname(ownerPlan.relativeOutputPath);
  const stem = basename(ownerPlan.relativeOutputPath, '.hpp');
  const wrap = (index, body) => [
    `// 由 OFSL Generator 自动生成的 ${moduleName} Header-Only C++ SDK ${part.owner} 实现分片 ${index}；请勿手改。`,
    `#ifndef ${part.includeGuard}`,
    `#error "请通过 ${stem}.hpp 包含此实现分片，禁止直接包含"`,
    '#endif',
    `namespace openfsn::${part.cppNamespace} {`,
    body,
    `} // namespace openfsn::${part.cppNamespace}`,
    '',
  ].join('\n');

  const groups = [];
  let current = [];
  for (const chunk of chunks) {
    const singleText = wrap(groups.length, chunk);
    if (byteLength(singleText) >= CPP_SDK_ARTIFACT_LIMIT_BYTES) {
      failures.push(`${ownerPlan.relativeOutputPath}: 单个 C++ SDK inline 方法体超过 ${CPP_SDK_ARTIFACT_LIMIT_BYTES} bytes`);
      return [];
    }
    const candidate = [...current, chunk].join('\n\n');
    if (current.length > 0 && byteLength(wrap(groups.length, candidate)) > budget) {
      groups.push(current.join('\n\n'));
      current = [chunk];
    } else {
      current.push(chunk);
    }
  }
  if (current.length > 0) groups.push(current.join('\n\n'));

  return groups.map((body, index) => {
    const filename = `${stem}.part-${String(index).padStart(3, '0')}.inl`;
    return {
      ...ownerPlan,
      outputPath: resolve(dir, filename),
      relativeOutputPath: joinRelative(relDir, filename),
      text: wrap(index, body),
    };
  });
}

function relativeCppHeaderSpecifier(sourcePath, targetPath) {
  return posix.relative(posix.dirname(sourcePath), targetPath);
}

export function validateCppSdkArtifactSizes(plans = [], failures = [], limit = CPP_SDK_ARTIFACT_LIMIT_BYTES) {
  for (const plan of plans) {
    if (typeof plan?.text !== 'string') continue;
    const path = String(plan.relativeOutputPath ?? '').replaceAll('\\', '/');
    if (!path.startsWith('dist/cpp_sdk/') || !/\.(?:cpp|hpp|inl|inc|json)$/u.test(path)) continue;
    const size = byteLength(plan.text);
    if (size >= limit) failures.push(`${plan.relativeOutputPath}: C++ SDK 产物 ${size} bytes，必须小于 ${limit}`);
  }
}

export function reconcileCppSdkArtifacts(plans = [], options = {}) {
  const root = resolve(options.root ?? process.cwd());
  const failures = options.failures ?? [];
  const check = options.check === true;
  reconcileCppSdkOwnerHeaders(plans, root, check, failures);
  reconcileLegacyCppSdkFiles(plans, root, check, failures);
}

function reconcileCppSdkOwnerHeaders(plans, root, check, failures) {
  const modules = new Map();
  for (const plan of plans.filter(isCppSdkOwnerArtifactPlan)) {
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
    if (!entry.isFile() || !/^[A-Z][A-Za-z0-9_]*(?:\.part-\d{3}\.inl|\.hpp)$/u.test(entry.name)) continue;
    const artifact = relative(ownersRoot, path).replaceAll('\\', '/');
    if (expected.has(artifact)) continue;
    if (!isInside(root, path)) {
      failures.push(`${path}: C++ owner header/inl 路径越界`);
    } else if (check) {
      failures.push(`${path}: C++ SDK 存在过期 owner header/inl`);
    } else {
      if (!assertSafeArtifactDirectory(root, dirname(path), failures, 'C++ SDK')) continue;
      unlinkSync(path);
    }
  }
}

function reconcileLegacyCppSdkFiles(plans, root, check, failures) {
  for (const plan of plans.filter(isCppSdkHeaderPlan)) {
    const surface = basename(plan.relativeOutputPath, '.hpp');
    const directory = dirname(plan.outputPath);
    if (!assertSafeArtifactDirectory(root, directory, failures, 'C++ SDK')) continue;
    if (!isInside(root, directory) || !existsSync(directory)) continue;
    const legacyPattern = cppSdkArtifactPattern(surface);
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isFile() || !legacyPattern.test(entry.name)) continue;
      const path = resolve(directory, entry.name);
      if (!isInside(directory, path)) {
        failures.push(`${plan.relativeOutputPath}: C++ SDK stale legacy part 路径越界`);
      } else if (check) {
        failures.push(`${plan.relativeOutputPath}: Header-Only C++ SDK 目录仍残留已淘汰的编译源文件：${entry.name}`);
      } else {
        unlinkSync(path);
      }
    }
  }
}

function isCppSdkOwnerArtifactPlan(plan = {}) {
  return plan.templatePath === CPP_SDK_OWNER_HEADER_TEMPLATE
    && /^dist[\\/]cpp_sdk[\\/][^\\/]+[\\/]owners[\\/].+\.(?:hpp|inl)$/u.test(plan.relativeOutputPath ?? '');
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

function isInside(root, target) {
  const relation = relative(resolve(root), resolve(target));
  return relation === '' || (relation !== '..' && !relation.startsWith(`..${sep}`));
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}
