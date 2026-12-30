import assert from 'node:assert/strict';
import test from 'node:test';

import {
  POST_MIGRATION_COMMANDS,
  POST_MIGRATION_VERSION,
  commandLabel,
  createPostMigrationReport,
  runPostMigrationCommands,
  validatePostMigrationReport,
} from './post-migration-model.mjs';

const CANDIDATE = 'b'.repeat(40);
const CLOSEOUT = 'c'.repeat(40);

function passedCommands(overrides = {}) {
  return POST_MIGRATION_COMMANDS.map((command) => ({
    id: command.id,
    command: commandLabel(command),
    status: 'passed',
    exitCode: 0,
    candidateCommit: CANDIDATE,
    observedCommit: CANDIDATE,
    worktreeStatus: '',
    startedAt: '2026-08-20T00:00:00.000Z',
    finishedAt: '2026-08-20T00:00:00.001Z',
    durationMs: 1,
    stdout: '',
    stderr: '',
    ...overrides[command.id],
  }));
}

test('完整 post-migration command 集合通过后只给 regression claim ceiling', () => {
  const report = createPostMigrationReport({
    candidateCommit: CANDIDATE,
    currentCommit: CANDIDATE,
    worktreeStatus: '',
    toolVersions: { node: '22.14.0' },
    commands: passedCommands(),
  });

  assert.equal(report.result.status, 'GO');
  assert.equal(report.result.passedCommands.length, POST_MIGRATION_COMMANDS.length);
  assert.match(report.result.claimCeiling, /post-migration regression/);
});

test('post-migration 必须以只读模式校验 shared harness', () => {
  const harness = POST_MIGRATION_COMMANDS.find((command) => command.id === 'harness');
  assert.deepEqual(harness?.args, ['tests/ofstd/migration/check-harness.mjs', '--check']);
});

test('post-migration 审计必须早于 delivery 产物生成', () => {
  const ids = POST_MIGRATION_COMMANDS.map((command) => command.id);
  assert.ok(ids.indexOf('audit') < ids.indexOf('pack-ofstd'));
  assert.ok(ids.indexOf('audit') < ids.indexOf('materialize-ofstd'));
});

test('post-migration scope checker 依赖的 Memory SDK 必须显式生成', () => {
  const ids = POST_MIGRATION_COMMANDS.map((command) => command.id);
  assert.deepEqual(
    POST_MIGRATION_COMMANDS.find((command) => command.id === 'memory-generator-for-scope')?.args,
    ['scripts/generator/generate-from-idl.mjs', '--module', 'memory'],
  );
  assert.deepEqual(
    POST_MIGRATION_COMMANDS.find((command) => command.id === 'memory-sdk-for-scope')?.args,
    ['scripts/sdk/build-sdk.mjs', '--module', 'memory'],
  );
  assert.ok(ids.indexOf('audit') < ids.indexOf('memory-generator-for-scope'));
  assert.ok(ids.indexOf('memory-generator-for-scope') < ids.indexOf('memory-sdk-for-scope'));
  assert.ok(ids.indexOf('memory-sdk-for-scope') < ids.indexOf('map-set'));
  assert.ok(ids.indexOf('memory-sdk-for-scope') < ids.indexOf('span-view'));
});

test('post-migration full CI 依赖的 Foundation 投影必须显式生成', () => {
  const ids = POST_MIGRATION_COMMANDS.map((command) => command.id);
  assert.deepEqual(
    POST_MIGRATION_COMMANDS.find((command) => command.id === 'foundation-generator-for-ci')?.args,
    ['scripts/generator/generate-from-idl.mjs', '--module', 'foundation'],
  );
  assert.deepEqual(
    POST_MIGRATION_COMMANDS.find((command) => command.id === 'foundation-wasm-for-ci')?.args,
    ['scripts/wasm/build-module-wasm.mjs', '--module', 'foundation'],
  );
  assert.deepEqual(
    POST_MIGRATION_COMMANDS.find((command) => command.id === 'foundation-sdk-for-ci')?.args,
    ['scripts/sdk/build-sdk.mjs', '--module', 'foundation'],
  );
  assert.ok(ids.indexOf('audit') < ids.indexOf('foundation-generator-for-ci'));
  assert.ok(ids.indexOf('foundation-generator-for-ci') < ids.indexOf('foundation-wasm-for-ci'));
  assert.ok(ids.indexOf('foundation-generator-for-ci') < ids.indexOf('foundation-sdk-for-ci'));
  assert.ok(ids.indexOf('foundation-wasm-for-ci') < ids.indexOf('ci-full'));
  assert.ok(ids.indexOf('foundation-sdk-for-ci') < ids.indexOf('ci-full'));
});

