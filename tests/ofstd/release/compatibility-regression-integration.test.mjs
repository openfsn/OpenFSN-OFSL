import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { parseCompatibilityArgs, readHistorical, runCompatibilityRegression } from './check-compatibility-regression.mjs';
import { runCompatibilityCommands } from './compatibility-regression-model.mjs';
import { OFSTD_V08_RECOVERY_CANDIDATE } from '../migration/prerequisite-model.mjs';
import { repoRoot } from '../../../scripts/release/lib/release-utils.mjs';

const COMMIT = 'a'.repeat(40);
const TEST_TOOL_VERSIONS = {
  compiler: { command: 'test-compiler', version: '1', sourceDigest: 'b'.repeat(64) },
  generator: { command: 'test-generator', version: '1', sourceDigest: 'b'.repeat(64) },
  runtime: { command: 'test-runtime', version: '1', sourceDigest: 'b'.repeat(64) },
  emscripten: {
    command: 'test-emcc', version: '1', sourceDigest: 'b'.repeat(64),
    path: 'C:/emsdk/emcc.exe', root: 'C:/emsdk', rootDigest: 'b'.repeat(64),
    emcc: { path: 'C:/emsdk/emcc.exe', version: '1', sourceDigest: 'b'.repeat(64) },
    emxx: { path: 'C:/emsdk/em++.exe', version: '1', sourceDigest: 'b'.repeat(64) },
    cmake: { path: 'C:/emsdk/Emscripten.cmake', sourceDigest: 'b'.repeat(64) },
  },
  node: { command: 'test-node', version: '1', sourceDigest: 'b'.repeat(64) },
  cmake: { command: 'test-cmake', version: '1', sourceDigest: 'b'.repeat(64) },
};

test('formal compatibility command 必须是本次完整 run，不能把 --readback 当作 formal producer', () => {
  assert.deepEqual(parseCompatibilityArgs(['--version', '1.0.0', '--against=0.8.0']), {
    readback: false,
    version: '1.0.0',
    against: '0.8.0',
    error: null,
  });
  assert.deepEqual(parseCompatibilityArgs(['--readback']), {
    readback: true,
    version: '1.0.0',
    against: '0.8.0',
    error: null,
  });
  assert.deepEqual(parseCompatibilityArgs(['--version', '2.0.0', '--against=0.8.0']), {
    readback: false,
    version: '2.0.0',
    against: '0.8.0',
    error: null,
  });
  assert.match(parseCompatibilityArgs(['--version', 'not-semver']).error, /SemVer/);
  assert.match(parseCompatibilityArgs(['--version', '2.0.0', '--against=0.9.0']).error, /0.8.0/);
});

test('历史 consumer 只允许 candidate tree，缺失归档不得回退 current manifest', () => {
  const historical = readHistorical({
    readGitTreeJson: () => null,
    readGitTreeBytes: () => null,
  });
  assert.equal(historical.source.candidateCommit, OFSTD_V08_RECOVERY_CANDIDATE);
  assert.equal(historical.source.consumerManifestPath, null);
  assert.equal(historical.consumerManifest, null);
});

test('current 1.0 consumer manifest 不得冒充历史 v0.8', () => {
  const historical = readHistorical({
    readGitTreeJson: (_commit, path) => path.endsWith('consumer-manifest.json')
      ? {
        schemaVersion: 'ofsl-consumer-manifest@1',
        modules: [{ id: 'foundation' }],
        packages: [{ version: '1.0.0', artifact: { path: 'dist/_artifacts/openfsn-ofstd-1.0.0.tgz' } }],
      }
      : null,
    readGitTreeBytes: () => null,
  });
  assert.equal(historical.consumerEvidence.status, 'blocked');
  assert.equal(historical.consumerManifest, null);
  assert.equal(historical.source.archiveCommit, null);
});

