#!/usr/bin/env node
// OFSL Generator 薄 CLI：只做参数解析与既有链编排；fixture 仍复用同一 registry、lowerer、模板与产物检查器。
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { lstatSync } from 'node:fs';

import {
  assertNoFailures,
  repoRoot,
  readJson,
  toRepoPath,
} from '../lib/ofsl-contract-utils.mjs';
import { currentIdlSchemaFailure, isCurrentIdlSchema, loadIdl, resolveModuleNameFromIdl } from './lib/load-idl.mjs';
import { buildEmitContext } from './lib/emit-context.mjs';
import { loadOfslPackagePlan } from '../lib/ofsl-package-plan-loader.mjs';
import { expandTemplates, renderPlannedArtifact } from './lib/expand-templates.mjs';
import { renderTemplate } from './lib/template-renderer.mjs';
import { planArtifacts } from './lib/plan-artifacts.mjs';
import { planPermissionCatalogs } from './lib/permission-catalog.mjs';
import { isCAbiGluePlan, reconcileCAbiGlueParts, renderCAbiGluePlans } from './lib/c-abi-glue-sharding.mjs';
import {
  isCppMatrixMainPlan,
  reconcileCppMatrixMainArtifacts,
  renderCppMatrixMainPlans,
} from './lib/cpp-matrix-main-sharding.mjs';
import {
  buildCppSdkOwnerHeaderParts,
  isCppSdkHeaderPlan,
  isCppSdkImplementationPlan,
  reconcileCppSdkArtifacts,
  renderCppSdkHeaderPlans,
  renderCppSdkImplementationPlans,
  validateCppSdkArtifactSizes,
} from './lib/cpp-sdk-sharding.mjs';
import {
  expandV2TsSdkOwnerPlans,
  isV2TsSdkOwnerPlan,
  reconcileV2TsSdkArtifacts,
  renderV2TsSdkOwnerPlans,
  validateV2TsSdkArtifactSizes,
} from './lib/ts-sdk-sharding.mjs';
import { createGeneratedCSymbolRegistry } from './lib/emit-context-v2-projection.mjs';
import { assertSafeArtifactDirectory } from './lib/artifact-directory-safety.mjs';
import { assertCandidateWritable, ensureOrdinaryCandidateOwner } from '../build/candidate-dirty-state.mjs';
import {
  resolveOfslOutputLayout,
  resolveOfslOutputLayoutBinding,
} from '../lib/ofsl-output-layout.mjs';
import {
  checkCheckoutArtifacts,
  writeArtifacts,
} from './lib/artifact-checker.mjs';
import {
  buildFixtureCandidateManifest,
  buildFixtureReadback,
  materializeFixtureEvidence,
} from './lib/fixture-readback.mjs';
import {
  buildGenerationObservation,
  isCAbiStageArtifact,
  materializeGenerationArtifactIndex,
  materializeGenerationObservations,
} from './lib/generation-observation.mjs';
import {
  listActiveModuleNames,
  listCurrentIdlModuleNames,
  resolveModuleCoreBinding,
  resolveModuleIdlPath,
  resolveModuleSdkSurface,
  resolveModuleSdkTargetIds,
} from './load-sdk-targets.mjs';

if (isCliEntry()) {
  const result = runGenerator(parseCli(process.argv.slice(2)));
  assertNoFailures(
    result.failures,
    result.check
      ? `generator check rendered ${result.totalTemplates} template artifact(s) across ${result.jobs.length} module(s)`
      : `generated ${result.totalTemplates} template artifact(s) across ${result.jobs.length} module(s)`,
  );
}

