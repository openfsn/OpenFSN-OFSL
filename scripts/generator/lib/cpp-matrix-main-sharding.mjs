#!/usr/bin/env node
// 大型 v2 C++ MatrixMain 按正式方法模型分片，仍由已登记 MatrixMain 模板渲染。
import { existsSync, readdirSync, unlinkSync } from 'node:fs';
import { basename, dirname, relative, resolve } from 'node:path';

import { assertSafeArtifactDirectory } from './artifact-directory-safety.mjs';
import { renderPlannedArtifact } from './expand-templates.mjs';

export const CPP_MATRIX_MAIN_PART_LIMIT_BYTES = 40_000;

const CPP_MATRIX_MAIN_TEMPLATE = 'generator/templates/cpp_sdk/MatrixMain.cpp.ejs';
const CPP_MATRIX_MAIN_PATH = /^dist[\\/]cpp_sdk[\\/][^\\/]+[\\/]MatrixMain\.cpp$/u;
const CPP_MATRIX_MAIN_PART_PATTERN = /^MatrixMain\.(?:part|normalizer-part)-\d{3}\.inc$/u;

export function isCppMatrixMainPlan(plan = {}) {
  return plan.templatePath === CPP_MATRIX_MAIN_TEMPLATE
    && CPP_MATRIX_MAIN_PATH.test(plan.relativeOutputPath ?? '');
}

export function renderCppMatrixMainPlans(plan, context, failures = [], options = {}) {
  const initialFailureCount = failures.length;
  const rendered = renderPlannedArtifact(plan, context, failures, options);
  if (!rendered || failures.length > initialFailureCount) return [];
  if (byteLength(rendered.text) < CPP_MATRIX_MAIN_PART_LIMIT_BYTES) return [rendered];
  if (context?.isV2 !== true) {
    failures.push(`${plan.relativeOutputPath}: legacy C++ MatrixMain 超过40K，禁止隐式分片`);
    return [];
  }

  const matrixModel = context.cppMatrixMain ?? {};
  const methods = Array.isArray(matrixModel.methods) ? matrixModel.methods : [];
  const normalizerModels = Array.isArray(matrixModel.normalizerModels) ? matrixModel.normalizerModels : [];
  if (typeof matrixModel.normalizerFunctions === 'string'
      && matrixModel.normalizerFunctions.length > 0 && normalizerModels.length === 0) {
    failures.push(`${plan.relativeOutputPath}: C++ MatrixMain normalizer 模型缺失，无法按函数边界分片`);
    return [];
  }
  if (methods.length === 0 && normalizerModels.length === 0) {
    failures.push(`${plan.relativeOutputPath}: C++ MatrixMain 非方法内容超过 ${CPP_MATRIX_MAIN_PART_LIMIT_BYTES} bytes，无法分片`);
    return [];
  }

  const dispatchParts = [];
  let currentMethods = [];
  let currentRendered = null;
  for (const method of methods) {
    const candidateMethods = [...currentMethods, method];
    const candidate = renderMatrixPart(plan, context, candidateMethods, dispatchParts.length, failures, options);
    if (!candidate || failures.length > initialFailureCount) return [];
    if (byteLength(candidate.text) < CPP_MATRIX_MAIN_PART_LIMIT_BYTES) {
      currentMethods = candidateMethods;
      currentRendered = candidate;
      continue;
    }
    if (currentRendered) dispatchParts.push(currentRendered);
    currentMethods = [method];
    currentRendered = renderMatrixPart(plan, context, currentMethods, dispatchParts.length, failures, options);
    if (!currentRendered || failures.length > initialFailureCount) return [];
    if (byteLength(currentRendered.text) >= CPP_MATRIX_MAIN_PART_LIMIT_BYTES) {
      failures.push(`${plan.relativeOutputPath}:${method.methodLiteral}: 单个 C++ MatrixMain dispatch method 超过 ${CPP_MATRIX_MAIN_PART_LIMIT_BYTES} bytes`);
      return [];
    }
  }
  if (currentRendered) dispatchParts.push(currentRendered);
  if (dispatchParts.length > 999) {
    failures.push(`${plan.relativeOutputPath}: C++ MatrixMain dispatch 分片数无效：${dispatchParts.length}`);
    return [];
  }

  const normalizerParts = [];
  let currentNormalizers = [];
  let currentNormalizerRendered = null;
  for (const normalizer of normalizerModels) {
    const candidateNormalizers = [...currentNormalizers, normalizer];
    const candidate = renderMatrixNormalizerPart(plan, context, candidateNormalizers, normalizerParts.length, failures, options);
    if (!candidate || failures.length > initialFailureCount) return [];
    if (byteLength(candidate.text) < CPP_MATRIX_MAIN_PART_LIMIT_BYTES) {
      currentNormalizers = candidateNormalizers;
      currentNormalizerRendered = candidate;
      continue;
    }
    if (currentNormalizerRendered) normalizerParts.push(currentNormalizerRendered);
    currentNormalizers = [normalizer];
    currentNormalizerRendered = renderMatrixNormalizerPart(plan, context, currentNormalizers, normalizerParts.length, failures, options);
    if (!currentNormalizerRendered || failures.length > initialFailureCount) return [];
    if (byteLength(currentNormalizerRendered.text) >= CPP_MATRIX_MAIN_PART_LIMIT_BYTES) {
      failures.push(`${plan.relativeOutputPath}:tag${normalizer.name}: 单个 C++ MatrixMain normalizer function 超过 ${CPP_MATRIX_MAIN_PART_LIMIT_BYTES} bytes`);
      return [];
    }
  }
  if (currentNormalizerRendered) normalizerParts.push(currentNormalizerRendered);
  if (normalizerParts.length > 999) {
    failures.push(`${plan.relativeOutputPath}: C++ MatrixMain normalizer 分片数无效：${normalizerParts.length}`);
    return [];
  }

  const normalizerPartIncludes = normalizerParts.map((part) => basename(part.relativeOutputPath));
  const partIncludes = dispatchParts.map((part) => basename(part.relativeOutputPath));
  const aggregate = renderPlannedArtifact({
    ...plan,
    templateContext: {
      ...plan.templateContext,
      cppMatrixMain: {
        ...matrixModel,
        shardMode: 'aggregate',
        normalizerFunctions: '',
        normalizerPartIncludes,
        partIncludes,
        partSymbols: dispatchParts.map((part, index) => `dispatchPart${String(index).padStart(3, '0')}`),
        methods: [],
      },
    },
  }, context, failures, options);
  if (!aggregate || failures.length > initialFailureCount) return [];
  if (byteLength(aggregate.text) >= CPP_MATRIX_MAIN_PART_LIMIT_BYTES) {
    failures.push(`${plan.relativeOutputPath}: C++ MatrixMain aggregate（normalizer 与 dispatch 分片引用）超过 ${CPP_MATRIX_MAIN_PART_LIMIT_BYTES} bytes`);
    return [];
  }
  return [aggregate, ...normalizerParts, ...dispatchParts];
}

