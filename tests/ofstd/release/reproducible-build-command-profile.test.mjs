import assert from 'node:assert/strict';
import test from 'node:test';
import { readRepositoryVersion } from '../../../scripts/lib/ofsl-contract-utils.mjs';
import { buildSandboxEnv } from './check-reproducible-build.mjs';

import {
  HASH_B,
  REPO_ROOT,
  RELEASE_VERSION,
  REPRO_ROOT,
  REQUIRED_SNAPSHOT_SCOPE,
  RUN_ROOT,
  SANDBOX_ROOT,
  compareLaneSnapshots,
  compareReleaseUnitSets,
  lane,
  main,
  normalizeSnapshotPath,
  requiredReproducibleBuildCommands,
  snapshot,
  validateAcceptancePreflight,
  validateCleanCheckoutStatus,
  validateReproducibleBuild,
  validRequest,
} from './reproducible-build-test-fixtures.mjs';

test('普通 release profile 显式绑定每个 lane 的唯一输出根和候选身份', () => {
  const outputRoot = `${SANDBOX_ROOT}/lane-a/temp/repro-output`;
  const commands = requiredReproducibleBuildCommands({ version: '2.8.2', outputRoot, candidateId: 'repro-fixture' });
  assert.equal(commands[0].args[0], 'scripts/build/build-active-profiles.mjs');
  assert.deepEqual(commands[0].args.slice(-6), ['--output-root', outputRoot, '--mode', 'release', '--candidate-id', 'repro-fixture']);
  assert.equal(commands.some((command) => command.args.includes('--candidate-manifest')), false);
  assert.ok(commands.every((command) => command.args.includes('--output-root')));
});