export function runGenerator(options = {}) {
  const cli = normalizeOptions(options);
  let writableLayout = null;
  if (cli.mode === 'release' && (!cli.check || (cli.candidateManifest && cli.reuseGenerated))) {
    writableLayout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: cli.outputRoot,
      mode: cli.mode, candidateId: cli.candidateId, outputTarget: cli.outputTarget });
    assertCandidateWritable(writableLayout);
  }
  const failures = [];
  if (Array.isArray(cli.jobs) && cli.moduleNames !== null) {
    failures.push('jobs 与 moduleNames 不得同时指定；请只提供一种 job 来源');
  }
  if (cli.reuseGenerated && !cli.checkOnly) {
    failures.push('reuse-generated 只能与 check-only 一起使用');
  }
  if (cli.candidateManifest && cli.allModules) {
    failures.push('candidate-manifest 不得与 all-modules 组合；正式候选只能使用 active composition');
  }
  if (cli.candidateManifest && cli.moduleNames !== null) {
    failures.push('candidate-manifest 不得与 --modules 组合；正式候选只能使用 active composition');
  }
  const jobs = Array.isArray(cli.jobs) ? cli.jobs : resolveEmitJobs(cli, failures);
  const artifactPlans = [];
  const fixtureReadbacks = [];
  const candidateManifests = [];
  const fixtureEvidencePaths = [];
  const fixtureStages = [];
  let generationObservationIndex = null;
  let generationArtifactIndex = null;
  let totalTemplates = 0;
  const generatedCSymbols = createGeneratedCSymbolRegistry();

  try {
    if (failures.length === 0 && writableLayout && !cli.check) {
      validatePlannedGeneratedWriteDirectories(jobs, cli, failures);
    }
    const preparedJobs = failures.length === 0
      ? prepareEmitJobs(jobs, cli, generatedCSymbols, failures)
      : [];
    const candidateStatusArtifact = failures.length === 0
      ? prepareCandidateStatusTableArtifact(jobs, cli, failures)
      : null;
    validateProductionCandidateJobs(preparedJobs, cli, failures);
    const catalogPlans = failures.length === 0 ? planPermissionCatalogs(preparedJobs, cli, failures) : [];
    const writesCandidateEvidence = cli.candidateManifest && (!cli.check || cli.reuseGenerated)
      && preparedJobs.length > 0
      && preparedJobs.every((prepared) => prepared.emitContext.isV2 && prepared.deliveryProfile !== 'test_fixture');
    if (failures.length === 0 && (!cli.check || writesCandidateEvidence)) {
      validateGeneratedWritePaths(preparedJobs, cli, failures, {
        writesArtifacts: !cli.check,
        writesCandidateEvidence,
        additionalPlans: [...catalogPlans, ...(candidateStatusArtifact?.plannedArtifacts ?? [])],
      });
    }
    if (failures.length === 0 && writableLayout) ensureOrdinaryCandidateOwner(writableLayout);
    if (failures.length === 0) {
      const renderedCandidateStatusPlans = candidateStatusArtifact
        ? renderArtifactPlans(candidateStatusArtifact.plannedArtifacts, candidateStatusArtifact.emitContext, cli, failures)
        : [];
      if (failures.length === 0) {
        artifactPlans.push(...catalogPlans, ...renderedCandidateStatusPlans);
        totalTemplates += processArtifactPlans(catalogPlans, cli, failures);
        if (failures.length === 0) totalTemplates += processArtifactPlans(renderedCandidateStatusPlans, cli, failures);
      }
    }
    if (failures.length === 0) {
      if (cli.candidateManifest && preparedJobs.length > 0 && preparedJobs.every((prepared) => prepared.emitContext.isV2 && prepared.deliveryProfile !== 'test_fixture')) {
        const renderedByJob = preparedJobs.map((prepared) => {
          const { cAbiPlans, laterPlans } = splitCAbiFirstArtifactPlans(prepared.plannedArtifacts);
          return {
            ...prepared,
            renderedCAbiPlans: renderArtifactPlans(cAbiPlans, prepared.emitContext, cli, failures),
            laterPlans,
          };
        });
        if (failures.length === 0) {
          const cAbiPlans = renderedByJob.flatMap((prepared) => prepared.renderedCAbiPlans);
          artifactPlans.push(...cAbiPlans);
          totalTemplates += processArtifactPlans(cAbiPlans, cli, failures);
          if (failures.length === 0) {
            const observations = renderedByJob.map((prepared) => buildGenerationObservation({
              context: prepared.emitContext,
              artifactPlans: prepared.renderedCAbiPlans,
            }));
            for (const prepared of renderedByJob) {
              const renderedLaterPlans = renderArtifactPlans(prepared.laterPlans, prepared.emitContext, cli, failures);
              artifactPlans.push(...renderedLaterPlans);
              totalTemplates += processArtifactPlans(renderedLaterPlans, cli, failures);
            }
            if (failures.length === 0) {
              if (cli.check && !cli.reuseGenerated) {
                failures.push('candidate-manifest check-only 必须同时使用 reuse-generated，以复用已物化产物签发正式 evidence');
              } else {
                // WHY：evidence-only 必须先通过全产物 byte-check，避免 drift 失败后留下新 reports。
                generationObservationIndex = materializeGenerationObservations(observations, { root: cli.outputRoot });
              }
            }
            if (failures.length === 0) {
              generationArtifactIndex = materializeGenerationArtifactIndex(artifactPlans, {
                generationObservationIndex,
                root: cli.outputRoot,
              });
            }
          }
        }
      } else for (const prepared of preparedJobs) {
        const jobFailureCount = failures.length;
        const { deliveryProfile, emitContext, plannedArtifacts } = prepared;
        if (deliveryProfile === 'test_fixture') {
          const { cAbiPlans, laterPlans } = splitFixtureArtifactPlans(plannedArtifacts);
          const renderedCAbiPlans = renderArtifactPlans(cAbiPlans, emitContext, cli, failures);
          if (failures.length > jobFailureCount) continue;
          artifactPlans.push(...renderedCAbiPlans);
          totalTemplates += processArtifactPlans(renderedCAbiPlans, cli, failures);
          if (failures.length > jobFailureCount) continue;
          recordFixtureStage(fixtureStages, cli, 'c_abi', renderedCAbiPlans);

          const readback = buildFixtureReadback({ context: emitContext, artifactPlans: renderedCAbiPlans, failures });
          if (failures.length > jobFailureCount || !readback) continue;
          const manifest = cli.candidateManifest ? buildFixtureCandidateManifest(readback) : null;
          const paths = materializeFixtureEvidence({
            outputRoot: cli.outputRoot,
            readback,
            candidateManifest: manifest,
            checkOnly: cli.check,
            reuseGenerated: cli.reuseGenerated,
            failures,
          });
          fixtureReadbacks.push(readback);
          if (manifest) candidateManifests.push(manifest);
          fixtureEvidencePaths.push(paths);
          if (failures.length > jobFailureCount) continue;
          recordFixtureStage(fixtureStages, cli, 'readback', Object.values(paths));

          const renderedLaterPlans = renderArtifactPlans(laterPlans, emitContext, cli, failures);
          if (failures.length > jobFailureCount) continue;
          artifactPlans.push(...renderedLaterPlans);
          totalTemplates += processArtifactPlans(renderedLaterPlans, cli, failures);
          if (failures.length === jobFailureCount) {
            recordFixtureStage(fixtureStages, cli, 'projections', renderedLaterPlans);
          }
        } else {
          const renderedPlans = renderArtifactPlans(plannedArtifacts, emitContext, cli, failures);
          if (failures.length > jobFailureCount) continue;
          artifactPlans.push(...renderedPlans);
          totalTemplates += processArtifactPlans(renderedPlans, cli, failures);
        }
      }
    }
    return {
      failures,
      jobs,
      check: cli.check,
      totalTemplates,
      artifactPlans,
      fixtureReadbacks,
      candidateManifests,
      fixtureEvidencePaths,
      fixtureStages,
      generationObservationIndex,
      generationArtifactIndex,
    };
  } finally {
    generatedCSymbols.clear();
  }
}

