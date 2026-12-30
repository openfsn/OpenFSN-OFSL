#!/usr/bin/env node
// 大型 v2 C ABI glue 必须按同一函数计划分片，避免交付文件大小突破仓库硬上限。
import { existsSync, readdirSync, unlinkSync } from 'node:fs';
import { basename, dirname, relative, resolve, sep } from 'node:path';

import { renderPlannedArtifact } from './expand-templates.mjs';

export const C_ABI_GLUE_PART_LIMIT_BYTES = 40_000;

const C_ABI_GLUE_TEMPLATE = 'generator/templates/cpp_core/c_api_glue.ejs';
const C_ABI_GLUE_PATH = /^dist[\\/]cpp[\\/][^\\/]+[\\/][^\\/]+_c_api\.cpp$/;
const C_ABI_GLUE_PART_PATH = /^(?<stem>.+_c_api)\.part-(?<index>\d{3})\.cpp$/;

export function isCAbiGluePlan(plan = {}) {
  return plan.templatePath === C_ABI_GLUE_TEMPLATE
    && C_ABI_GLUE_PATH.test(plan.relativeOutputPath ?? '');
}

export function renderCAbiGluePlans(plan, context, failures = [], options = {}) {
  const rendered = renderPlannedArtifact(plan, context, failures, options);
  if (!rendered || byteLength(rendered.text) < C_ABI_GLUE_PART_LIMIT_BYTES) return rendered ? [rendered] : [];
  if (context?.isV2 !== true) {
    failures.push(`legacy C ABI glue 超过40K，禁止隐式分片：${plan.relativeOutputPath}`);
    return [];
  }

  const functions = Array.isArray(context.functions) ? context.functions : [];
  const supportGroups = shardModuleSupport(plan, context, failures, options);
  const functionGroups = shardFunctions(plan, context, functions, failures, options);
  const renderedGroups = [...supportGroups, ...functionGroups];
  if (renderedGroups.length === 0 || failures.length > 0) return [];
  const parts = renderedGroups.map((part, index) => toPartPlan(plan, part, index));
  const aggregate = renderPlannedArtifact(plan, {
    ...context,
    functions: [],
    operationGlue: '',
    operationGlueSections: [],
    deferredOperationGlue: '',
    cppCanonicalJsonAdapter: emptyCanonicalJsonAdapter(),
    generatedCoreAnchorBindings: [],
    hasGeneratedCoreAnchorBindings: false,
    cAbiGlueEmitModuleSupport: false,
    cAbiGlueHasParts: true,
    cAbiGluePartIncludes: parts.map((part) => basename(part.relativeOutputPath)),
  }, failures, options);
  if (!aggregate || byteLength(aggregate.text) >= C_ABI_GLUE_PART_LIMIT_BYTES) {
    failures.push(`C ABI glue 聚合文件超过40K：${plan.relativeOutputPath}`);
    return [];
  }
  return [...parts, aggregate];
}

function shardModuleSupport(plan, context, failures, options) {
  const sections = moduleSupportSections(context);
  if (sections.length === 0) return [];
  const groups = [];
  let current = emptyModuleSupportState();
  let currentRendered = null;
  for (const section of sections) {
    const candidateState = mergeModuleSupportState(current, section);
    const candidate = renderModuleSupport(plan, context, candidateState, failures, options);
    if (!candidate) return [];
    if (byteLength(candidate.text) < C_ABI_GLUE_PART_LIMIT_BYTES) {
      current = candidateState;
      currentRendered = candidate;
      continue;
    }
    if (currentRendered) groups.push(currentRendered);
    current = mergeModuleSupportState(emptyModuleSupportState(), section);
    currentRendered = renderModuleSupport(plan, context, current, failures, options);
    if (!currentRendered || byteLength(currentRendered.text) >= C_ABI_GLUE_PART_LIMIT_BYTES) {
      failures.push(`单个 C ABI module support section 超过40K：${plan.relativeOutputPath}:${section.name}`);
      return [];
    }
  }
  if (currentRendered) groups.push(currentRendered);
  return groups;
}