function renderMatrixPart(plan, context, methods, index, failures, options) {
  const partName = `MatrixMain.part-${String(index).padStart(3, '0')}.inc`;
  const relativeOutputPath = `${dirname(plan.relativeOutputPath).replaceAll('\\', '/')}/${partName}`;
  return renderPlannedArtifact({
    ...plan,
    outputPath: resolve(dirname(plan.outputPath), partName),
    relativeOutputPath,
    templateContext: {
      ...plan.templateContext,
      cppMatrixMain: {
        ...context.cppMatrixMain,
        shardMode: 'part',
        partSymbol: `dispatchPart${String(index).padStart(3, '0')}`,
        partIncludes: [],
        normalizerPartIncludes: [],
        normalizerFunctions: '',
        methods,
      },
    },
  }, context, failures, options);
}

function renderMatrixNormalizerPart(plan, context, normalizerModels, index, failures, options) {
  const declarationsByName = new Map((context.cppMatrixMain?.normalizerModels ?? [])
    .map((model) => [model.name, model.declaration]));
  const dependencyNames = new Set(normalizerModels.flatMap((model) => model.dependencies ?? []));
  const declarations = [...dependencyNames].sort().map((name) => declarationsByName.get(name));
  if (declarations.some((declaration) => typeof declaration !== 'string' || declaration.length === 0)) {
    failures.push(`${plan.relativeOutputPath}: C++ MatrixMain normalizer 引用了未建模的函数`);
    return null;
  }
  const definitions = normalizerModels.map((model) => model.definition);
  if (definitions.some((definition) => typeof definition !== 'string' || definition.length === 0)) {
    failures.push(`${plan.relativeOutputPath}: C++ MatrixMain normalizer 函数模型无效`);
    return null;
  }
  const normalizerFunctions = declarations.length > 0
    ? `${declarations.join('\n')}\n\n${definitions.join('\n\n')}`
    : definitions.join('\n\n');
  const partName = `MatrixMain.normalizer-part-${String(index).padStart(3, '0')}.inc`;
  const relativeOutputPath = `${dirname(plan.relativeOutputPath).replaceAll('\\', '/')}/${partName}`;
  return renderPlannedArtifact({
    ...plan,
    outputPath: resolve(dirname(plan.outputPath), partName),
    relativeOutputPath,
    templateContext: {
      ...plan.templateContext,
      cppMatrixMain: {
        ...context.cppMatrixMain,
        shardMode: 'normalizer-part',
        normalizerFunctions,
        normalizerModels,
        partIncludes: [],
        normalizerPartIncludes: [],
        methods: [],
      },
    },
  }, context, failures, options);
}

export function reconcileCppMatrixMainArtifacts(plans = [], options = {}) {
  const root = resolve(options.root ?? process.cwd());
  const failures = options.failures ?? [];
  const check = options.check === true;
  const mainPlans = plans.filter(isCppMatrixMainPlan);
  for (const plan of mainPlans) {
    const directory = dirname(plan.outputPath);
    if (!assertSafeArtifactDirectory(root, directory, failures, 'C++ MatrixMain')) continue;
    if (!isInside(root, directory) || !existsSync(directory)) continue;
    const expected = new Set(plans
      .filter((candidate) => candidate.templatePath === CPP_MATRIX_MAIN_TEMPLATE
        && dirname(candidate.outputPath) === directory
        && CPP_MATRIX_MAIN_PART_PATTERN.test(basename(candidate.relativeOutputPath ?? '')))
      .map((candidate) => basename(candidate.relativeOutputPath)));
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (!CPP_MATRIX_MAIN_PART_PATTERN.test(entry.name) || expected.has(entry.name)) continue;
      const path = resolve(directory, entry.name);
      if (entry.isSymbolicLink()) {
        failures.push(`${path}: C++ MatrixMain stale part 是符号链接，拒绝清理`);
      } else if (!entry.isFile() || !isInside(root, path)) {
        failures.push(`${path}: C++ MatrixMain stale part 路径无效`);
      } else if (check) {
        failures.push(`${plan.relativeOutputPath}: C++ MatrixMain 存在过期 part：${entry.name}`);
      } else {
        unlinkSync(path);
      }
    }
  }
}

function byteLength(text) {
  return Buffer.byteLength(text, 'utf8');
}

function isInside(root, target) {
  const relation = relative(resolve(root), resolve(target));
  return relation !== '..' && !relation.startsWith('..\\') && !relation.startsWith('../');
}
