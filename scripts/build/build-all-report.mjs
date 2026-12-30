import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';

import { releaseBindingAtRoot } from '../release/lib/release-binding.mjs';
import { assertReleaseVersion } from '../release/lib/release-utils.mjs';
import { verifyOfslCiExecution } from '../ci/ofsl-ci.mjs';
import { resolveHistoricalOfslOutputLayout, resolveOfslOutputLayout } from '../lib/ofsl-output-layout.mjs';
import { assertCandidateReportWritable } from './candidate-dirty-state.mjs';

export function readBuildCiCoverage(report, { sourceRoot, expectedBinding, environment = process.env, evidenceBoundaryRoot } = {}) {
  const records = report?.stages?.filter((stage) => stage.name === 'ci');
  if (records?.length !== 1) throw new Error('build report 必须含唯一 CI stage');
  if (!expectedBinding || expectedBinding.sourceRoot !== resolve(sourceRoot)) throw new Error('build CI 缺少当前Source预期绑定');
  if (!expectedBinding.historicalReadOnly && !expectedBinding.outputTarget) throw new Error('build CI 缺少输出目标绑定');
  const resolver = expectedBinding.historicalReadOnly ? resolveHistoricalOfslOutputLayout : resolveOfslOutputLayout;
  const layout = resolver({ sourceRoot, outputBaseRoot: expectedBinding.outputRoot,
    mode: expectedBinding.mode, candidateId: expectedBinding.candidateId, outputTarget: expectedBinding.outputTarget });
  const coverage = verifyOfslCiExecution({ sourceRoot, reference: records[0].ciExecution?.reference, layout, environment, evidenceBoundaryRoot });
  if (!coverage.executionComplete) throw new Error(`build CI 原执行不完整：${coverage.executionIncompleteReasons.join('；')}`);
  for (const field of ['requiredStages', 'executedStages', 'verifiedReusedStages', 'cases', 'notExecuted',
    'optionalSkippedStages', 'executionBinding', 'executionMetadataComplete', 'partial', 'partialOutputStages',
    'executionComplete', 'executionIncompleteReasons', 'reuseMetadataComplete', 'reuseIncompleteStages']) {
    if (JSON.stringify(records[0].ciExecution[field]) !== JSON.stringify(coverage[field])) throw new Error(`build CI ${field} 摘要与原件不一致`);
  }
  return coverage;
}

export function writeBuildReport({
  status,
  error = null,
  args,
  stages,
  startedAt,
  repoRoot,
  outputRoot,
  layout = null,
  releaseBindingOptions,
}) {
  try {
    assertReleaseVersion(args.version);
  } catch {
    return;
  }
  if ((args.candidateManifest || args.mode === 'release') && !layout) {
    throw new Error('候选报告缺少当前布局，禁止写入');
  }
  const reportRoot = layout?.paths?.outputBaseRoot ?? outputRoot ?? args.outputRoot ?? repoRoot;
  const reportPath = resolve(reportRoot, 'reports', 'build', `build-all-${args.version}.json`);
  assertCandidateReportWritable(layout, { sourceRoot: repoRoot, outputRoot: reportRoot, writePaths: [reportPath] });
  mkdirSync(dirname(reportPath), { recursive: true });
  const report = {
    version: args.version,
    status,
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt.getTime(),
    alpineMusl: {
      status: 'not_delivered',
      blocking: false,
      summary: 'linux-x64-musl prebuild is outside the default local build:all profile until a release profile or RFC promotes it to mandatory.',
    },
    reports: {
      build: relative(reportRoot, reportPath).replaceAll('\\', '/'),
      artifactManifest: `reports/release/${args.version}/artifact_manifest.json`,
      auditReport: `reports/release/${args.version}/audit_report.json`,
    },
    stages,
    error: error ? { message: error.message } : null,
  };
  let releaseBinding;
  try {
    releaseBinding = releaseBindingAtRoot(args.version, releaseBindingOptions);
  } catch (bindingError) {
    if (status !== 'failed') throw bindingError;
    report.releaseBindingDiagnostic = {
      message: bindingError instanceof Error ? bindingError.message : String(bindingError),
    };
  }
  if (releaseBinding) report.releaseBinding = releaseBinding;
  assertCandidateReportWritable(layout, { sourceRoot: repoRoot, outputRoot: reportRoot, writePaths: [reportPath] });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
}

export function recordBuildFailure(error, writeReport, logError = console.error) {
  logError(`[build:all] FAILED: ${error.message}`);
  try {
    writeReport();
  } catch (reportError) {
    logError(`[build:all] 失败报告写入失败：${reportError instanceof Error ? reportError.message : String(reportError)}`);
  }
}
