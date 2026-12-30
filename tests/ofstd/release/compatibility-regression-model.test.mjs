import assert from 'node:assert/strict';
import test from 'node:test';

import {
  COMPATIBILITY_COMMANDS,
  createCompatibilityReceipt,
  runCompatibilityCommands,
  validateCompatibilityEvidence,
  validateCompatibilityReceipt,
} from './compatibility-regression-model.mjs';
import { OFSTD_EVIDENCE_COMMANDS } from '../check-full-acceptance.mjs';
import { POST_MIGRATION_COMMANDS } from '../migration/post-migration-model.mjs';
import { OFSTD_V08_RECOVERY_CANDIDATE } from '../migration/prerequisite-model.mjs';
import { sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';

const CURRENT_COMMIT = 'a'.repeat(40);
const HISTORICAL_ARCHIVE_COMMIT = 'e'.repeat(40);
const TEST_TOOL_VERSIONS = {
  compiler: { command: 'test-compiler', version: '1', sourceDigest: 'b'.repeat(64) },
  generator: { command: 'test-generator', version: '1', sourceDigest: 'b'.repeat(64) },
  runtime: { command: 'test-runtime', version: '1', sourceDigest: 'b'.repeat(64) },
  emscripten: { command: 'test-emcc', version: '1', sourceDigest: 'b'.repeat(64), path: 'C:/emsdk/emcc.exe', root: 'C:/emsdk', rootDigest: 'b'.repeat(64), emcc: { path: 'C:/emsdk/emcc.exe', version: '1', sourceDigest: 'b'.repeat(64) }, emxx: { path: 'C:/emsdk/em++.exe', version: '1', sourceDigest: 'b'.repeat(64) }, cmake: { path: 'C:/emsdk/Emscripten.cmake', sourceDigest: 'b'.repeat(64) } },
  node: { command: 'test-node', version: '1', sourceDigest: 'b'.repeat(64) },
  cmake: { command: 'test-cmake', version: '1', sourceDigest: 'b'.repeat(64) },
};

function passingEvidence() {
  return OFSTD_EVIDENCE_COMMANDS.map((command) => ({
    level: command.level,
    path: command.path,
    args: [...command.args],
    command: `node ${command.path}${command.args.length > 0 ? ` ${command.args.join(' ')}` : ''}`,
    status: 'passed',
    exitCode: 0,
    commit: CURRENT_COMMIT,
    observedCommit: CURRENT_COMMIT,
    worktreeStatus: '',
    summary: command.path.includes('matrix')
      ? '[OFSTD SDK runtime matrix] frozenTargets=node,php,java,python defaultStarted=none cleanup=verified'
      : '',
  }));
}

function passingPostMigrationCommands() {
  return POST_MIGRATION_COMMANDS.map((command) => ({
    id: command.id,
    command: `node ${command.args.join(' ')}`,
    status: 'passed',
    exitCode: 0,
    candidateCommit: CURRENT_COMMIT,
    observedCommit: CURRENT_COMMIT,
    worktreeStatus: '',
    stdout: command.id === 'ofstd-aggregate-matrix'
      ? '[OFSTD SDK runtime matrix] frozenTargets=node,php,java,python defaultStarted=none cleanup=verified'
      : '',
  }));
}

function validInput(overrides = {}) {
  return {
    candidateCommit: CURRENT_COMMIT,
    currentCommit: CURRENT_COMMIT,
    initialWorktreeStatus: '',
    worktreeStatus: '',
    toolVersions: TEST_TOOL_VERSIONS,
    lanes: COMPATIBILITY_COMMANDS.map((command) => ({
      id: command.id,
      command: `node ${command.args.join(' ')}`,
      status: 'passed',
      exitCode: 0,
      candidateCommit: CURRENT_COMMIT,
      observedCommit: CURRENT_COMMIT,
      worktreeStatus: '',
    })),
    historical: {
      source: {
        candidateCommit: OFSTD_V08_RECOVERY_CANDIDATE,
        archiveCommit: HISTORICAL_ARCHIVE_COMMIT,
        acceptancePath: 'reports/release/0.8.0/ofstd_acceptance_report.json',
        artifactManifestPath: 'reports/release/0.8.0/artifact_manifest.json',
        consumerManifestPath: 'reports/release/0.8.0/consumer-manifest.json',
      },
      v08Acceptance: {
        version: '0.8.0',
        module: 'ofstd',
        candidateCommit: OFSTD_V08_RECOVERY_CANDIDATE,
        result: { status: 'GO', reasons: [] },
        releaseGate: { status: 'passed', exitCode: 0 },
      },
      artifactManifest: {
        version: '0.8.0',
        gitCommit: OFSTD_V08_RECOVERY_CANDIDATE,
        artifacts: [
          { path: 'dist/sdk/consumer/README.md', sha256: 'b'.repeat(64), sizeBytes: 1 },
          { path: 'dist/_artifacts/openfsn-ofsl-0.8.0.tgz', sha256: 'c'.repeat(64), sizeBytes: 1 },
        ],
      },
      consumerManifest: {
        schemaVersion: 'ofsl-consumer-manifest@1',
        modules: [{ id: 'foundation', sdkTargets: ['ts', 'cpp_sdk'] }],
        packages: [{
          name: '@openfsn/ofsl',
          version: '0.8.0',
          artifact: { path: 'dist/_artifacts/openfsn-ofsl-0.8.0.tgz' },
        }],
      },
      consumerEvidence: {
        command: 'node tests/build/check-independent-install.mjs --version 0.8.0 --module ofstd',
        commit: HISTORICAL_ARCHIVE_COMMIT,
        sourceCandidateCommit: OFSTD_V08_RECOVERY_CANDIDATE,
        status: 'ready',
        artifacts: [{
          path: 'dist/_artifacts/openfsn-ofsl-0.8.0.tgz',
          source: 'archive-tree',
          archiveCommit: HISTORICAL_ARCHIVE_COMMIT,
          sourceCandidateCommit: OFSTD_V08_RECOVERY_CANDIDATE,
          exists: true,
          sha256: 'c'.repeat(64),
          sizeBytes: 1,
        }],
      },
      artifactEvidence: [
        { path: 'dist/sdk/consumer/README.md', source: 'archive-tree', archiveCommit: HISTORICAL_ARCHIVE_COMMIT, sourceCandidateCommit: OFSTD_V08_RECOVERY_CANDIDATE, exists: true, sha256: 'b'.repeat(64), sizeBytes: 1 },
        { path: 'dist/_artifacts/openfsn-ofsl-0.8.0.tgz', source: 'archive-tree', archiveCommit: HISTORICAL_ARCHIVE_COMMIT, sourceCandidateCommit: OFSTD_V08_RECOVERY_CANDIDATE, exists: true, sha256: 'c'.repeat(64), sizeBytes: 1 },
      ],
    },
    reports: {
      v08Acceptance: {
        version: '0.8.0',
        module: 'ofstd',
        baseline: '0.8.0',
        candidateCommit: CURRENT_COMMIT,
        environment: {
          worktreeStatus: '',
          configuration: {
            activeTargets: ['ts', 'cpp_sdk'],
            activeAdapters: ['wasm', 'cpp'],
            frozenTargets: ['node', 'php', 'java', 'python'],
          },
        },
        manifest: { gitCommit: CURRENT_COMMIT },
        releaseGate: { status: 'passed', exitCode: 0 },
        evidence: passingEvidence(),
        result: { status: 'GO', reasons: [] },
      },
      v09Migration: {
        schemaVersion: '1.0.0',
        version: '0.9.0',
        module: 'ofstd',
        candidateCommit: CURRENT_COMMIT,
        worktreeStatus: '',
        toolVersions: { node: process.version },
        commands: passingPostMigrationCommands(),
        result: { status: 'GO', reasons: [] },
      },
    },
    ...overrides,
  };
}

test('兼容回归模型要求 v0.8/v0.9 formal lane 完整实跑', () => {
  const result = validateCompatibilityEvidence(validInput(), {
    validateV08Formal: () => ({ status: 'GO', reasons: [] }),
  });
  assert.equal(result.status, 'GO');
  assert.deepEqual(result.coverage.missing, []);
  assert.equal(result.coverage.v08EvidenceCount, OFSTD_EVIDENCE_COMMANDS.length);
  assert.equal(result.coverage.v09CommandCount, POST_MIGRATION_COMMANDS.length);
});

test('缺少 formal lane 必须 fail-closed', () => {
  const input = validInput({ lanes: validInput().lanes.slice(0, 1) });
  const result = validateCompatibilityEvidence(input);
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /lane.*缺失|缺少.*lane/i);
});