function moduleSupportSections(context) {
  const sections = [];
  if ((context.generatedCoreAnchorBindings ?? []).length > 0) {
    sections.push({ name: 'generated-core-anchors', bindings: context.generatedCoreAnchorBindings });
  }
  const adapter = context.cppCanonicalJsonAdapter ?? emptyCanonicalJsonAdapter();
  for (const field of ['descriptors', 'aliases', 'lowering', 'bridges']) {
    const raw = adapter[field];
    if (!raw) continue;
    const blocks = raw.split(/\n\n+/u).filter(Boolean);
    if (blocks.length <= 1) {
      sections.push({ name: `canonical-json-${field}`, adapter: { [field]: raw } });
    } else {
      for (const [index, block] of blocks.entries()) {
        sections.push({ name: `canonical-json-${field}-${index}`, adapter: { [field]: block } });
      }
    }
  }
  const operationSections = Array.isArray(context.operationGlueSections) && context.operationGlueSections.length > 0
    ? context.operationGlueSections
    : context.operationGlue
      ? [{ name: 'operations', text: context.operationGlue }]
      : [];
  for (const section of operationSections) {
    sections.push({ name: `operation-${section.name ?? 'unnamed'}`, operationGlue: section.text });
  }
  const deferredOperationSections = Array.isArray(context.deferredOperationGlueSections)
    && context.deferredOperationGlueSections.length > 0
    ? context.deferredOperationGlueSections
    : context.deferredOperationGlue
      ? [{ name: 'operations', text: context.deferredOperationGlue }]
      : [];
  for (const section of deferredOperationSections) {
    sections.push({ name: `deferred-operation-${section.name ?? 'unnamed'}`, deferredOperationGlue: section.text });
  }
  return sections;
}

function emptyModuleSupportState() {
  return { bindings: [], adapter: emptyCanonicalJsonAdapter(), operationGlue: '', deferredOperationGlue: '' };
}

function mergeModuleSupportState(state, section) {
  const adapter = { ...state.adapter };
  for (const field of ['descriptors', 'aliases', 'lowering', 'bridges']) {
    if (section.adapter?.[field]) adapter[field] = [adapter[field], section.adapter[field]].filter(Boolean).join('\n\n');
  }
  adapter.active = ['descriptors', 'aliases', 'lowering', 'bridges'].some((field) => adapter[field]);
  return {
    bindings: [...state.bindings, ...(section.bindings ?? [])],
    adapter,
    operationGlue: [state.operationGlue, section.operationGlue].filter(Boolean).join('\n\n'),
    deferredOperationGlue: [state.deferredOperationGlue, section.deferredOperationGlue].filter(Boolean).join('\n\n'),
  };
}

function renderModuleSupport(plan, context, state, failures, options) {
  return renderPlannedArtifact(plan, {
    ...context,
    functions: [],
    operationGlue: state.operationGlue,
    operationGlueSections: [],
    deferredOperationGlue: state.deferredOperationGlue,
    cppCanonicalJsonAdapter: state.adapter,
    generatedCoreAnchorBindings: state.bindings,
    hasGeneratedCoreAnchorBindings: state.bindings.length !== 0,
    cAbiGlueEmitModuleSupport: true,
    cAbiGlueHasParts: false,
    cAbiGluePartIncludes: [],
  }, failures, options);
}

function emptyCanonicalJsonAdapter() {
  return { active: false, descriptors: '', aliases: '', lowering: '', bridges: '' };
}

export function reconcileCAbiGlueParts(plans, { root, check = false, failures = [] } = {}) {
  if (typeof root !== 'string' || root.length === 0) {
    failures.push('C ABI glue 分片清理需要非空 output root');
    return;
  }
  const expectedByDirectory = collectExpectedParts(plans);
  for (const { directory, stem, expected } of expectedByDirectory.values()) {
    const absoluteDirectory = resolve(directory);
    if (!isInside(root, absoluteDirectory) || !existsSync(absoluteDirectory)) continue;
    for (const name of readdirSync(absoluteDirectory)) {
      const match = C_ABI_GLUE_PART_PATH.exec(name);
      if (!match || match.groups.stem !== stem || expected.has(name)) continue;
      const path = resolve(absoluteDirectory, name);
      if (!isInside(absoluteDirectory, path)) {
        failures.push(`C ABI glue 分片路径越界：${name}`);
      } else if (check) {
        failures.push(`C ABI glue 存在过期分片：${toRelative(root, path)}`);
      } else {
        unlinkSync(path);
      }
    }
  }
}

