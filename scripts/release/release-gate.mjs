#!/usr/bin/env node
// release gate 编排：运行 audit report（含命令 gate + baseline diff + manifest），
// 按阻断项决定退出码。任一 severity=ERROR 阻断项令进程非零退出；
// 禁止用环境变量绕过 breaking diff（policy/release-no-bypass，META-Governance-Release §6.5/§13）。
import { buildAuditReport } from './build-audit-report.mjs';
import { assertBaselineSelection } from './diff-baseline.mjs';
import { parseReleaseModule } from './module-profiles.mjs';
import { assertReleaseVersion, repoRoot } from './lib/release-utils.mjs';
import { readCandidateManifest } from '../build/build-all.mjs';
import { loadModulesRegistry } from '../generator/load-sdk-targets.mjs';
import { resolve } from 'node:path';
import { validateMaterializationRoots } from '../fs/materialization-roots.mjs';
import { parseCandidateCiEnvironmentArgs } from './lib/candidate-release-gates.mjs';

export function resolveReleaseGateRequest(args) {
  const version = args.find((arg) => !arg.startsWith('--'));
  const quick = args.includes('--quick');
  const reuseValidatedBuild = args.includes('--reuse-validated-build');
  const candidateManifestArg = args.find((arg) => arg.startsWith('--candidate-manifest='));
  const candidateManifestPath = candidateManifestArg?.slice('--candidate-manifest='.length) ?? null;
  const ciEnvironment = parseCandidateCiEnvironmentArgs(args);
  if (ciEnvironment && !candidateManifestPath) throw new Error('CI 原 build profile 环境参数只允许用于 candidate release');
  const outputRootValue = parseOutputRootValue(args);
  const againstArg = args.find((arg) => arg.startsWith('--against='));
  const against = againstArg ? againstArg.split('=')[1] : 'none';
  const moduleName = parseReleaseModule(args);
  const deliveryRootArg = args.find((arg) => arg.startsWith('--delivery-root='));
  const deliveryRootIndex = args.indexOf('--delivery-root');
  const deliveryRootValue = deliveryRootArg?.slice('--delivery-root='.length)
    ?? (deliveryRootIndex >= 0 ? args[deliveryRootIndex + 1] : null);
  if (!version) {
    throw new Error('usage: node scripts/release/release-gate.mjs <version> --delivery-root <dir> [--against=<v>] [--module=crypto|filesystem|logger|database|ofstd|foundation]');
  }
  assertReleaseVersion(version);
  if (!deliveryRootValue || deliveryRootValue.startsWith('--')) {
    throw new Error('release gate 必须显式指定 --delivery-root <dir>；禁止回退到 dist/sdk');
  }
  const deliveryRoot = resolve(repoRoot, deliveryRootValue);
  const outputRoot = outputRootValue ? resolve(repoRoot, outputRootValue) : repoRoot;
  if (outputRootValue) validateMaterializationRoots(outputRoot, repoRoot);
  if (quick) {
    throw new Error('--quick 只允许用于生成诊断报告，不允许作为 release gate；mandatory gates 必须真实执行。');
  }
  assertBaselineSelection(against, { moduleName, version });
  let candidateManifest = null;
  if (candidateManifestPath) {
    if (!outputRootValue) throw new Error('candidate release 必须显式提供 --output-root');
    validateMaterializationRoots(outputRoot, repoRoot);
    if (!reuseValidatedBuild) throw new Error('candidate release 必须显式使用 --reuse-validated-build');
    const readback = readCandidateManifest(resolve(outputRoot, candidateManifestPath), {
      registry: loadModulesRegistry({ rootDir: repoRoot }),
      rootDir: outputRoot,
      expectedVersion: version,
    });
    const profileName = moduleName === 'foundation' ? 'ofstd' : moduleName;
    if (!readback.requiredProfiles.some(({ profile }) => profile === profileName)) {
      throw new Error(`candidate manifest 未声明 required profile：${profileName}`);
    }
    candidateManifest = readback.manifest;
  }
  return { version, against, quick, moduleName, reuseValidatedBuild, deliveryRoot, outputRoot, candidateManifest, candidateManifestPath, ciEnvironment };
}

function parseOutputRootValue(args) {
  const indexes = args.flatMap((arg, index) => arg === '--output-root' || arg.startsWith('--output-root=') ? [index] : []);
  if (indexes.length > 1) throw new Error('--output-root 只能指定一次');
  if (indexes.length === 0) return null;
  const index = indexes[0];
  const value = args[index] === '--output-root' ? args[index + 1] : args[index].slice('--output-root='.length);
  if (!value || value.startsWith('--')) throw new Error('--output-root 需要目录路径');
  return value;
}

function main() {
  let request;
  try {
    request = resolveReleaseGateRequest(process.argv.slice(2));
  } catch (error) {
    console.error(`[check:release] ${error.message}`);
    process.exit(1);
  }
  const { version, against, quick, moduleName, reuseValidatedBuild, deliveryRoot, outputRoot, candidateManifest, ciEnvironment } = request;

  console.log(`[check:release] ${moduleName} ${version}（against=${against}）`);
  const { report, path, schemaFailures } = buildAuditReport(version, {
    against,
    quick,
    moduleName,
    reuseValidatedBuild,
    deliveryRoot,
    outputRoot,
    candidateManifest,
    ciEnvironment,
  });

  for (const gate of report.gates) {
    console.log(`  - ${gate.name}: ${gate.status}${gate.summary ? ` (${gate.summary})` : ''}`);
  }
  if (report.blockingItems.length > 0) {
    console.log('[check:release] 阻断项:');
    for (const item of report.blockingItems) {
      console.log(`  - [${item.severity}] ${item.code}: ${item.message}`);
    }
  }
  console.log(`[check:release] audit_report: ${path}`);

  if (schemaFailures.length > 0) {
    for (const failure of schemaFailures) {
      console.error(`[check:release] audit_report schema 校验失败: ${failure}`);
    }
    process.exit(1);
  }

  if (report.status !== 'passed') {
    console.error(`[check:release] 结论: FAILED（${report.blockingItems.length} 项阻断）`);
    process.exit(1);
  }
  console.log('[check:release] 结论: PASSED');
}

if (process.argv[1]?.endsWith('release-gate.mjs')) {
  main();
}
