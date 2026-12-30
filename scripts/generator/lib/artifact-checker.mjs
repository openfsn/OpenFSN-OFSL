#!/usr/bin/env node
// 产物一致性与写入：check 模式比对文件内容；非 check 模式写入产物。
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
} from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { checkGeneratedArtifacts } from '@openfsn/codegen-kit';
import { resolveGeneratorOutputPath } from './output-path.mjs';

export function checkArtifacts(plans, failures = [], options = {}) {
  const outputRoot = resolveArtifactRoot(options, failures);
  const safePlans = outputRoot ? validatePlanBatch(plans, outputRoot, failures, options.generatedRoot) : [];
  if (!outputRoot || !Array.isArray(plans) || safePlans.length !== plans.length) {
    return 0;
  }
  const result = checkGeneratedArtifacts({ plan: safePlans, mode: 'check' });
  failures.push(...result.failures);
  return result.verified;
}

export function writeArtifacts(plans, options = {}) {
  const failures = options.failures ?? [];
  const outputRoot = resolveArtifactRoot(options, failures);
  const safePlans = outputRoot ? validatePlanBatch(plans, outputRoot, failures, options.generatedRoot) : [];
  if (!outputRoot || !Array.isArray(plans) || safePlans.length !== plans.length) {
    return 0;
  }
  const result = checkGeneratedArtifacts({ plan: safePlans, mode: 'write' });
  failures.push(...result.failures);
  return result.verified;
}

export function checkCheckoutArtifacts(
  plans,
  options = {},
) {
  const failures = Array.isArray(options?.failures) ? options.failures : [];
  const roots = resolveCheckoutRoots(options, failures);
  const hasPlansArray = Array.isArray(plans);
  if (!hasPlansArray) failures.push('生成产物 checkout plans 必须是数组');
  if (!roots || !hasPlansArray) return 0;

  const { repoRoot: normalizedRepoRoot, outputRoot: normalizedOutputRoot, generatedRoot } = roots;
  const allowPartialDist = options?.allowPartialDist === true;
  const isDefaultOutputRoot = normalizedOutputRoot === normalizedRepoRoot;
  const hasMaterializedDist = existsSync(generatedRoot ?? resolve(normalizedRepoRoot, 'dist'));
  const safePlans = validatePlanBatch(plans, normalizedOutputRoot, failures, generatedRoot);
  if (safePlans.length !== plans.length) return 0;

  if (!isDefaultOutputRoot) {
    return checkArtifacts(safePlans, failures, {
      repoRoot: normalizedRepoRoot,
      outputRoot: normalizedOutputRoot,
      generatedRoot,
    });
  }

  const trackedPlans = safePlans.filter((plan) => !isDistArtifact(plan.relativeOutputPath));
  const distPlans = safePlans.filter((plan) => isDistArtifact(plan.relativeOutputPath));
  let verified = checkArtifacts(trackedPlans, failures, {
    repoRoot: normalizedRepoRoot,
    outputRoot: normalizedOutputRoot,
  });

  if (distPlans.length === 0) {
    return verified;
  }

  if (!allowPartialDist) {
    return verified + checkArtifacts(distPlans, failures, {
      repoRoot: normalizedRepoRoot,
      outputRoot: normalizedOutputRoot,
      generatedRoot,
    });
  }

  const materializedDistPlans = hasMaterializedDist
    ? distPlans.filter((plan) => existsSync(plan.outputPath))
    : [];
  const missingDistPlans = distPlans.filter((plan) => !existsSync(plan.outputPath));
  verified += checkArtifacts(materializedDistPlans, failures, {
    repoRoot: normalizedRepoRoot,
    outputRoot: normalizedOutputRoot,
    generatedRoot,
  });

  const tempParent = resolve(normalizedRepoRoot, 'temp');
  mkdirSync(tempParent, { recursive: true });
  const tempRoot = mkdtempSync(resolve(tempParent, 'generator-check-'));

  try {
    // WHY：OFSTD-only release 只物化部分 dist；普通模块缺失产物必须在 temp 中复核，不能变成交付产物。
    const tempPlans = missingDistPlans.map((plan) => remapPlanToTemp(plan, tempRoot, failures));
    const safeTempPlans = tempPlans.filter(Boolean);
    writeArtifacts(safeTempPlans, {
      repoRoot: normalizedRepoRoot,
      outputRoot: tempRoot,
      failures,
    });
    verified += checkArtifacts(safeTempPlans, failures, {
      repoRoot: normalizedRepoRoot,
      outputRoot: tempRoot,
    });
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }

  return verified;
}

function isDistArtifact(relativeOutputPath) {
  return /^dist[\\/]/.test(relativeOutputPath);
}