test('post-migration full CI 依赖的 Numeric/Math/Binary 投影必须显式生成', () => {
  const ids = POST_MIGRATION_COMMANDS.map((command) => command.id);
  for (const moduleName of ['numeric', 'math', 'binary']) {
    assert.deepEqual(
      POST_MIGRATION_COMMANDS.find((command) => command.id === `${moduleName}-generator-for-ci`)?.args,
      ['scripts/generator/generate-from-idl.mjs', '--module', moduleName],
    );
    assert.deepEqual(
      POST_MIGRATION_COMMANDS.find((command) => command.id === `${moduleName}-wasm-for-ci`)?.args,
      ['scripts/wasm/build-module-wasm.mjs', '--module', moduleName],
    );
    assert.deepEqual(
      POST_MIGRATION_COMMANDS.find((command) => command.id === `${moduleName}-sdk-for-ci`)?.args,
      ['scripts/sdk/build-sdk.mjs', '--module', moduleName],
    );
    assert.ok(ids.indexOf('audit') < ids.indexOf(`${moduleName}-generator-for-ci`));
    assert.ok(ids.indexOf(`${moduleName}-generator-for-ci`) < ids.indexOf(`${moduleName}-wasm-for-ci`));
    assert.ok(ids.indexOf(`${moduleName}-generator-for-ci`) < ids.indexOf(`${moduleName}-sdk-for-ci`));
    assert.ok(ids.indexOf(`${moduleName}-wasm-for-ci`) < ids.indexOf('ci-full'));
    assert.ok(ids.indexOf(`${moduleName}-sdk-for-ci`) < ids.indexOf('ci-full'));
  }
});

test('post-migration sanitizer 和 stress 依赖的 OFSTD 全单元投影必须显式生成', () => {
  const ids = POST_MIGRATION_COMMANDS.map((command) => command.id);
  const projections = [
    ['foundation', 'foundation-generator-for-ci', 'foundation-wasm-for-ci', 'foundation-sdk-for-ci'],
    ['numeric', 'numeric-generator-for-ci', 'numeric-wasm-for-ci', 'numeric-sdk-for-ci'],
    ['math', 'math-generator-for-ci', 'math-wasm-for-ci', 'math-sdk-for-ci'],
    ['binary', 'binary-generator-for-ci', 'binary-wasm-for-ci', 'binary-sdk-for-ci'],
    ['memory', 'memory-generator-for-scope', 'memory-wasm-for-regression', 'memory-sdk-for-scope'],
    ['collections', 'collections-generator-for-regression', 'collections-wasm-for-regression', 'collections-sdk-for-regression'],
    ['time', 'time-generator-for-regression', 'time-wasm-for-regression', 'time-sdk-for-regression'],
    ['deterministic_random', 'deterministic-random-generator-for-regression', 'deterministic-random-wasm-for-regression', 'deterministic-random-sdk-for-regression'],
    ['atomic', 'atomic-generator-for-regression', 'atomic-wasm-for-regression', 'atomic-sdk-for-regression'],
    ['synchronization', 'synchronization-generator-for-regression', 'synchronization-wasm-for-regression', 'synchronization-sdk-for-regression'],
    ['execution', 'execution-generator-for-regression', 'execution-wasm-for-regression', 'execution-sdk-for-regression'],
  ];
  for (const [moduleName, generatorId, wasmId, sdkId] of projections) {
    assert.deepEqual(
      POST_MIGRATION_COMMANDS.find((command) => command.id === generatorId)?.args,
      ['scripts/generator/generate-from-idl.mjs', '--module', moduleName],
    );
    assert.deepEqual(
      POST_MIGRATION_COMMANDS.find((command) => command.id === wasmId)?.args,
      ['scripts/wasm/build-module-wasm.mjs', '--module', moduleName],
    );
    assert.deepEqual(
      POST_MIGRATION_COMMANDS.find((command) => command.id === sdkId)?.args,
      ['scripts/sdk/build-sdk.mjs', '--module', moduleName],
    );
    assert.ok(ids.indexOf(generatorId) < ids.indexOf(wasmId));
    assert.ok(ids.indexOf(generatorId) < ids.indexOf(sdkId));
    assert.ok(ids.indexOf(wasmId) < ids.indexOf('ci-full'));
    assert.ok(ids.indexOf(sdkId) < ids.indexOf('ci-full'));
    assert.ok(ids.indexOf(wasmId) < ids.indexOf('ofstd-sanitizer'));
    assert.ok(ids.indexOf(sdkId) < ids.indexOf('ofstd-stress'));
  }
});