test('工具环境不得重新启用 npm 网络、父仓查找或 stale EMSDK', () => {
  const result = buildSandboxEnv(`${SANDBOX_ROOT}/lane-a`, {
    typescriptEnv: { NODE_PATH: 'D:/other', NODE_OPTIONS: '--require D:/other.js', npm_config_userconfig: 'D:/other.npmrc', Npm_Config_Offline: 'false', NPM_CONFIG_OFFLINE: 'false', NPM_CONFIG_REGISTRY: 'https://example.invalid/', EMSDK_NODE: 'stale' },
    emscriptenEnv: { npm_config_offline: 'false', npm_config_registry: 'https://example.invalid/', EMSDK: 'bound-root', EMCC: 'bound-cc', EMXX: 'bound-cxx' },
  });
  assert.equal(result.NODE_PATH, undefined);
  assert.equal(result.NODE_OPTIONS, undefined);
  assert.equal(result.npm_config_userconfig, undefined);
  assert.equal(result.Npm_Config_Offline, undefined);
  assert.equal(result.NPM_CONFIG_OFFLINE, 'true');
  assert.equal(result.npm_config_offline, 'true');
  assert.equal(result.NPM_CONFIG_REGISTRY, 'http://127.0.0.1:9/');
  assert.equal(result.npm_config_registry, 'http://127.0.0.1:9/');
  assert.equal(result.EMSDK_NODE, undefined);
  assert.deepEqual([result.EMSDK, result.EMCC, result.EMXX], ['bound-root', 'bound-cc', 'bound-cxx']);
});
test('正式 lane 禁止 --skip-build 与预存 dist', () => {
  const skippedCommands = requiredReproducibleBuildCommands().map((spec) => ({
    command: 'node',
    args: [...spec.args],
  }));
  skippedCommands[0].args.push('--skip-build');
  const skipped = validateReproducibleBuild(validRequest({
    lanes: [
      lane('lane-a', `${SANDBOX_ROOT}/lane-a`, {
        buildArgs: ['scripts/sdk/pack.mjs', '--skip-build'],
        commands: skippedCommands,
      }),
      lane('lane-b', `${SANDBOX_ROOT}/lane-b`),
    ],
  }));
  const prebuilt = validateReproducibleBuild(validRequest({
    lanes: [
      lane('lane-a', `${SANDBOX_ROOT}/lane-a`, { preexistingPaths: ['dist/ofstd/ofstd.wasm'] }),
      lane('lane-b', `${SANDBOX_ROOT}/lane-b`),
    ],
  }));

  assert.equal(skipped.status, 'NO-GO');
  assert.ok(skipped.reasons.some((reason) => /skip-build/.test(reason)));
  assert.equal(prebuilt.status, 'NO-GO');
  assert.ok(prebuilt.reasons.some((reason) => /dist|预存/.test(reason)));
});
test('正式 lane 必须绑定真实 pack/materialize/install profile，禁止假 release profile', () => {
  const valid = validateReproducibleBuild(validRequest());
  assert.equal(valid.status, 'GO');

  const missingProfile = lane('lane-a', `${SANDBOX_ROOT}/lane-a`, {
    commands: lane('lane-a', `${SANDBOX_ROOT}/lane-a`).commands.filter(
      (command) => !command.args.includes('scripts/build/build-active-profiles.mjs'),
    ),
  });
  const missingProfileResult = validateReproducibleBuild(validRequest({
    lanes: [missingProfile, lane('lane-b', `${SANDBOX_ROOT}/lane-b`)],
  }));
  assert.equal(missingProfileResult.status, 'NO-GO');
  assert.ok(missingProfileResult.reasons.some((reason) => /profile|build-active-profiles/.test(reason)));

  const forbidden = lane('lane-a', `${SANDBOX_ROOT}/lane-a`, {
    commands: [{ command: 'node', args: ['scripts/build/release.mjs'] }],
  });
  const forbiddenResult = validateReproducibleBuild(validRequest({
    lanes: [forbidden, lane('lane-b', `${SANDBOX_ROOT}/lane-b`)],
  }));
  assert.equal(forbiddenResult.status, 'NO-GO');
  assert.ok(forbiddenResult.reasons.some((reason) => /release\.mjs|假 profile/.test(reason)));

  const forbiddenBuildArgs = lane('lane-a', `${SANDBOX_ROOT}/lane-a`, {
    buildArgs: ['scripts/build/release.mjs'],
  });
  const forbiddenBuildArgsResult = validateReproducibleBuild(validRequest({
    lanes: [forbiddenBuildArgs, lane('lane-b', `${SANDBOX_ROOT}/lane-b`)],
  }));
  assert.equal(forbiddenBuildArgsResult.status, 'NO-GO');
  assert.ok(forbiddenBuildArgsResult.reasons.some((reason) => /buildArgs|release\.mjs|假 profile/.test(reason)));

  const reorderedCommands = lane('lane-a', `${SANDBOX_ROOT}/lane-a`).commands;
  [reorderedCommands[0], reorderedCommands[1]] = [reorderedCommands[1], reorderedCommands[0]];
  const reordered = validateReproducibleBuild(validRequest({
    lanes: [
      lane('lane-a', `${SANDBOX_ROOT}/lane-a`, { commands: reorderedCommands }),
      lane('lane-b', `${SANDBOX_ROOT}/lane-b`),
    ],
  }));
  assert.equal(reordered.status, 'NO-GO');
  assert.ok(reordered.reasons.some((reason) => /顺序|pack|tooling/.test(reason)));

  const wrongExecutable = validateReproducibleBuild(validRequest({
    lanes: [
      lane('lane-a', `${SANDBOX_ROOT}/lane-a`, {
        commands: lane('lane-a', `${SANDBOX_ROOT}/lane-a`).commands.map((command) => ({ ...command, command: 'npm' })),
      }),
      lane('lane-b', `${SANDBOX_ROOT}/lane-b`),
    ],
  }));
  assert.equal(wrongExecutable.status, 'NO-GO');
  assert.ok(wrongExecutable.reasons.some((reason) => /executable|process\.execPath/.test(reason)));
});

test('command profile 严格拒绝额外/冲突参数、非当前 Node 路径和不一致 buildArgs', () => {
  const extraArgument = lane('lane-a', `${SANDBOX_ROOT}/lane-a`);
  extraArgument.commands[0].args.push('--unexpected-safe-flag');
  const extraResult = validateReproducibleBuild(validRequest({
    lanes: [extraArgument, lane('lane-b', `${SANDBOX_ROOT}/lane-b`)],
  }));
  assert.equal(extraResult.status, 'NO-GO');
  assert.ok(extraResult.reasons.some((reason) => /严格匹配|参数/.test(reason)));

  const conflictingVersion = lane('lane-a', `${SANDBOX_ROOT}/lane-a`);
  conflictingVersion.commands[0].args.push('--release-version', '9.9.9');
  const conflictingResult = validateReproducibleBuild(validRequest({
    lanes: [conflictingVersion, lane('lane-b', `${SANDBOX_ROOT}/lane-b`)],
  }));
  assert.equal(conflictingResult.status, 'NO-GO');
  assert.ok(conflictingResult.reasons.some((reason) => /严格匹配|version/.test(reason)));

  const foreignNode = lane('lane-a', `${SANDBOX_ROOT}/lane-a`);
  foreignNode.commands[0].command = 'D:/other/node.exe';
  const foreignNodeResult = validateReproducibleBuild(validRequest({
    lanes: [foreignNode, lane('lane-b', `${SANDBOX_ROOT}/lane-b`)],
  }));
  assert.equal(foreignNodeResult.status, 'NO-GO');
  assert.ok(foreignNodeResult.reasons.some((reason) => /executable|process\.execPath/.test(reason)));

  const mismatchedBuildArgs = lane('lane-a', `${SANDBOX_ROOT}/lane-a`, {
    buildArgs: ['node', 'scripts/sdk/pack.mjs', '--module', 'ofstd', '--release-version', '9.9.9'],
  });
  const mismatchedBuildArgsResult = validateReproducibleBuild(validRequest({
    lanes: [mismatchedBuildArgs, lane('lane-b', `${SANDBOX_ROOT}/lane-b`)],
  }));
  assert.equal(mismatchedBuildArgsResult.status, 'NO-GO');
  assert.ok(mismatchedBuildArgsResult.reasons.some((reason) => /buildArgs|严格/.test(reason)));
});