function resolveArtifactRoot(options, failures) {
  const root = options.outputRoot ?? options.repoRoot;
  if (typeof root !== 'string' || root.length === 0 || !isAbsolute(root)) {
    failures.push('生成产物路径校验需要显式绝对 outputRoot 或 repoRoot');
    return null;
  }
  return resolve(root);
}

function resolveCheckoutRoots(options, failures) {
  let valid = true;
  for (const name of ['repoRoot', 'outputRoot']) {
    const value = options?.[name];
    if (typeof value !== 'string' || value.length === 0 || !isAbsolute(value)) {
      failures.push(`生成产物 checkout ${name} 必须是非空绝对路径`);
      valid = false;
    }
  }
  if (!valid) return null;
  return {
    repoRoot: resolve(options.repoRoot),
    outputRoot: resolve(options.outputRoot),
    generatedRoot: options.generatedRoot ? resolve(options.generatedRoot) : null,
  };
}

function validatePlanBatch(plans, outputRoot, failures, generatedRoot) {
  if (!Array.isArray(plans)) {
    failures.push('生成产物计划必须是数组');
    return [];
  }
  const safePlans = validatePlanPaths(plans, outputRoot, failures, generatedRoot);
  return safePlans.length === plans.length ? safePlans : [];
}

function validatePlanPaths(plans, outputRoot, failures, generatedRoot) {
  const distRoot = generatedRoot ? resolve(generatedRoot) : resolve(outputRoot, 'dist');
  return plans.filter((plan) => {
    if (!plan || typeof plan.relativeOutputPath !== 'string' || plan.relativeOutputPath.length === 0) {
      failures.push('生成产物计划字段无效：relativeOutputPath');
      return false;
    }
    if (typeof plan.outputPath !== 'string' || plan.outputPath.length === 0 || !isAbsolute(plan.outputPath)) {
      failures.push('生成产物计划字段无效：outputPath');
      return false;
    }
    const relativeOutputPath = plan.relativeOutputPath;
    const expectedOutputPath = resolveGeneratorOutputPath(outputRoot, relativeOutputPath, generatedRoot);
    const actualOutputPath = resolve(plan.outputPath);
    const isDistPlan = isDistArtifact(relativeOutputPath);
    const pathIsRelative = !isAbsolute(relativeOutputPath);
    const pathIsInsideOutputRoot = isPathInside(outputRoot, expectedOutputPath);
    const actualPathIsInsideOutputRoot = isPathInside(outputRoot, actualOutputPath);
    const physicalPathIsInsideOutputRoot = isPhysicalPathInside(outputRoot, expectedOutputPath)
      && isPhysicalPathInside(outputRoot, actualOutputPath);
    const pathMatchesPlan = isPathInside(expectedOutputPath, actualOutputPath)
      && isPathInside(actualOutputPath, expectedOutputPath);
    const pathIsInsideDist = !isDistPlan || isPathInside(distRoot, expectedOutputPath);
    const hasTraversalSegment = relativeOutputPath.split(/[\\/]+/).includes('..')
      || plan.outputPath.split(/[\\/]+/).includes('..');
    if (pathIsRelative && pathIsInsideOutputRoot && physicalPathIsInsideOutputRoot
      && pathMatchesPlan && pathIsInsideDist && !hasTraversalSegment) {
      return true;
    }
    const reason = !pathIsInsideOutputRoot || !actualPathIsInsideOutputRoot
      ? '生成产物路径不安全'
      : physicalPathIsInsideOutputRoot
        ? '生成产物路径不安全'
        : '生成产物路径存在根外 reparse/Junction';
    failures.push(`${reason}：${relativeOutputPath}`);
    return false;
  });
}

function isPathInside(root, target) {
  const relation = relative(resolve(root), resolve(target));
  return relation === '' || (relation !== '..' && !relation.startsWith(`..${sep}`) && !isAbsolute(relation));
}

function isPhysicalPathInside(root, target) {
  try {
    const physicalRoot = realpathSync.native(nearestExistingPath(resolve(root)));
    const physicalTarget = realpathSync.native(nearestExistingPath(resolve(target)));
    return isPathInside(physicalRoot, physicalTarget);
  } catch {
    return false;
  }
}

function nearestExistingPath(path) {
  let current = path;
  while (!existsSync(current)) {
    const parent = resolve(current, '..');
    if (parent === current) return current;
    current = parent;
  }
  return current;
}

function remapPlanToTemp(plan, tempRoot, failures) {
  const outputPath = resolve(tempRoot, plan.relativeOutputPath);
  if (!isPathInside(resolve(tempRoot, 'dist'), outputPath)) {
    failures.push(`生成产物路径不安全：${plan.relativeOutputPath}`);
    return null;
  }
  return {
    ...plan,
    outputPath,
  };
}