export function preparePackageApiEmitContexts(moduleNames, options = {}) {
  if (!Array.isArray(moduleNames) || moduleNames.length === 0
      || moduleNames.some((name) => typeof name !== 'string' || name.length === 0)
      || new Set(moduleNames).size !== moduleNames.length) {
    throw new TypeError('Package API contexts 必须使用非空、无重复模块列表');
  }
  const failures = [];
  const availableJobs = resolveEmitJobs({ allModules: true }, failures);
  const requested = new Set(moduleNames);
  const jobs = availableJobs.filter((job) => requested.has(job.moduleName));
  if (jobs.length !== moduleNames.length) {
    const found = new Set(jobs.map((job) => job.moduleName));
    const missing = moduleNames.filter((name) => !found.has(name));
    throw new Error(`Package API contexts 不在现有 Generator scope：${missing.join(', ')}`);
  }
  const cli = normalizeOptions(options);
  const prepared = prepareEmitJobs(jobs, cli, createGeneratedCSymbolRegistry(), failures);
  if (failures.length > 0) throw new Error(failures.join('\n'));
  if (prepared.length !== moduleNames.length) {
    throw new Error('Package API emit contexts 数量与请求模块不一致');
  }
  return prepared.map((item) => item.emitContext);
}

function validateProductionCandidateJobs(preparedJobs, cli, failures) {
  if (!cli.candidateManifest) return;
  const productionJobs = preparedJobs.filter((prepared) => prepared.deliveryProfile !== 'test_fixture');
  if (productionJobs.length === 0) return;
  const hasNonCurrentSchema = productionJobs.some((prepared) => !prepared.emitContext.isV2);
  if (!hasNonCurrentSchema) return;
  failures.push('candidate-manifest 正式候选只接受当前 IDL schema 2.x；请使用 active composition');
}