test('command profile 拒绝危险 quick/skip/frozen 参数', () => {
  const requiredEntries = [
    'scripts/build/build-active-profiles.mjs',
    'scripts/tooling/pack-codegen-kit.mjs',
    'tests/build/check-independent-install.mjs',
  ];
  for (const entry of requiredEntries) {
    const commands = lane('lane-a', `${SANDBOX_ROOT}/lane-a`).commands;
    commands.find((command) => command.args.includes(entry)).args.push('--include-frozen');
    const result = validateReproducibleBuild(validRequest({
      lanes: [
        lane('lane-a', `${SANDBOX_ROOT}/lane-a`, { commands }),
        lane('lane-b', `${SANDBOX_ROOT}/lane-b`),
      ],
    }));
    assert.equal(result.status, 'NO-GO', entry);
    assert.ok(result.reasons.some((reason) => /include-frozen|危险|frozen/.test(reason)), entry);
  }

  for (const flag of ['--skip-prebuild', '--skip-clean', '--quick', '--frozen']) {
    const commands = lane('lane-a', `${SANDBOX_ROOT}/lane-a`).commands;
    commands.find((command) => command.args.includes('scripts/build/build-active-profiles.mjs')).args.push(flag);
    const result = validateReproducibleBuild(validRequest({
      lanes: [
        lane('lane-a', `${SANDBOX_ROOT}/lane-a`, { commands }),
        lane('lane-b', `${SANDBOX_ROOT}/lane-b`),
      ],
    }));
    assert.equal(result.status, 'NO-GO', flag);
    assert.ok(result.reasons.some((reason) => /危险|skip|quick|frozen/.test(reason)), flag);
  }

  const profileWithSkipBuild = lane('lane-a', `${SANDBOX_ROOT}/lane-a`).commands;
  profileWithSkipBuild[0].args.push('--skip-build');
  const profileRejected = validateReproducibleBuild(validRequest({
    lanes: [
      lane('lane-a', `${SANDBOX_ROOT}/lane-a`, { commands: profileWithSkipBuild }),
      lane('lane-b', `${SANDBOX_ROOT}/lane-b`),
    ],
  }));
  assert.equal(profileRejected.status, 'NO-GO');
  assert.ok(profileRejected.reasons.some((reason) => /skip-build|危险/.test(reason)));

  const materializeWithExpectedSkip = validateReproducibleBuild(validRequest());
  assert.equal(materializeWithExpectedSkip.status, 'GO');
});

test('snapshot/output release unit 集合必须与 ofstd profile 恰好一致', () => {
  const expected = ['foundation', 'numeric'];
  const exact = compareReleaseUnitSets(['numeric', 'foundation'], expected);
  const missing = compareReleaseUnitSets(['foundation'], expected);
  const extra = compareReleaseUnitSets(['foundation', 'numeric', 'unexpected'], expected);

  assert.equal(exact.status, 'GO');
  assert.deepEqual(exact.missing, []);
  assert.deepEqual(exact.unexpected, []);
  assert.equal(missing.status, 'NO-GO');
  assert.deepEqual(missing.missing, ['numeric']);
  assert.equal(extra.status, 'NO-GO');
  assert.deepEqual(extra.unexpected, ['unexpected']);
  assert.equal(validateReproducibleBuild(validRequest({
    lanes: [
      lane('lane-a', `${SANDBOX_ROOT}/lane-a`, { snapshot: { ...snapshot(), units: ['foundation'] } }),
      lane('lane-b', `${SANDBOX_ROOT}/lane-b`),
    ],
    releaseUnits: ['foundation', 'numeric'],
  })).status, 'NO-GO');

  assert.equal(compareReleaseUnitSets(['foundation', ''], ['foundation', '']).status, 'NO-GO');
  assert.equal(compareReleaseUnitSets([' foundation'], [' foundation']).status, 'NO-GO');
});