test('post-migration full regression 必须覆盖鲁棒性与交付消费者门禁', () => {
  const ids = POST_MIGRATION_COMMANDS.map((command) => command.id);
  assert.deepEqual(
    POST_MIGRATION_COMMANDS.find((command) => command.id === 'ofstd-aggregate-matrix')?.args,
    ['tests/modules/ofstd/check-matrix.mjs', '--build'],
  );
  assert.deepEqual(
    POST_MIGRATION_COMMANDS.find((command) => command.id === 'ofstd-sanitizer')?.args,
    ['tests/ofstd/sanitizer/check-sanitizers.mjs'],
  );
  assert.deepEqual(
    POST_MIGRATION_COMMANDS.find((command) => command.id === 'ofstd-stress')?.args,
    ['tests/ofstd/stress/check-stress.mjs'],
  );
  assert.deepEqual(
    POST_MIGRATION_COMMANDS.find((command) => command.id === 'fresh-offline-consumer')?.args,
    ['tests/ofstd/consumer/check-fresh-offline.mjs', '--release-version', POST_MIGRATION_VERSION],
  );
  assert.deepEqual(
    POST_MIGRATION_COMMANDS.find((command) => command.id === 'independent-install-ofstd')?.args,
    ['tests/build/check-independent-install.mjs', '--version', POST_MIGRATION_VERSION, '--module', 'ofstd'],
  );
  assert.ok(ids.indexOf('execution-sdk-for-regression') < ids.indexOf('ofstd-aggregate-matrix'));
  assert.ok(ids.indexOf('ofstd-aggregate-matrix') < ids.indexOf('ci-full'));
  assert.ok(ids.indexOf('ci-full') < ids.indexOf('ofstd-sanitizer'));
  assert.ok(ids.indexOf('ci-full') < ids.indexOf('ofstd-stress'));
  assert.ok(ids.indexOf('pack-ofstd') < ids.indexOf('fresh-offline-consumer'));
  assert.ok(ids.indexOf('materialize-ofstd') < ids.indexOf('fresh-offline-consumer'));
  assert.ok(ids.indexOf('pack-ofstd') < ids.indexOf('independent-install-ofstd'));
});

test('缺少任一 required command 必须 NO-GO', () => {
  const report = createPostMigrationReport({
    candidateCommit: CANDIDATE,
    currentCommit: CANDIDATE,
    worktreeStatus: '',
    toolVersions: { node: '22.14.0' },
    commands: passedCommands().filter((command) => command.id !== 'ci-full'),
  });

  assert.equal(report.result.status, 'NO-GO');
  assert.ok(report.result.reasons.some((reason) => reason.includes('缺少 post-migration command：ci-full')));
});