function validatePlannedGeneratedWriteDirectories(jobs, cli, failures) {
  try {
    lstatSync(cli.outputRoot);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    failures.push(`${cli.outputRoot}: 无法检查生成输出根目录：${error.message}`);
    return;
  }

  const directories = new Set([cli.outputRoot]);
  for (const job of jobs) {
    const deliveryProfile = job.deliveryProfile ?? cli.deliveryProfile;
    const templates = expandTemplates({
      moduleName: job.moduleName,
      sdkSurface: job.sdkSurface,
      sdkTargetIds: job.sdkTargetIds ?? [],
      deliveryProfile,
      failures,
    });
    const plannedArtifacts = planArtifacts(templates, cli.outputRoot, failures, {
      generatedRoot: cli.generatedRoot,
    });
    for (const plan of plannedArtifacts) directories.add(dirname(plan.outputPath));
  }

  const reported = new Set();
  for (const directory of directories) {
    const localFailures = [];
    assertSafeArtifactDirectory(cli.outputRoot, directory, localFailures, 'Generator');
    for (const failure of localFailures) {
      if (reported.has(failure)) continue;
      failures.push(failure);
      reported.add(failure);
    }
  }
}

function prepareEmitJobs(jobs, cli, generatedCSymbols, failures) {
  const prepared = [];
  const modules = readJson('ofsl/registry/modules.json').modules ?? {};
  const candidateModuleNames = resolve(cli.outputRoot) === resolve(repoRoot)
    ? []
    : jobs.filter((job) => (job.deliveryProfile ?? cli.deliveryProfile ?? 'module') !== 'test_fixture')
      .map((job) => job.moduleName)
      .filter((moduleName) => !modules[moduleName]?.family);
  let packagePlan;
  try {
    packagePlan = jobs.some((job) => job.sdkTargetIds?.length > 0)
      ? (cli.packagePlan ?? loadOfslPackagePlan()) : null;
  } catch (error) {
    failures.push(error.message);
    return prepared;
  }
  for (const job of jobs) {
    const jobFailureCount = failures.length;
    const deliveryProfile = job.deliveryProfile ?? cli.deliveryProfile;
    const idl = loadIdl(job.idlPath, failures, { deliveryProfile });
    if (!idl) continue;
    let emitContext;
    try {
      emitContext = buildEmitContext({
        idl,
        requestedModuleName: job.moduleName,
        sdkSurface: job.sdkSurface,
        sdkTargetIds: job.sdkTargetIds,
        deliveryProfile,
        coreBinding: job.coreBinding,
        generatedCSymbols,
        packageLicense: cli.packageLicense,
        apiPath: cli.apiPath,
        packagePlan,
        candidateModuleNames,
      }, failures);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      failures.push(`${job.moduleName ?? idl.module}: emit context construction failed: ${reason}`);
      continue;
    }
    if (!emitContext || failures.length > jobFailureCount) continue;
    const templates = expandTemplates({
      moduleName: emitContext.moduleName,
      sdkSurface: emitContext.sdkSurface,
      sdkTargetIds: emitContext.sdkTargetIds,
      deliveryProfile,
      failures,
    });
    const basePlans = planArtifacts(templates, cli.outputRoot, failures, { generatedRoot: cli.generatedRoot })
      .map((plan) => ({
        ...plan,
        moduleName: emitContext.moduleName,
        isV2: emitContext.isV2 === true,
        deliveryProfile,
      }));
    const plannedArtifacts = expandV2TsSdkOwnerPlans(basePlans, emitContext, cli.outputRoot, failures, {
      generatedRoot: cli.generatedRoot,
    });
    if (failures.length > jobFailureCount) continue;
    prepared.push({ deliveryProfile, emitContext, plannedArtifacts });
  }
  return prepared;
}