test('snapshot 必须覆盖全部必需 scope', () => {
  const incomplete = snapshot();
  incomplete.scope = incomplete.scope.filter((scope) => scope !== REQUIRED_SNAPSHOT_SCOPE[0]);
  incomplete.files = incomplete.files.filter((file) => file.scope !== REQUIRED_SNAPSHOT_SCOPE[0]);
  const result = validateReproducibleBuild(validRequest({
    lanes: [
      lane('lane-a', `${SANDBOX_ROOT}/lane-a`, { snapshot: incomplete }),
      lane('lane-b', `${SANDBOX_ROOT}/lane-b`),
    ],
  }));

  assert.equal(result.status, 'NO-GO');
  assert.ok(result.reasons.some((reason) => /snapshot|scope|范围/.test(reason)));
});

test('snapshot scope 出现未知项或重复项必须 fail-closed', () => {
  const malformed = snapshot();
  malformed.scope = [...malformed.scope, 'unknown', REQUIRED_SNAPSHOT_SCOPE[0]];
  const result = validateReproducibleBuild(validRequest({
    lanes: [
      lane('lane-a', `${SANDBOX_ROOT}/lane-a`, { snapshot: malformed }),
      lane('lane-b', `${SANDBOX_ROOT}/lane-b`),
    ],
  }));

  assert.equal(result.status, 'NO-GO');
  assert.ok(result.reasons.some((reason) => /未登记|重复|scope/.test(reason)));
});

test('snapshot 路径集合不一致必须 fail-closed', () => {
  const left = snapshot();
  const right = snapshot();
  right.files[0] = { ...right.files[0], path: 'snapshot/ir/changed.bin' };
  const result = compareLaneSnapshots(left, right);

  assert.equal(result.status, 'NO-GO');
  assert.ok(result.reasons.some((reason) => /路径|path|集合/.test(reason)));
});

test('snapshot 同一路径 SHA 不一致必须 fail-closed', () => {
  const left = snapshot();
  const right = snapshot();
  right.files[0] = { ...right.files[0], sha256: HASH_B };
  const result = compareLaneSnapshots(left, right);

  assert.equal(result.status, 'NO-GO');
  assert.ok(result.reasons.some((reason) => /SHA|sha|摘要/.test(reason)));
});

test('缺失任一 lane 或 snapshot 时必须 fail-closed', () => {
  const missingLane = validateReproducibleBuild(validRequest({ lanes: [lane('lane-a', `${SANDBOX_ROOT}/lane-a`)] }));
  const missingSnapshot = validateReproducibleBuild(validRequest({
    lanes: [
      lane('lane-a', `${SANDBOX_ROOT}/lane-a`, { snapshot: null }),
      lane('lane-b', `${SANDBOX_ROOT}/lane-b`),
    ],
  }));

  assert.equal(missingLane.status, 'NO-GO');
  assert.equal(missingSnapshot.status, 'NO-GO');
});

test('畸形 lane 或 root 输入必须返回 NO-GO 而不是抛出未处理异常', () => {
  const malformedLane = validateReproducibleBuild(validRequest({ lanes: [null, lane('lane-b', `${SANDBOX_ROOT}/lane-b`)] }));
  const malformedRoot = validateReproducibleBuild(validRequest({ repoRoot: null }));
  const malformedDefaultInputs = [
    { repoRoot: null },
    { repoRoot: 42 },
  ].map((request) => validateReproducibleBuild(request));

  assert.equal(malformedLane.status, 'NO-GO');
  assert.equal(malformedRoot.status, 'NO-GO');
  assert.ok(malformedDefaultInputs.every((result) => result.status === 'NO-GO'));
});