test('post-migration report 可由只含治理文件的 closeout commit 复核', () => {
  const result = validatePostMigrationReport({
    schemaVersion: '1.0.0',
    module: 'ofstd',
    version: POST_MIGRATION_VERSION,
    candidateCommit: CANDIDATE,
    worktreeStatus: '',
    toolVersions: { node: '22.14.0' },
    commands: passedCommands(),
  }, {
    currentCommit: CLOSEOUT,
    isCandidateAncestor: () => true,
    changedFilesSinceCandidate: () => [
      'docs/_tooling/plan/0032-ofstd-v0-9-0-module-migration-gates-plan.md',
      'docs/_tooling/plan/0033-ofstd-v1-0-0-release-plan.md',
      'docs/development/README.md',
      'docs/root/log/0000-index-log.md',
      'docs/root/progress/0000-index-progress.md',
      'reports/release/0.9.0/ofstd_post_migration_report.json',
    ],
  });

  assert.equal(result.status, 'GO');
});

test('post-migration closeout commit 含源码或非祖先必须 NO-GO', () => {
  const report = {
    schemaVersion: '1.0.0',
    module: 'ofstd',
    version: POST_MIGRATION_VERSION,
    candidateCommit: CANDIDATE,
    worktreeStatus: '',
    toolVersions: { node: '22.14.0' },
    commands: passedCommands(),
  };
  const codeChange = validatePostMigrationReport(report, {
    currentCommit: CLOSEOUT,
    isCandidateAncestor: () => true,
    changedFilesSinceCandidate: () => ['tests/ofstd/migration/post-migration-model.mjs'],
  });
  const nonAncestor = validatePostMigrationReport(report, {
    currentCommit: CLOSEOUT,
    isCandidateAncestor: () => false,
    changedFilesSinceCandidate: () => [],
  });

  assert.equal(codeChange.status, 'NO-GO');
  assert.ok(codeChange.reasons.some((reason) => reason.includes('closeout commit 包含非治理文件')));
  assert.equal(nonAncestor.status, 'NO-GO');
  assert.ok(nonAncestor.reasons.some((reason) => reason.includes('不是 report candidate') && reason.includes('的后继')));
});

test('命令 worktree allowlist 必须在命令执行后解析', () => {
  let commandRan = false;
  const commands = runPostMigrationCommands({
    commands: [{ id: 'materialize-ofstd', args: ['scripts/ok.mjs'] }],
    candidateCommit: CANDIDATE,
    executeProcess: () => {
      commandRan = true;
      return { status: 0, stdout: '', stderr: '' };
    },
    readCommit: () => CANDIDATE,
    readWorktreeStatus: () => '?? dist/generated.txt',
    allowedPaths: () => {
      assert.equal(commandRan, true);
      return ['dist/generated.txt'];
    },
  });

  assert.equal(commands[0].worktreeStatus, '');
});

test('命令 worktree allowlist 不得吸收 tracked generated dirty 或未知文件', () => {
  const commands = runPostMigrationCommands({
    commands: [{ id: 'materialize-ofstd', args: ['scripts/ok.mjs'] }],
    candidateCommit: CANDIDATE,
    executeProcess: () => ({ status: 0, stdout: '', stderr: '' }),
    readCommit: () => CANDIDATE,
    readWorktreeStatus: () => [
      ' M dist/ts/foundation/Foundation.ts',
      '?? dist/ts/foundation/Foundation.js',
      '?? dist/ts/foundation/unknown.txt',
    ].join('\n'),
    allowedPaths: () => ['dist/ts/foundation/Foundation.ts', 'dist/ts/foundation/Foundation.js'],
  });

  assert.match(commands[0].worktreeStatus, /Foundation\.ts/);
  assert.match(commands[0].worktreeStatus, /unknown\.txt/);
  assert.doesNotMatch(commands[0].worktreeStatus, /Foundation\.js/);
});

test('失败命令或 command dirty 必须 fail-closed', () => {
  const commands = passedCommands({
    'usage-gate-live': { status: 'failed', exitCode: 1 },
    'pack-ofstd': { worktreeStatus: ' M cpp/core/example.cpp' },
  });
  const result = validatePostMigrationReport({
    schemaVersion: '1.0.0',
    module: 'ofstd',
    version: POST_MIGRATION_VERSION,
    candidateCommit: CANDIDATE,
    worktreeStatus: '',
    toolVersions: { node: '22.14.0' },
    commands,
  }, { currentCommit: CANDIDATE });

  assert.equal(result.status, 'NO-GO');
  assert.ok(result.reasons.some((reason) => reason.includes('required command 未通过：usage-gate-live')));
  assert.ok(result.reasons.some((reason) => reason.includes('command worktreeStatus 非 clean：pack-ofstd')));
});