function prepareCandidateStatusTableArtifact(jobs, cli, failures) {
  // Native 模块候选可能没有 Foundation job；只补状态模板，避免展开整套 Foundation 产物。
  if (resolve(cli.outputRoot) === resolve(repoRoot)) return null;
  const candidateJobs = jobs.filter((job) => (job.deliveryProfile ?? cli.deliveryProfile ?? 'module') !== 'test_fixture');
  const modules = readJson('ofsl/registry/modules.json').modules ?? {};
  const candidateModuleNames = candidateJobs.map((job) => job.moduleName)
    .filter((moduleName) => !modules[moduleName]?.family);
  const selectsStagedModule = candidateModuleNames.some((moduleName) => modules[moduleName]?.stage === 'staged');
  if (!selectsStagedModule || candidateModuleNames.includes('foundation')) return null;

  const foundationJob = resolveEmitJobs({ moduleName: 'foundation' }, failures)[0];
  if (!foundationJob) return null;
  const idl = loadIdl(foundationJob.idlPath, failures);
  if (!idl) return null;
  const emitContext = buildEmitContext({
    idl,
    requestedModuleName: foundationJob.moduleName,
    sdkSurface: foundationJob.sdkSurface,
    sdkTargetIds: [],
    coreBinding: foundationJob.coreBinding,
    packageLicense: cli.packageLicense,
    apiPath: cli.apiPath,
    candidateModuleNames,
  }, failures);
  if (!emitContext || failures.length > 0) return null;

  const plannedArtifacts = planArtifacts([
    ['generator/templates/foundation/status_all_errors.inc.ejs', 'cpp/runtime/ofsn_status_all_errors.inc'],
  ], cli.outputRoot, failures, { generatedRoot: cli.generatedRoot }).map((plan) => ({
    ...plan,
    moduleName: 'foundation',
    isV2: emitContext.isV2 === true,
    deliveryProfile: 'module',
  }));
  return failures.length === 0 ? { emitContext, plannedArtifacts } : null;
}

function renderArtifactPlans(plans, emitContext, cli, failures) {
  const rendered = plans.flatMap((plan) => {
    const options = { renderer: cli.renderArtifact };
    if (isCppMatrixMainPlan(plan)) return renderCppMatrixMainPlans(plan, emitContext, failures, options);
    if (isCAbiGluePlan(plan)) return renderCAbiGluePlans(plan, emitContext, failures, options);
    if (isCppSdkHeaderPlan(plan)) return renderCppSdkHeaderPlans(plan, emitContext, failures, options);
    if (isCppSdkImplementationPlan(plan)) return renderCppSdkImplementationPlans(plan, emitContext, failures, options);
    if (isV2TsSdkOwnerPlan(plan)) return renderV2TsSdkOwnerPlans(plan, emitContext, failures, options);
    const rendered = renderPlannedArtifact(plan, emitContext, failures, options);
    return rendered ? [rendered] : [];
  });
  validateV2TsSdkArtifactSizes(rendered, failures);
  validateCppSdkArtifactSizes(rendered, failures);
  return rendered;
}

function recordFixtureStage(stages, cli, stage, plansOrPaths) {
  const paths = plansOrPaths.map((item) => item.relativeOutputPath ?? item);
  const entry = { stage, paths };
  stages.push(entry);
  if (cli.onFixtureStage) cli.onFixtureStage(entry);
}

function splitFixtureArtifactPlans(plans) {
  const cAbiPlans = plans.filter(isCAbiStageArtifact);
  return {
    cAbiPlans,
    laterPlans: plans.filter((plan) => !cAbiPlans.includes(plan)),
  };
}

function splitCAbiFirstArtifactPlans(plans) {
  const cAbiPlans = plans.filter(isCAbiStageArtifact);
  return {
    cAbiPlans,
    laterPlans: plans.filter((plan) => !cAbiPlans.includes(plan)),
  };
}