test('required lane skip/not-run 必须 fail-closed', () => {
  const lanes = validInput().lanes.map((lane, index) => index === 1 ? { ...lane, status: 'skipped', exitCode: null } : lane);
  const result = validateCompatibilityEvidence(validInput({ lanes }));
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /skipped|not-run|未通过/i);
});

test('历史 v0.8 receipt 不是合法候选必须 fail-closed', () => {
  const historical = validInput().historical;
  const result = validateCompatibilityEvidence(validInput({
    historical: {
      ...historical,
      v08Acceptance: { ...historical.v08Acceptance, candidateCommit: 'c'.repeat(40) },
    },
  }));
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /历史.*候选|v0\.8.*candidate/i);
});

test('历史 source 缺明确 archive tree commit 必须 fail-closed', () => {
  const historical = validInput().historical;
  const result = validateCompatibilityEvidence(validInput({
    historical: {
      ...historical,
      source: { ...historical.source, archiveCommit: null },
    },
  }));
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /archive.*tree|归档/i);
});

test('candidate-tree consumer manifest tamper 必须 fail-closed', () => {
  const historical = validInput().historical;
  const result = validateCompatibilityEvidence(validInput({
    historical: {
      ...historical,
      consumerManifest: {
        ...historical.consumerManifest,
        packages: [{ version: '1.0.0', artifact: { path: 'dist/_artifacts/openfsn-ofstd-1.0.0.tgz' } }],
      },
    },
  }), { validateV08Formal: () => ({ status: 'GO', reasons: [] }) });
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /candidate|v0\.8\.0|materialized/i);
});