test('历史报告与 package bytes 必须来自明确 archive tree，并声明绑定 source candidate', () => {
  const archiveCommit = 'e'.repeat(40);
  const packagePath = 'dist/_artifacts/openfsn-ofsl-0.8.0.tgz';
  const treeJson = new Map([
    [`${archiveCommit}:${'reports/release/0.8.0/ofstd_acceptance_report.json'}`, {
      version: '0.8.0', module: 'ofstd', candidateCommit: OFSTD_V08_RECOVERY_CANDIDATE,
    }],
    [`${archiveCommit}:${'reports/release/0.8.0/artifact_manifest.json'}`, {
      version: '0.8.0', gitCommit: OFSTD_V08_RECOVERY_CANDIDATE,
      artifacts: [{ path: packagePath, sha256: 'a'.repeat(64), sizeBytes: 3 }],
    }],
    [`${archiveCommit}:${'reports/release/0.8.0/consumer-manifest.json'}`, {
      schemaVersion: 'ofsl-consumer-manifest@1', modules: [{ id: 'foundation' }],
      packages: [{ version: '0.8.0', artifact: { path: packagePath } }],
    }],
  ]);
  const historical = readHistorical({
    historicalArchiveCommits: [archiveCommit],
    readGitTreeJson: (commit, path) => treeJson.get(`${commit}:${path}`) ?? null,
    readGitTreeBytes: (commit, path) => commit === archiveCommit && path === packagePath ? Buffer.from('pkg') : null,
  });
  assert.equal(historical.source.candidateCommit, OFSTD_V08_RECOVERY_CANDIDATE);
  assert.equal(historical.source.archiveCommit, archiveCommit);
  assert.equal(historical.artifactEvidence[0].source, 'archive-tree');
  assert.equal(historical.artifactEvidence[0].sourceCandidateCommit, OFSTD_V08_RECOVERY_CANDIDATE);
  assert.equal(historical.consumerEvidence.commit, archiveCommit);
  assert.equal(historical.consumerEvidence.sourceCandidateCommit, OFSTD_V08_RECOVERY_CANDIDATE);
});

test('明确 archive tree 缺 package bytes 必须保持 blocked，不得回退当前 checkout', () => {
  const archiveCommit = 'f'.repeat(40);
  const packagePath = 'dist/_artifacts/openfsn-ofsl-0.8.0.tgz';
  const historical = readHistorical({
    historicalArchiveCommits: [archiveCommit],
    readGitTreeJson: (commit, path) => {
      if (commit !== archiveCommit) throw new Error('不得读取非 archive tree');
      if (path.endsWith('ofstd_acceptance_report.json')) return { version: '0.8.0', module: 'ofstd', candidateCommit: OFSTD_V08_RECOVERY_CANDIDATE };
      if (path.endsWith('artifact_manifest.json')) return { version: '0.8.0', gitCommit: OFSTD_V08_RECOVERY_CANDIDATE, artifacts: [{ path: packagePath, sha256: 'a'.repeat(64), sizeBytes: 3 }] };
      if (path.endsWith('consumer-manifest.json')) return { schemaVersion: 'ofsl-consumer-manifest@1', modules: [{ id: 'foundation' }], packages: [{ version: '0.8.0', artifact: { path: packagePath } }] };
      return null;
    },
    readGitTreeBytes: (commit) => {
      if (commit !== archiveCommit) throw new Error('不得读取非 archive tree');
      return null;
    },
  });
  assert.equal(historical.source.archiveCommit, archiveCommit);
  assert.equal(historical.consumerEvidence.status, 'blocked');
  assert.equal(historical.artifactEvidence[0].exists, false);
});