test('非 run 复核必须读取当前 live worktree 并只允许 report dirty', () => {
  const base = {
    schemaVersion: '1.0.0',
    module: 'ofstd',
    version: POST_MIGRATION_VERSION,
    candidateCommit: CANDIDATE,
    worktreeStatus: '',
    toolVersions: { node: '22.14.0' },
    commands: passedCommands(),
  };
  const reportOnly = validatePostMigrationReport(base, {
    currentCommit: CANDIDATE,
    liveWorktreeStatus: ' M reports/release/0.9.0/ofstd_post_migration_report.json',
  });
  const sourceDirty = validatePostMigrationReport(base, {
    currentCommit: CANDIDATE,
    liveWorktreeStatus: [
      ' M reports/release/0.9.0/ofstd_post_migration_report.json',
      ' M cpp/core/example.cpp',
    ].join('\n'),
  });
  const prefixedReportDirty = validatePostMigrationReport(base, {
    currentCommit: CANDIDATE,
    liveWorktreeStatus: ' M temp/reports/release/0.9.0/ofstd_post_migration_report.json',
  });

  assert.equal(reportOnly.status, 'GO');
  assert.equal(sourceDirty.status, 'NO-GO');
  assert.ok(sourceDirty.reasons.some((reason) => reason.includes('当前 worktree 存在非 report dirty')));
  assert.equal(prefixedReportDirty.status, 'NO-GO');
  assert.ok(prefixedReportDirty.reasons.some((reason) => reason.includes('当前 worktree 存在非 report dirty')));
});

test('command candidate 必须绑定 report candidate 且保持声明顺序', () => {
  const mixedCommit = passedCommands({
    'v0-8-prerequisite': {
      candidateCommit: 'a'.repeat(40),
      observedCommit: 'a'.repeat(40),
    },
  });
  const reversed = passedCommands().toReversed();
  const mixedCommitResult = validatePostMigrationReport({
    schemaVersion: '1.0.0',
    module: 'ofstd',
    version: POST_MIGRATION_VERSION,
    candidateCommit: CANDIDATE,
    worktreeStatus: '',
    toolVersions: { node: '22.14.0' },
    commands: mixedCommit,
  }, { currentCommit: CANDIDATE });
  const reversedResult = validatePostMigrationReport({
    schemaVersion: '1.0.0',
    module: 'ofstd',
    version: POST_MIGRATION_VERSION,
    candidateCommit: CANDIDATE,
    worktreeStatus: '',
    toolVersions: { node: '22.14.0' },
    commands: reversed,
  }, { currentCommit: CANDIDATE });

  assert.equal(mixedCommitResult.status, 'NO-GO');
  assert.ok(mixedCommitResult.reasons.some((reason) => reason.includes('command candidateCommit 未绑定 report candidate')));
  assert.equal(reversedResult.status, 'NO-GO');
  assert.ok(reversedResult.reasons.some((reason) => reason.includes('post-migration command 顺序漂移')));
});

test('重复、未知或漂移 command 文本必须 NO-GO', () => {
  const commands = passedCommands();
  commands.push({ ...commands[0] });
  commands.push({ ...commands[0], id: 'unknown-extra' });
  commands[1] = { ...commands[1], command: 'node wrong.mjs' };
  const result = validatePostMigrationReport({
    schemaVersion: '1.0.0',
    module: 'ofstd',
    version: POST_MIGRATION_VERSION,
    candidateCommit: CANDIDATE,
    worktreeStatus: '',
    toolVersions: { node: '22.14.0' },
    commands,
  }, { currentCommit: CANDIDATE });

  assert.equal(result.status, 'NO-GO');
  assert.ok(result.reasons.some((reason) => reason.includes('post-migration command 重复')));
  assert.ok(result.reasons.some((reason) => reason.includes('未知 post-migration command')));
  assert.ok(result.reasons.some((reason) => reason.includes('command 文本漂移')));
});