test('candidate artifact manifest path/hash/size tamper 必须 fail-closed', () => {
  const historical = validInput().historical;
  const result = validateCompatibilityEvidence(validInput({
    historical: {
      ...historical,
      artifactManifest: {
        ...historical.artifactManifest,
        artifacts: historical.artifactManifest.artifacts.map((item, index) => index === 0
          ? { ...item, path: 'dist/sdk/consumer/tampered.txt', sha256: 'd'.repeat(64), sizeBytes: 99 }
          : item),
      },
    },
  }), { validateV08Formal: () => ({ status: 'GO', reasons: [] }) });
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /artifact.*(缺失|匹配)|candidate/i);
});

test('candidate package bytes tamper 必须 fail-closed', () => {
  const historical = validInput().historical;
  const result = validateCompatibilityEvidence(validInput({
    historical: {
      ...historical,
      artifactEvidence: historical.artifactEvidence.map((item) => item.path.includes('.tgz')
        ? { ...item, sha256: 'e'.repeat(64), sizeBytes: 2 }
        : item),
    },
  }), { validateV08Formal: () => ({ status: 'GO', reasons: [] }) });
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /package|bytes|digest|size/i);
});

test('formal report 与当前 source commit 不一致必须 fail-closed', () => {
  const result = validateCompatibilityEvidence(validInput({
    reports: {
      ...validInput().reports,
      v09Migration: { ...validInput().reports.v09Migration, candidateCommit: 'd'.repeat(40) },
    },
  }));
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /commit.*漂移|不一致|绑定/i);
});

test('receipt digest 篡改必须被 readback 拒绝', () => {
  const receipt = createCompatibilityReceipt(validInput());
  assert.equal(Object.hasOwn(receipt, 'lanes'), false);
  const tampered = { ...receipt, coverage: { ...receipt.coverage, v09CommandCount: 0 } };
  const result = validateCompatibilityReceipt(tampered, {
    currentCommit: CURRENT_COMMIT,
    liveWorktreeStatus: '',
  });
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /digest|摘要/i);
});

test('兼容 receipt 顶层 lanes 投影漂移必须被 readback 拒绝', () => {
  const receipt = createCompatibilityReceipt(validInput());
  const payload = { ...receipt, lanes: receipt.observation.lanes.slice(0, 1) };
  const { receiptDigest: _digest, ...withoutDigest } = payload;
  const result = validateCompatibilityReceipt({
    ...withoutDigest,
    receiptDigest: sha256OfCanonicalJson(withoutDigest),
  }, { currentCommit: CURRENT_COMMIT, liveWorktreeStatus: '' });
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /顶层 lanes|observation\.lanes/i);
});

test('receipt historical summary 漂移必须被 observation 重算拒绝', () => {
  const receipt = createCompatibilityReceipt(validInput());
  const { receiptDigest: _digest, ...payload } = receipt;
  const tampered = { ...payload, historical: { ...payload.historical, v08ConsumerManifestDigest: 'f'.repeat(64) } };
  const result = validateCompatibilityReceipt({
    ...tampered,
    receiptDigest: sha256OfCanonicalJson(tampered),
  }, { currentCommit: CURRENT_COMMIT, liveWorktreeStatus: '' });
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /historical summary|重算|observation/i);
});