test('clean temp Git fixture 可绑定单一 source commit 并完成 lane 集成', () => {
  const fixture = mkdtempSync(resolve(repoRoot, 'temp/compatibility-regression-git-'));
  try {
    execFileSync('git', ['init', '--quiet'], { cwd: fixture, windowsHide: true });
    execFileSync('git', ['config', 'user.email', 'compatibility@example.invalid'], { cwd: fixture, windowsHide: true });
    execFileSync('git', ['config', 'user.name', 'compatibility-test'], { cwd: fixture, windowsHide: true });
    writeFileSync(resolve(fixture, 'fixture.txt'), 'clean fixture\n', 'utf8');
    execFileSync('git', ['add', 'fixture.txt'], { cwd: fixture, windowsHide: true });
    execFileSync('git', ['commit', '--quiet', '-m', 'fixture'], { cwd: fixture, windowsHide: true });
    const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: fixture, encoding: 'utf8', windowsHide: true }).trim();
    const lanes = runCompatibilityCommands({
      candidateCommit: commit,
      executeProcess: () => ({ status: 0, stdout: 'fixture lane passed', stderr: '' }),
      readCommit: () => execFileSync('git', ['rev-parse', 'HEAD'], { cwd: fixture, encoding: 'utf8', windowsHide: true }).trim(),
      readWorktreeStatus: () => execFileSync('git', ['status', '--porcelain'], { cwd: fixture, encoding: 'utf8', windowsHide: true }).trim(),
    });
    assert.equal(lanes.length, 3);
    assert.ok(lanes.every((lane) => lane.status === 'passed' && lane.candidateCommit === commit && lane.observedCommit === commit));
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});

test('正式 checker 在 dirty checkout fail-closed 且不执行 lane、不写 receipt', () => {
  let executeCount = 0;
  let writeCount = 0;
  const result = runCompatibilityRegression({
    readCommit: () => COMMIT,
    readWorktreeStatus: () => ' M collaborator-change.mjs',
    executeProcess: () => {
      executeCount += 1;
      return { status: 0, stdout: '', stderr: '' };
    },
    writeReceipt: () => {
      writeCount += 1;
      return 'unexpected-receipt';
    },
    readJson: () => null,
  });

  assert.equal(result.result.status, 'NO-GO');
  assert.equal(result.wroteReceipt, false);
  assert.equal(result.receiptPath, null);
  assert.equal(executeCount, 0);
  assert.equal(writeCount, 0);
  assert.match(result.result.reasons.join('\n'), /dirty|clean|非 clean/i);
});

test('clean source 上真实 lane 失败必须写入 NO-GO receipt 并保留 blocker，不依赖本机 EMSDK', () => {
  let writeCount = 0;
  const events = [];
  const readJson = (path) => {
    if (path.endsWith('ofstd_acceptance_report.json')) {
      return {
        version: '0.8.0',
        module: 'ofstd',
        candidateCommit: COMMIT,
        result: { status: 'GO', reasons: [] },
        releaseGate: { status: 'passed', exitCode: 0 },
      };
    }
    if (path.endsWith('artifact_manifest.json')) {
      return { version: '0.8.0', gitCommit: OFSTD_V08_RECOVERY_CANDIDATE, artifacts: [{ path: 'x' }] };
    }
    if (path.endsWith('consumer-manifest.json')) {
      return { schemaVersion: 'ofsl-consumer-manifest@1', modules: [{ id: 'foundation' }] };
    }
    return null;
  };
  const output = runCompatibilityRegression({
    readCommit: () => COMMIT,
    readWorktreeStatus: () => '',
    executeProcess: () => { events.push('run'); return { status: 17, stdout: '', stderr: '真实环境失败' }; },
    readJson,
    toolVersions: TEST_TOOL_VERSIONS,
    writeReceipt: (receipt) => {
      events.push('write');
      writeCount += 1;
      assert.equal(receipt.result.status, 'NO-GO');
      assert.match(receipt.result.reasons.join('\n'), /未通过|failed|not-run/i);
      return 'temp/ofstd-release/1.0.0/evidence/compat/compatibility-regression-receipt.json';
    },
  });

  assert.equal(output.result.status, 'NO-GO');
  assert.equal(output.wroteReceipt, true);
  assert.equal(writeCount, 1);
  assert.deepEqual(events, ['run', 'write']);
});