function validateGeneratedWritePaths(preparedJobs, cli, failures, { writesArtifacts, writesCandidateEvidence, additionalPlans = [] }) {
  try {
    lstatSync(cli.outputRoot);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    failures.push(`${cli.outputRoot}: 无法检查生成输出根目录：${error.message}`);
    return;
  }

  const directories = new Set();
  const files = new Set();
  directories.add(cli.outputRoot);
  if (writesArtifacts) {
    for (const plan of additionalPlans) { directories.add(dirname(plan.outputPath)); files.add(plan.outputPath); }
    for (const prepared of preparedJobs) {
      for (const plan of prepared.plannedArtifacts) {
        directories.add(dirname(plan.outputPath));
        files.add(plan.outputPath);
        if (!isCppSdkHeaderPlan(plan) || prepared.emitContext.isV2 !== true) continue;
        const parts = buildCppSdkOwnerHeaderParts(prepared.emitContext, failures);
        for (const part of parts) {
          const outputPath = resolve(dirname(plan.outputPath), part.relativePath);
          directories.add(dirname(outputPath));
          files.add(outputPath);
        }
      }
    }
  }
  if (writesCandidateEvidence) {
    const observationRoot = resolve(cli.outputRoot, 'reports/migrations/v2');
    const observationDirectory = resolve(observationRoot, 'generator-observation');
    directories.add(observationRoot);
    directories.add(observationDirectory);
    files.add(resolve(observationRoot, 'generator-observation.json'));
    files.add(resolve(observationRoot, 'generator-artifacts.json'));
    for (const prepared of preparedJobs) {
      const moduleName = prepared.emitContext.moduleName;
      directories.add(resolve(observationDirectory, moduleName));
      files.add(resolve(observationDirectory, `${moduleName}.json`));
    }
  }
  if (writesArtifacts && preparedJobs.some((prepared) => prepared.deliveryProfile === 'test_fixture')) {
    files.add(resolve(cli.outputRoot, 'generator-fixture-readback.json'));
    if (cli.candidateManifest) files.add(resolve(cli.outputRoot, 'generator-fixture-candidate-manifest.json'));
  }

  const reported = new Set();
  for (const directory of directories) {
    const localFailures = [];
    assertSafeArtifactDirectory(cli.outputRoot, directory, localFailures, 'Generator');
    for (const failure of localFailures) {
      if (reported.has(failure)) continue;
      failures.push(failure);
      reported.add(failure);
    }
  }
  for (const path of files) {
    try {
      const info = lstatSync(path);
      if (info.isSymbolicLink()) {
        const failure = `${path}: Generator 输出文件是符号链接，拒绝写入`;
        if (!reported.has(failure)) failures.push(failure);
        reported.add(failure);
      }
    } catch (error) {
      if (error.code !== 'ENOENT') {
        const failure = `${path}: 无法检查 Generator 输出文件：${error.message}`;
        if (!reported.has(failure)) failures.push(failure);
        reported.add(failure);
      }
    }
  }
}

function processArtifactPlans(plans, cli, failures) {
  if (cli.check) {
    const verified = checkCheckoutArtifacts(plans, {
      repoRoot: cli.outputRoot,
      outputRoot: cli.outputRoot,
      generatedRoot: cli.generatedRoot,
      failures,
      allowPartialDist: cli.allowPartialDist,
    });
    const artifactRoot = cli.generatedRoot ?? cli.outputRoot;
    reconcileCAbiGlueParts(plans, { root: artifactRoot, check: true, failures });
    reconcileV2TsSdkArtifacts(plans, { root: artifactRoot, check: true, failures });
    reconcileCppSdkArtifacts(plans, { root: artifactRoot, check: true, failures });
    reconcileCppMatrixMainArtifacts(plans, { root: artifactRoot, check: true, failures });
    return verified;
  }
  writeArtifacts(plans, {
    repoRoot: cli.outputRoot,
    outputRoot: cli.outputRoot,
    generatedRoot: cli.generatedRoot,
    failures,
  });
  if (failures.length === 0) {
    const artifactRoot = cli.generatedRoot ?? cli.outputRoot;
    reconcileCAbiGlueParts(plans, { root: artifactRoot, failures });
    reconcileV2TsSdkArtifacts(plans, { root: artifactRoot, failures });
    reconcileCppSdkArtifacts(plans, { root: artifactRoot, failures });
    reconcileCppMatrixMainArtifacts(plans, { root: artifactRoot, failures });
  }
  return plans.length;
}