function shardFunctions(plan, context, functions, failures, options) {
  const groups = [];
  let currentFunctions = [];
  let currentRendered = null;
  for (const fn of functions) {
    const candidateFunctions = [...currentFunctions, fn];
    const candidate = renderPlannedArtifact(plan, {
      ...context,
      functions: candidateFunctions,
      ...selectGeneratedCoreAnchorBindings(context, candidateFunctions),
      cAbiGlueEmitModuleSupport: false,
      cAbiGlueHasParts: false,
      cAbiGluePartIncludes: [],
    }, failures, options);
    if (!candidate) return [];
    if (byteLength(candidate.text) < C_ABI_GLUE_PART_LIMIT_BYTES) {
      currentFunctions = candidateFunctions;
      currentRendered = candidate;
      continue;
    }
    if (currentFunctions.length === 0) {
      failures.push(`单个 C ABI 函数超过40K：${plan.relativeOutputPath}:${fn.cAbi?.cName ?? fn.name ?? 'unknown'}`);
      return [];
    }
    groups.push(currentRendered);
    currentFunctions = [fn];
    currentRendered = renderPlannedArtifact(plan, {
      ...context,
      functions: currentFunctions,
      ...selectGeneratedCoreAnchorBindings(context, currentFunctions),
      cAbiGlueEmitModuleSupport: false,
      cAbiGlueHasParts: false,
      cAbiGluePartIncludes: [],
    }, failures, options);
    if (!currentRendered || byteLength(currentRendered.text) >= C_ABI_GLUE_PART_LIMIT_BYTES) {
      failures.push(`单个 C ABI 函数超过40K：${plan.relativeOutputPath}:${fn.cAbi?.cName ?? fn.name ?? 'unknown'}`);
      return [];
    }
  }
  if (currentRendered) groups.push(currentRendered);
  return groups;
}

function selectGeneratedCoreAnchorBindings(context, functions) {
  const names = new Set(functions.map((fn) => fn.name));
  const bindings = (context.generatedCoreAnchorBindings ?? [])
    .filter((binding) => names.has(binding.name));
  return {
    generatedCoreAnchorBindings: bindings,
    hasGeneratedCoreAnchorBindings: bindings.length !== 0,
  };
}

function toPartPlan(plan, rendered, index) {
  const filename = `${basename(plan.relativeOutputPath, '.cpp')}.part-${String(index).padStart(3, '0')}.cpp`;
  return {
    ...rendered,
    outputPath: resolve(dirname(plan.outputPath), filename),
    relativeOutputPath: resolveRelative(dirname(plan.relativeOutputPath), filename),
  };
}

function collectExpectedParts(plans) {
  const result = new Map();
  for (const plan of plans ?? []) {
    if (!isCAbiGluePlan(plan)) continue;
    const directory = dirname(plan.relativeOutputPath);
    const stem = basename(plan.relativeOutputPath, '.cpp');
    const key = `${directory}\u0000${stem}`;
    if (!result.has(key)) result.set(key, { directory: resolve(dirname(plan.outputPath)), stem, expected: new Set() });
  }
  for (const plan of plans ?? []) {
    const directory = dirname(plan.relativeOutputPath ?? '');
    const match = C_ABI_GLUE_PART_PATH.exec(basename(plan.relativeOutputPath ?? ''));
    if (!match) continue;
    const key = `${directory}\u0000${match.groups.stem}`;
    result.get(key)?.expected.add(basename(plan.relativeOutputPath));
  }
  return result;
}

function resolveRelative(directory, filename) {
  return directory === '.' ? filename : `${directory.replaceAll('\\', '/')}/${filename}`;
}

function byteLength(text) {
  return Buffer.byteLength(text ?? '', 'utf8');
}

function isInside(root, target) {
  const relation = relative(resolve(root), resolve(target));
  return relation === '' || (relation !== '..' && !relation.startsWith(`..${sep}`));
}

function toRelative(root, target) {
  return relative(resolve(root), resolve(target)).replaceAll('\\', '/');
}