test('旧 receipt commit 与当前 source 不一致必须被 readback 拒绝', () => {
  const receipt = createCompatibilityReceipt(validInput());
  const oldReceipt = {
    ...receipt,
    candidateCommit: 'b'.repeat(40),
  };
  const result = validateCompatibilityReceipt(oldReceipt, {
    currentCommit: CURRENT_COMMIT,
    liveWorktreeStatus: '',
  });
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /commit.*不一致|source/i);
});

test('重算 digest 后删除 observation lane 仍必须被 readback 拒绝', () => {
  const receipt = createCompatibilityReceipt(validInput());
  const { receiptDigest: _digest, ...payload } = receipt;
  const tampered = {
    ...payload,
    observation: {
      ...(payload.observation ?? {}),
      lanes: (payload.observation?.lanes ?? []).slice(0, 1),
    },
  };
  const result = validateCompatibilityReceipt({
    ...tampered,
    receiptDigest: sha256OfCanonicalJson(tampered),
  }, { currentCommit: CURRENT_COMMIT, liveWorktreeStatus: '' });
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /lane.*缺失|observation|formal/i);
});

test('重算 digest 后删除 observation audit 仍必须被 readback 拒绝', () => {
  const input = validInput({
    reports: {
      ...validInput().reports,
      v08ArtifactManifest: { version: '0.8.0', gitCommit: CURRENT_COMMIT, artifacts: [{ path: 'x', sha256: 'e'.repeat(64), sizeBytes: 1 }] },
      v08AuditReport: { status: 'GO', findings: [], audit_report: true },
      v08ConsumerManifest: { schemaVersion: 'ofsl-consumer-manifest@1', modules: [{ id: 'foundation' }] },
    },
  });
  const receipt = createCompatibilityReceipt(input);
  const { receiptDigest: _digest, ...payload } = receipt;
  const tampered = {
    ...payload,
    observation: {
      ...payload.observation,
      reports: { ...payload.observation.reports, v08AuditReport: null },
    },
  };
  const result = validateCompatibilityReceipt({
    ...tampered,
    receiptDigest: sha256OfCanonicalJson(tampered),
  }, { currentCommit: CURRENT_COMMIT, liveWorktreeStatus: '' });
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /audit|formal|missing/i);
});

test('旧 consumer materialized package 缺失必须 fail-closed', () => {
  const historical = validInput().historical;
  const result = validateCompatibilityEvidence(validInput({
    historical: {
      ...historical,
      consumerEvidence: { ...historical.consumerEvidence, status: 'blocked', artifacts: [] },
    },
  }), { validateV08Formal: () => ({ status: 'GO', reasons: [] }) });
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /consumer|materialized|independent-install/i);
});

test('root registry frozen target 集合漂移必须 fail-closed', () => {
  const input = validInput();
  input.reports.v08Acceptance.environment.configuration.frozenTargets = ['node'];
  const result = validateCompatibilityEvidence(input, {
    validateV08Formal: () => ({ status: 'GO', reasons: [] }),
  });
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /frozen|registry/i);
});

test('受控 generated output 可归一化，非法 dirty 不可归一化', () => {
  const statuses = [
    ' M reports/release/0.8.0/ofstd_acceptance_report.json',
    ' M forbidden-source.mjs',
  ];
  let statusIndex = 0;
  const lanes = runCompatibilityCommands({
    candidateCommit: CURRENT_COMMIT,
    executeProcess: () => ({ status: 0, stdout: '', stderr: '' }),
    readCommit: () => CURRENT_COMMIT,
    readWorktreeStatus: () => statuses[Math.min(statusIndex++, statuses.length - 1)],
  });
  assert.equal(lanes[0].worktreeStatus, '');
  assert.notEqual(lanes[1].worktreeStatus, '');
});

test('dirty source 必须 fail-closed', () => {
  const result = validateCompatibilityEvidence(validInput({
    initialWorktreeStatus: ' M tests/example.mjs',
    worktreeStatus: ' M tests/example.mjs',
  }));
  assert.equal(result.status, 'NO-GO');
  assert.match(result.reasons.join('\n'), /dirty|clean|非 clean/i);
});