export function resolveEmitJobs(cliOptions, failures) {
  if (cliOptions.moduleNames !== undefined && cliOptions.moduleNames !== null) {
    if (cliOptions.allModules || cliOptions.moduleName || cliOptions.idlPath || cliOptions.idlArg) {
      failures.push('--modules 不能与 --module、--all-modules 或位置 IDL 路径组合');
      return [];
    }
    const moduleNames = validateRequestedModuleNames(cliOptions.moduleNames, failures);
    if (!moduleNames) return [];
    const currentModules = new Set(listCurrentIdlModuleNames());
    const unknownModules = moduleNames.filter((moduleName) => !currentModules.has(moduleName));
    if (unknownModules.length > 0) {
      failures.push(`--modules 包含未知或非当前 IDL 模块：${unknownModules.join(', ')}`);
      return [];
    }
    return moduleNames.map((moduleName) => ({
      moduleName,
      idlPath: resolveModuleIdlPath(moduleName, failures),
      sdkSurface: resolveModuleSdkSurface(moduleName, failures),
      sdkTargetIds: resolveModuleSdkTargetIds(moduleName, failures, cliOptions),
      coreBinding: resolveModuleCoreBinding(moduleName, failures),
    }));
  }

  if (cliOptions.allModules) {
    return listCurrentIdlModuleNames().map((moduleName) => ({
      moduleName,
      idlPath: resolveModuleIdlPath(moduleName, failures),
      sdkSurface: resolveModuleSdkSurface(moduleName, failures),
      sdkTargetIds: resolveModuleSdkTargetIds(moduleName, failures, cliOptions),
      coreBinding: resolveModuleCoreBinding(moduleName, failures),
    }));
  }

  if (cliOptions.moduleName) {
    const idlPath = cliOptions.idlPath ?? (cliOptions.idlArg ? toRepoPath(cliOptions.idlArg) : null);
    if (!listCurrentIdlModuleNames().includes(cliOptions.moduleName)) {
      const registeredIdlPath = resolveModuleIdlPath(cliOptions.moduleName, failures);
      if (registeredIdlPath && isCurrentIdlPath(registeredIdlPath, cliOptions.moduleName, failures)) {
        failures.push(`module ${cliOptions.moduleName} is outside the current IDL Generator scope`);
      } else if (!registeredIdlPath) {
        failures.push(`module ${cliOptions.moduleName} is outside the current IDL Generator scope`);
      }
      return [];
    }
    if (idlPath && !isCurrentIdlPath(idlPath, cliOptions.moduleName, failures)) return [];
    return [{
      moduleName: cliOptions.moduleName,
      idlPath: idlPath ?? resolveModuleIdlPath(cliOptions.moduleName, failures),
      sdkSurface: resolveModuleSdkSurface(cliOptions.moduleName, failures),
      sdkTargetIds: resolveModuleSdkTargetIds(cliOptions.moduleName, failures, cliOptions),
      coreBinding: resolveModuleCoreBinding(cliOptions.moduleName, failures),
    }];
  }

  if (cliOptions.idlPath) {
    const moduleName = resolveModuleNameFromIdl(cliOptions.idlPath, failures);
    if (!moduleName || !isCurrentIdlPath(cliOptions.idlPath, moduleName, failures)) return [];
    return [{
      moduleName,
      idlPath: cliOptions.idlPath,
      sdkSurface: resolveModuleSdkSurface(moduleName, failures),
      sdkTargetIds: resolveModuleSdkTargetIds(moduleName, failures, cliOptions),
      coreBinding: resolveModuleCoreBinding(moduleName, failures),
    }];
  }

  return listActiveModuleNames(failures).map((moduleName) => ({
    moduleName,
    idlPath: resolveModuleIdlPath(moduleName, failures),
    sdkSurface: resolveModuleSdkSurface(moduleName, failures),
    sdkTargetIds: resolveModuleSdkTargetIds(moduleName, failures, cliOptions),
    coreBinding: resolveModuleCoreBinding(moduleName, failures),
  }));
}

function validateRequestedModuleNames(moduleNames, failures) {
  if (!Array.isArray(moduleNames) || moduleNames.length === 0
      || moduleNames.some((name) => typeof name !== 'string' || name.length === 0 || name.trim() !== name)) {
    failures.push('--modules 必须是非空、无空项且不含首尾空白的模块名数组');
    return null;
  }
  if (new Set(moduleNames).size !== moduleNames.length) {
    failures.push('--modules 不得重复指定模块');
    return null;
  }
  return moduleNames;
}

function isCurrentIdlPath(idlPath, moduleName, failures) {
  let idl;
  try {
    idl = readJson(idlPath);
  } catch (error) {
    failures.push(`${idlPath}: ${error.message}`);
    return false;
  }
  if (!isCurrentIdlSchema(idl)) {
    failures.push(currentIdlSchemaFailure(idlPath, idl));
    return false;
  }
  if (idl.module !== moduleName) {
    failures.push(`${idlPath}: IDL module ${idl.module ?? '[missing]'} does not match requested module ${moduleName}`);
    return false;
  }
  return true;
}