test('完整有效请求使用仓库默认版本和派生 root，且拒绝空白或非字符串 version', () => {
  const requestWithDerivedRoots = (options = {}) => {
    const repoRoot = options.repoRoot ?? REPO_ROOT;
    const version = Object.hasOwn(options, 'version') ? options.version : RELEASE_VERSION;
    const omitVersion = options.omitVersion ?? false;
    const reproRoot = `${repoRoot}/temp/ofstd-release/${version}/repro`;
    const runRoot = `${reproRoot}/run-model-${'a'.repeat(12)}-1700000000000`;
    const createLane = (id) => {
      const commands = requiredReproducibleBuildCommands({ version, outputRoot: `${runRoot}/${id}/temp/repro-output` }).map((spec) => ({
        command: 'node',
        args: [...spec.args],
      }));
      return lane(id, `${runRoot}/${id}`, {
        commands,
        buildArgs: commands.flatMap((command) => [command.command, ...command.args]),
      });
    };

    const request = validRequest({
      repoRoot,
      version,
      lanes: [createLane('lane-a'), createLane('lane-b')],
    });
    delete request.reproRoot;
    delete request.runRoot;
    if (omitVersion) delete request.version;
    return { request, reproRoot, runRoot };
  };

  const defaults = requestWithDerivedRoots({ omitVersion: true });
  assert.equal(RELEASE_VERSION, readRepositoryVersion());
  assert.equal(Object.hasOwn(defaults.request, 'version'), false);
  assert.equal(Object.hasOwn(defaults.request, 'reproRoot'), false);
  assert.equal(Object.hasOwn(defaults.request, 'runRoot'), false);
  assert.deepEqual(
    defaults.request.lanes.map((item) => item.sandboxPath),
    [`${defaults.runRoot}/lane-a`, `${defaults.runRoot}/lane-b`],
  );
  let defaultResult;
  assert.doesNotThrow(() => {
    defaultResult = validateReproducibleBuild(defaults.request);
  });
  assert.equal(defaultResult.status, 'GO');
  assert.deepEqual(defaultResult.reasons, []);

  const custom = requestWithDerivedRoots({
    repoRoot: 'D:/custom/ofsl-repository',
    version: 'custom-release-name',
  });
  assert.equal(Object.hasOwn(custom.request, 'version'), true);
  assert.equal(Object.hasOwn(custom.request, 'reproRoot'), false);
  assert.equal(Object.hasOwn(custom.request, 'runRoot'), false);
  assert.equal(custom.reproRoot, 'D:/custom/ofsl-repository/temp/ofstd-release/custom-release-name/repro');
  assert.equal(validateReproducibleBuild(custom.request).status, 'GO');

  for (const invalidVersion of [null, undefined, '', '   ', 42, {}, []]) {
    const { request } = requestWithDerivedRoots({ version: invalidVersion });
    const result = validateReproducibleBuild(request);
    assert.equal(result.status, 'NO-GO', `version=${String(invalidVersion)}`);
    assert.ok(result.reasons.includes('version 必须是非空字符串'), `version=${String(invalidVersion)}`);
  }
});

test('snapshot path normalization 只转换分隔符并去掉单一前缀 ./', () => {
  assert.equal(normalizeSnapshotPath('snapshot\\ir\\file.bin'), 'snapshot/ir/file.bin');
  assert.equal(normalizeSnapshotPath('./snapshot/ir/file.bin'), 'snapshot/ir/file.bin');
  assert.equal(normalizeSnapshotPath('snapshot/ir/ file.bin'), 'snapshot/ir/ file.bin');
  assert.throws(() => normalizeSnapshotPath('../snapshot/ir/file.bin'), /路径|segment|上级/);
  assert.throws(() => normalizeSnapshotPath('snapshot/ir/../file.bin'), /路径|segment|上级/);
  assert.equal(normalizeSnapshotPath('snapshot/ir/file.bin '), 'snapshot/ir/file.bin ');
});

test('acceptance clone 前 dirty guard 拒绝 staged、unstaged、untracked 状态', () => {
  assert.deepEqual(validateCleanCheckoutStatus(''), []);
  for (const status of [' M file.mjs', 'M  file.mjs', '?? file.mjs']) {
    assert.equal(validateCleanCheckoutStatus(status).length, 1, status);
  }
  assert.equal(validateCleanCheckoutStatus(null).length, 1);
  assert.equal(validateAcceptancePreflight({ worktreeStatus: '' }).status, 'GO');
  assert.equal(validateAcceptancePreflight({ worktreeStatus: 'M  staged.mjs' }).status, 'NO-GO');
});

test('非 acceptance 模式默认 exit 2，显式开发 smoke flag 才允许 exit 0', () => {
  const baseArgs = ['--version', RELEASE_VERSION, '--module', 'ofstd'];
  assert.equal(main([...baseArgs, '--model-only']), 2);
  assert.equal(main([...baseArgs, '--dry-run']), 2);
  assert.equal(main([...baseArgs, '--model-only', '--allow-non-acceptance-zero']), 0);
  assert.equal(main([...baseArgs, '--dry-run', '--allow-non-acceptance-zero']), 0);
});