export function parseCli(argv) {
  const cli = {
    check: false,
    checkOnly: false,
    candidateManifest: false,
    reuseGenerated: false,
    outputRoot: repoRoot,
    mode: null,
    candidateId: null,
    allModules: false,
    moduleNames: null,
    allowPartialDist: false,
    deliveryProfile: 'module',
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--check') {
      cli.check = true;
    } else if (arg === '--check-only') {
      cli.check = true;
      cli.checkOnly = true;
    } else if (arg === '--candidate-manifest') {
      cli.candidateManifest = true;
    } else if (arg === '--reuse-generated') {
      cli.reuseGenerated = true;
    } else if (arg === '--all-modules') {
      cli.allModules = true;
    } else if (arg === '--modules') {
      if (cli.moduleNames !== null) throw new Error('--modules 只能指定一次');
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) throw new Error('--modules 必须提供逗号分隔的模块名');
      const moduleNames = value.split(',');
      if (moduleNames.some((name) => name.length === 0 || name.trim() !== name)) {
        throw new Error('--modules 不得包含空项或首尾空白');
      }
      if (new Set(moduleNames).size !== moduleNames.length) {
        throw new Error('--modules 不得重复指定模块');
      }
      cli.moduleNames = moduleNames;
      index += 1;
    } else if (arg === '--allow-partial-dist') {
      cli.allowPartialDist = true;
    } else if (arg === '--module') {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) throw new Error('--module requires a module name');
      cli.moduleName = value;
      index += 1;
    } else if (arg === '--out-dir') {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) throw new Error('--out-dir requires a directory path');
      cli.outputRoot = resolve(repoRoot, value);
      index += 1;
    } else if (arg === '--mode') {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) throw new Error('--mode requires development or release');
      cli.mode = value;
      index += 1;
    } else if (arg === '--candidate-id') {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) throw new Error('--candidate-id requires an existing candidate identity');
      cli.candidateId = value;
      index += 1;
    } else if (arg === '--output-target') {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) throw new Error('--output-target 需要目标');
      index += 1;
    } else if (arg.startsWith('--')) {
      throw new Error(`unsupported generator option ${arg}`);
    } else if (!cli.idlArg) {
      cli.idlArg = arg;
    } else {
      throw new Error(`unexpected positional argument ${arg}`);
    }
  }
  if (cli.candidateManifest && (cli.mode !== 'release' || !cli.candidateId)) {
    throw new Error('candidate-manifest 必须显式使用 --mode release 并绑定既有 --candidate-id');
  }
  if (cli.moduleNames !== null) {
    if (cli.moduleName || cli.allModules || cli.idlArg) {
      throw new Error('--modules 不能与 --module、--all-modules 或位置 IDL 路径组合');
    }
    if (cli.candidateManifest) {
      throw new Error('--candidate-manifest 不得与 --modules 组合；正式候选只能使用 active composition');
    }
  }
  const layout = resolveOfslOutputLayoutBinding({
    sourceRoot: repoRoot,
    args: argv,
    environment: process.env,
    defaultOutputTarget: 'web',
  });
  cli.outputRoot = layout.paths.outputBaseRoot;
  cli.mode = layout.paths.mode;
  cli.candidateId = layout.paths.candidateId;
  cli.outputTarget = layout.paths.outputTarget;
  cli.runRoot = layout.paths.runRoot;
  cli.generatedRoot = layout.paths.generated;
  cli.packageLicense = layout.config.license;
  cli.apiPath = layout.config.api;
  cli.idlPath = cli.idlArg ? toRepoPath(cli.idlArg) : null;
  return cli;
}

function normalizeOptions(options) {
  const checkOnly = options.checkOnly === true;
  const outputRoot = resolve(options.outputRoot ?? repoRoot);
  const packageLayout = options.packageLicense === undefined || options.apiPath === undefined
    ? resolveOfslOutputLayout({
      sourceRoot: repoRoot,
      outputBaseRoot: outputRoot,
      mode: options.mode,
      candidateId: options.candidateId,
      outputTarget: options.outputTarget,
    })
    : null;
  return {
    check: options.check === true || checkOnly,
    checkOnly,
    candidateManifest: options.candidateManifest === true,
    reuseGenerated: options.reuseGenerated === true,
    outputRoot,
    generatedRoot: options.generatedRoot ? resolve(options.generatedRoot) : null,
    packageLicense: options.packageLicense ?? packageLayout.config.license,
    packagePlan: options.packagePlan,
    apiPath: options.apiPath ?? packageLayout.config.api,
    mode: options.mode ?? packageLayout?.paths.mode,
    candidateId: options.candidateId ?? packageLayout?.paths.candidateId,
    outputTarget: options.outputTarget ?? packageLayout?.paths.outputTarget,
    allModules: options.allModules === true,
    moduleNames: options.moduleNames === undefined ? null : options.moduleNames,
    allowPartialDist: options.allowPartialDist === true,
    deliveryProfile: options.deliveryProfile ?? 'module',
    moduleName: options.moduleName,
    idlPath: options.idlPath,
    idlArg: options.idlArg,
    jobs: options.jobs,
    renderArtifact: typeof options.renderArtifact === 'function' ? options.renderArtifact : renderTemplate,
    onFixtureStage: typeof options.onFixtureStage === 'function' ? options.onFixtureStage : null,
  };
}

function isCliEntry() {
  return process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
}
