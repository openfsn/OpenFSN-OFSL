import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { acceptLocalPerformanceDecision, createLocalPerformanceEvidence,
  validateLocalPerformanceEvidence, validateLocalPerformanceSourceChanges,
  localPerformanceWatchdogMs, LOCAL_PERFORMANCE_AUTH_PATH, LOCAL_PERFORMANCE_AUTH_SHA256,
  verifyLocalPerformanceBaseline, resolveLocalPerformanceProducer,
  gitBlob, gitBlobs, readSourceChanges, validateRecordedPerformanceTools,
} from './localPerformanceAcceptance.mjs';
import * as ci from '../../../scripts/ci/ofsl-ci.mjs';
import { validateOfstdReceipt } from './ofstdReceiptModel.mjs';
import { sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';
import { sourceTreeDigestAtCommit } from '../../../scripts/release/lib/release-binding.mjs';
import { runTestProcess } from '../../framework/run-test-process.mjs';
import { CASE_ALLOCATION_GRAPH, caseIdsForDevelopmentStage } from './caseAllocationModel.mjs';
import { migrationCaseBinding } from './migrationCaseEvidence.mjs';
import { FAST_STAGES, OFSL_FAST_STAGE_NAMES } from '../../../scripts/ci/ofsl-ci-stages.mjs';

test('七个正式直接入口须分别在全新Node进程仅导入成功，不依赖模块缓存顺序', () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  const evidenceRoot = ownedFixtureRoot();
  const entries = [
    'scripts/release/create-source-declaration.mjs', 'scripts/ci/ofsl-ci.mjs',
    'tests/ofstd/v2/run-ofstd-green.mjs', 'tests/modules/v2/run-modules-green.mjs',
    'tests/migration/v2/ofstdReceiptModel.mjs', 'tests/migration/v2/modulesReceiptModel.mjs',
    'tests/migration/v2/localPerformanceAcceptance.mjs',
  ];
  const results = [];
  for (const [index, entry] of entries.entries()) {
    const marker = JSON.stringify({ status: 'imported-only', entry });
    const script = `await import(${JSON.stringify(new URL(`../../../${entry}`, import.meta.url).href)}); console.log(${JSON.stringify(marker)});`;
    const result = runTestProcess(process.execPath, ['--input-type=module', '-e', script], {
      cwd: root, encoding: 'utf8', timeout: 30_000, maxBuffer: 1024 * 1024,
      env: { ...process.env, TMP: evidenceRoot, TEMP: evidenceRoot },
    });
    writeFixture(resolve(evidenceRoot, `import-${index}.stdout.log`), result.stdout ?? '');
    writeFixture(resolve(evidenceRoot, `import-${index}.stderr.log`), result.stderr ?? '');
    results.push({ entry, pid: result.pid, exitCode: result.status, error: result.error?.message ?? null });
    assert.equal(result.status, 0, `${entry}仅导入失败：${result.stderr}`);
    assert.equal(result.stdout.trim(), marker, `${entry}仅导入不得执行main`);
  }
  writeFixture(resolve(evidenceRoot, 'fresh-import-results.json'), `${JSON.stringify(results, null, 2)}\n`);
});

test('纯阶段owner与原CI公开名字/实际fast任务共用同一集合和顺序', () => {
  assert.equal(ci.OFSL_FAST_STAGE_NAMES, OFSL_FAST_STAGE_NAMES);
  assert.deepEqual(ci.ciStagesForLayout({ profile: 'fast' }), FAST_STAGES);
  assert.deepEqual(FAST_STAGES.map((stage) => typeof stage === 'string' ? stage : stage.name), OFSL_FAST_STAGE_NAMES);
});

test('受控Git读取保全BOM/CRLF/二进制原字节，并区分缺失与查询失败', () => {
  const root = ownedFixtureRoot();
  const run = (args, input) => {
    const result = runTestProcess('git', args, { cwd: root, input, encoding: 'buffer', timeout: 10_000,
      maxBuffer: 1024 * 1024 });
    assert.equal(result.status, 0, result.stderr?.toString('utf8'));
    assert.ok(Buffer.isBuffer(result.stdout));
    return result.stdout.toString('utf8').trim();
  };
  // 仅在自有夹具创建blob/tree，不创建commit，不写本仓Git对象。
  run(['init', '--bare']);
  const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('原始字节\r\n'),
    Buffer.from([0x00, 0xff, 0xfe, 0x0d, 0x0a])]);
  const blob = run(['hash-object', '-w', '--stdin'], bytes);
  const tree = run(['mktree', '-z'], Buffer.from(`100644 blob ${blob}\tbytes.bin\0`));
  assert.equal(gitBlob(root, tree, 'bytes.bin'), digest(bytes));
  assert.equal(gitBlob(root, tree, 'missing.bin'), null);
  assert.throws(() => gitBlob(root, '0'.repeat(40), 'bytes.bin'), /Git查询失败/u);
});

test('单次Source差异用固定批次读取全部Git原字节，每次仍重验物理文件', () => {
  const root = ownedFixtureRoot();
  const baselineRoot = resolve(root, 'baseline');
  const sourceRoot = resolve(root, 'current');
  const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('原始字节\r\n'),
    Buffer.from([0x00, 0xff, 0xfe, 0x0d, 0x0a])]);
  const before = new Map([['bom.bin', bytes], ['deleted.bin', Buffer.from('删除\r\n')],
    ['empty.bin', Buffer.from('非空')], ['same.bin', bytes]]);
  const after = new Map([['bom.bin', Buffer.concat([bytes, Buffer.from([0x00, 0x0a])])],
    ['中文 空格.bin', bytes], ['empty.bin', Buffer.alloc(0)], ['same.bin', bytes]]);
  const baseline = bareGitFixture(baselineRoot);
  const current = bareGitFixture(sourceRoot);
  const baselineTree = baseline.tree(before);
  assert.equal(current.tree(before), baselineTree);
  const sourceTree = current.tree(after);
  for (const [folder, files] of [[baselineRoot, before], [sourceRoot, after]]) {
    for (const [path, value] of files) writeFileSync(resolve(folder, path), value, { flag: 'wx' });
  }
  const options = { baselineSource: { sourceRoot: baselineRoot, sourceCommit: baselineTree },
    source: { sourceRoot, sourceCommit: sourceTree } };
  const expected = ['bom.bin', 'deleted.bin', 'empty.bin', '中文 空格.bin'].map((path) => ({ path,
    beforeSha256: before.has(path) ? digest(before.get(path)) : null,
    afterSha256: after.has(path) ? digest(after.get(path)) : null }));
  const trace = resolve(root, 'git-trace.jsonl');
  const oldTrace = process.env.GIT_TRACE2_EVENT;
  process.env.GIT_TRACE2_EVENT = trace;
  try {
    assert.deepEqual(readSourceChanges(options), expected);
    const commands = readFileSync(trace, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
      .filter((entry) => entry.event === 'start').map((entry) => entry.argv);
    writeFixture(resolve(root, 'git-command-count.json'), `${JSON.stringify(commands, null, 2)}\n`);
    assert.equal(commands.length, 5, '单次Source差异必须只启动diff及两根各一次tree/batch查询');
    assert.equal(commands.filter((args) => args.includes('cat-file') && args.includes('--batch')).length, 2);
    assert.deepEqual(readSourceChanges(options), expected);
    writeFileSync(resolve(sourceRoot, 'bom.bin'), '篡改当前物理文件');
    assert.throws(() => readSourceChanges(options), /Source原始字节漂移/u);
    writeFileSync(resolve(sourceRoot, 'bom.bin'), after.get('bom.bin'));
    writeFileSync(resolve(baselineRoot, 'deleted.bin'), '篡改基线物理文件');
    assert.throws(() => readSourceChanges(options), /基线Source原始字节漂移/u);
  } finally {
    if (oldTrace === undefined) delete process.env.GIT_TRACE2_EVENT;
    else process.env.GIT_TRACE2_EVENT = oldTrace;
  }
});

test('Git批读保全混合blob分帧及特殊文件名，缺失与版本或对象失败分开拒绝', () => {
  const root = ownedFixtureRoot();
  const repository = bareGitFixture(resolve(root, 'repository'));
  const binary = Buffer.from([0x00, 0x31, 0x20, 0x62, 0x6c, 0x6f, 0x62, 0x20, 0x30, 0x00, 0x0a, 0xff]);
  const files = new Map([['中文 空格.bin', binary], ['empty.bin', Buffer.alloc(0)],
    ['line\nbreak.bin', Buffer.from('含换行\r\n')], ['tab\tname.bin', binary],
    ['[literal]*.bin', Buffer.from([0xef, 0xbb, 0xbf, 0x0d, 0x0a])]]);
  const tree = repository.tree(files);
  const paths = [...files.keys()].reverse().concat(['missing.bin']);
  const expected = new Map(paths.map((path) => [path, files.has(path) ? digest(files.get(path)) : null]));
  assert.deepEqual(gitBlobs(resolve(root, 'repository'), tree, paths), expected);
  assert.deepEqual(gitBlobs(resolve(root, 'repository'), tree, ['missing.bin']), new Map([['missing.bin', null]]));
  assert.throws(() => gitBlobs(resolve(root, 'repository'), '0'.repeat(40), ['missing.bin']), /Git查询失败/u);
  const blob = repository.run(['hash-object', '-w', '--stdin'], binary);
  assert.throws(() => gitBlobs(resolve(root, 'repository'), blob, ['missing.bin']), /Git查询失败/u);
  assert.throws(() => gitBlobs(resolve(root, 'not-a-repository'), tree, paths), /Git查询失败/u);
  assert.throws(() => gitBlobs(resolve(root, 'repository'), tree, ['empty.bin', 'empty.bin']), /路径重复/u);
  assert.throws(() => gitBlobs(resolve(root, 'repository'), tree, ['bad\0path']), /路径无效/u);
  const directoryTree = repository.run(['mktree', '-z'], Buffer.from(`040000 tree ${tree}\tdirectory\0`));
  assert.throws(() => gitBlobs(resolve(root, 'repository'), directoryTree, ['directory']), /路径不精确匹配/u);
  const missingObjectTree = repository.run(['mktree', '--missing', '-z'],
    Buffer.from(`100644 blob ${'1'.repeat(40)}\tbroken.bin\0`));
  assert.throws(() => gitBlobs(resolve(root, 'repository'), missingObjectTree, ['broken.bin']), /batch头无效/u);
  const gitlinkTree = repository.run(['mktree', '--missing', '-z'],
    Buffer.from(`160000 commit ${'1'.repeat(40)}\tgitlink\0`));
  assert.throws(() => gitBlobs(resolve(root, 'repository'), gitlinkTree, ['gitlink']), /必须为blob/u);
});

test('CI过程限时使用同一Source接受入口，默认预算保持原值', () => {
  assert.equal(typeof ci.resolveCiStageTimeoutMs, 'function');
  const profileDefinition = { defaultStageBudgetSeconds: 180,
    stageBudgetSeconds: { 'test:migration-ofstd-post-cutover': 540 } };
  assert.equal(ci.resolveCiStageTimeoutMs({ profileDefinition,
    stageName: 'test:migration-ofstd-post-cutover', environment: {} }), 540_000);
  assert.equal(ci.resolveCiStageTimeoutMs({ profileDefinition,
    stageName: 'test:migration-modules-post-cutover', environment: {} }), 180_000);
});

test('无Root授权时原540000/120000边界保持严格', () => {
  for (const [scope, budget] of [['ofstd', 540_000], ['modules', 120_000]]) {
    const input = { scope, performance: { totalDurationMs: budget }, environment: {} };
    assert.deepEqual(createLocalPerformanceEvidence(input), input.performance);
    assert.throws(() => createLocalPerformanceEvidence({ ...input, performance: { totalDurationMs: budget + 1 } }), (error) => {
      assert.match(error.message, /原预算/u);
      assert.ok(error.message.includes(`实际 ${budget + 1}ms`));
      assert.ok(error.message.includes('超出 1ms'));
      return true;
    });
    for (const totalDurationMs of [-1, Infinity, NaN]) assert.throws(() => createLocalPerformanceEvidence({
      ...input, performance: { totalDurationMs } }), /非负有限数/u);
  }
});

test('性能基线已记录工具必须保留原值，允许当前阶段补充工具元数据', () => {
  const recorded = { node: process.version, compiler: 'fixed' };
  const current = { ...recorded, cmake: 'current-only' };
  assert.doesNotThrow(() => validateRecordedPerformanceTools({ node: process.version }, current));
  assert.doesNotThrow(() => validateRecordedPerformanceTools(recorded, current));
  assert.throws(() => validateRecordedPerformanceTools({}, current), /工具链版本漂移/u);
  for (const name of Object.keys(recorded)) {
    assert.throws(() => validateRecordedPerformanceTools(recorded, { ...current, [name]: 'changed' }), /工具链版本漂移/u);
    const missing = { ...current };
    delete missing[name];
    assert.throws(() => validateRecordedPerformanceTools(recorded, missing), /工具链版本漂移/u);
  }
});

test('显式严格模式保留两原预算边界与warm语义，不产生基线接受标记', () => {
  const value = strictPolicyFixture();
  value.options.candidate.toolchainVersions.cmake = 'current-only';
  assert.throws(() => createLocalPerformanceEvidence({ ...value.options,
    candidate: { ...value.options.candidate, toolchainVersions: { node: 'changed' } } }), /Node实际版本漂移/u);
  for (const [scope, budget] of [['ofstd', 540_000], ['modules', 120_000]]) {
    const performance = { totalDurationMs: budget, stageModes: { wave1: 'verified-reused' } };
    const options = { ...value.options, scope, performance };
    assert.equal(createLocalPerformanceEvidence(options), performance);
    assert.equal(performance.baselineAccepted, undefined);
    assert.equal(performance.localPerformanceAcceptance, undefined);
    assert.throws(() => createLocalPerformanceEvidence({ ...options,
      performance: { totalDurationMs: budget + 1 } }), /原预算/u);
    assert.throws(() => createLocalPerformanceEvidence({ ...options,
      performance: { totalDurationMs: 1, baselineAccepted: true } }), /不得携带基线接受/u);
    assert.throws(() => createLocalPerformanceEvidence({ ...options,
      performance: { totalDurationMs: 1, localPerformanceAcceptance: {} } }), /不得携带基线接受/u);
    for (const field of ['baselineAccepted', 'localPerformanceAcceptance']) assert.throws(
      () => createLocalPerformanceEvidence({ ...options,
        performance: { totalDurationMs: 1, [field]: undefined } }), /不得携带基线接受/u);
  }
});

test('显式严格模式仅为两个postcutover阶段保留900s过程上限', () => {
  const value = strictPolicyFixture();
  for (const stageName of ['test:migration-ofstd-post-cutover', 'test:migration-modules-post-cutover']) {
    assert.equal(localPerformanceWatchdogMs({ ...value.options, stageName }), 900_000);
    assert.equal(ci.resolveCiStageTimeoutMs({ ...value.options, stageName,
      profileDefinition: { defaultStageBudgetSeconds: 180 } }), 900_000);
  }
  assert.equal(localPerformanceWatchdogMs({ ...value.options, stageName: 'test:crypto-native' }), undefined);
});

test('严格授权拒绝基线字段和未知模式，缺省仍走原基线准入', () => {
  const value = strictPolicyFixture();
  const policy = value.auth.localPerformanceAcceptance;
  for (const field of ['baselineSource', 'baselineReceipts', 'sourceReview']) {
    policy[field] = null;
    value.rewriteAuth();
    assert.throws(() => createLocalPerformanceEvidence(value.options), /严格原预算模式禁止基线字段/u);
    delete policy[field];
  }
  policy.mode = 'unknown';
  value.rewriteAuth();
  assert.throws(() => createLocalPerformanceEvidence(value.options), /模式无效/u);
  delete policy.mode;
  value.rewriteAuth();
  assert.throws(() => createLocalPerformanceEvidence(value.options));
});

test('严格授权逐次重验Source、candidate、输出及授权原字节漂移', () => {
  const value = strictPolicyFixture();
  const watchdog = (options = {}) => localPerformanceWatchdogMs({ ...value.options,
    stageName: 'test:migration-ofstd-post-cutover', ...options });
  assert.equal(createLocalPerformanceEvidence(value.options).totalDurationMs, 1);
  assert.equal(createLocalPerformanceEvidence({ ...value.options,
    outputRoot: value.auth.localPerformanceAcceptance.outputRoots[1] }).totalDurationMs, 1);
  assert.throws(() => createLocalPerformanceEvidence({ ...value.options,
    outputRoot: resolve(value.root, 'unapproved') }), /输出身份未获授权/u);
  const unapproved = resolve(value.root, 'unapproved');
  writeFixture(resolve(unapproved, 'reports/migrations/v2/candidate-manifest.json'), JSON.stringify(value.options.candidate));
  assert.throws(() => watchdog({ outputRoot: unapproved }), /输出身份未获授权/u);
  assert.throws(() => watchdog({ sourceRoot: resolve(value.root, 'wrong-source') }), /Source根漂移/u);
  for (const [field, wrong] of [['baseSourceCommit', '9'.repeat(40)], ['sourceCommit', '9'.repeat(40)],
    ['migrationRunId', 'invalid'], ['manifestDigest', 'invalid']]) {
    assert.throws(() => createLocalPerformanceEvidence({ ...value.options,
      candidate: { ...value.options.candidate, [field]: wrong } }), /漂移|无效/u);
  }
  writeFileSync(value.authPath, `${JSON.stringify(value.auth)}\n `);
  assert.throws(() => createLocalPerformanceEvidence(value.options), /原始字节漂移/u);
  assert.throws(() => watchdog(), /原始字节漂移/u);
  value.rewriteAuth();
  for (const [field, wrong, message] of [['sessionId', 'wrong-session', /session漂移/u],
    ['sourceTree', '9'.repeat(64), /tree漂移/u]]) {
    const original = value.auth.binding[field];
    value.auth.binding[field] = wrong;
    value.rewriteAuth();
    assert.throws(() => createLocalPerformanceEvidence(value.options), message);
    value.auth.binding[field] = original;
  }
  const anchorSha = value.auth.rawAnchorSha256;
  value.auth.rawAnchorSha256 = '9'.repeat(64);
  value.rewriteAuth();
  assert.throws(() => createLocalPerformanceEvidence(value.options), /原始字节漂移/u);
  value.auth.rawAnchorSha256 = anchorSha;
  value.rewriteAuth();
  writeFileSync(resolve(value.options.sourceRoot, 'source.txt'), '改动tracked源码\n');
  assert.throws(() => createLocalPerformanceEvidence(value.options), /tracked dirty/u);
  writeFileSync(resolve(value.options.sourceRoot, 'source.txt'), '合成Source\n');
  const anchor = resolve(value.options.sourceRoot, value.auth.binding.anchorPath);
  const bytes = readFileSync(anchor);
  writeFileSync(anchor, `${bytes.toString('utf8')} `);
  assert.throws(() => localPerformanceWatchdogMs({ ...value.options,
    stageName: 'test:migration-ofstd-post-cutover' }), /tracked dirty/u);
  writeFileSync(anchor, bytes);
  value.auth.sourceCommit = '8'.repeat(40);
  value.rewriteAuth();
  assert.throws(() => createLocalPerformanceEvidence(value.options), /HEAD漂移/u);
});

test('旧基线准入仍拒绝SDK暂存实现变化，不因严格模式扩白名单', () => {
  for (const path of ['tests/framework/wasm-sdk-build-session.mjs', 'tests/framework/wasm-sdk-delivery.mjs',
    'tests/framework/wasm-sdk-delivery.test.mjs']) {
    const actual = [{ path, beforeSha256: 'a'.repeat(64), afterSha256: 'b'.repeat(64) }];
    assert.throws(() => validateLocalPerformanceSourceChanges({ actual, approved: actual }), /禁止实现/u);
  }
  const value = fixture('ofstd', 468_775, 1);
  value.decision.mode = 'strict-original';
  assert.throws(() => acceptLocalPerformanceDecision(value), /严格原预算模式不得接受基线/u);
});

test('无接受标记的严格读回固定原预算，拒绝超时及modules自报抬高预算', () => {
  for (const [scope, budget] of [['ofstd', 540_000], ['modules', 120_000]]) {
    const performance = { totalDurationMs: budget, stageModes: { wave1: 'verified-reused' },
      ...(scope === 'modules' ? { budgetMs: budget } : {}) };
    const options = { scope, performance, environment: {} };
    assert.doesNotThrow(() => validateLocalPerformanceEvidence(options));
    assert.throws(() => validateLocalPerformanceEvidence({ ...options,
      performance: { ...performance, totalDurationMs: budget + 1 } }), /原预算/u);
    for (const totalDurationMs of [-1, Infinity, NaN]) assert.throws(
      () => validateLocalPerformanceEvidence({ ...options,
        performance: { ...performance, totalDurationMs } }), /非负有限数/u);
  }
  assert.throws(() => validateLocalPerformanceEvidence({ scope: 'modules', environment: {},
    performance: { totalDurationMs: 120_001, budgetMs: 900_000 } }), /原预算/u);
  assert.throws(() => validateLocalPerformanceEvidence({ scope: 'modules', environment: {},
    performance: { totalDurationMs: 1, budgetMs: 900_000 } }), /原预算/u);
  for (const field of ['baselineAccepted', 'localPerformanceAcceptance']) assert.throws(
    () => validateLocalPerformanceEvidence({ scope: 'ofstd', environment: {},
      performance: { totalDurationMs: 1, [field]: undefined } }), /不得携带基线接受/u);
});

test('本次性能接受保留actual耗时与四stage执行模式，旧达标值单独表达', () => {
  for (const [scope, baselineMs, actualMs] of [['ofstd', 468_775, 702_989], ['modules', 86_028, 165_222]]) {
    const value = fixture(scope, baselineMs, actualMs);
    const accepted = acceptLocalPerformanceDecision(value);
    assert.equal(accepted.totalDurationMs, actualMs);
    assert.equal(accepted.baselineAccepted, true);
    assert.deepEqual(accepted.stageModes, value.performance.stageModes);
    assert.equal(accepted.localPerformanceAcceptance.baseline.totalDurationMs, baselineMs);
    assert.equal(accepted.localPerformanceAcceptance.originalToolMetadataComplete, false);
    assert.deepEqual(accepted.localPerformanceAcceptance.candidate, value.candidate);
    assert.equal(accepted.localPerformanceAcceptance.processWatchdogMs, 900_000);
    assert.equal(value.performance.baselineAccepted, undefined);
  }
});

test('旧超预算或本次向量/功能结果漂移不能获得性能接受', () => {
  for (const scope of ['ofstd', 'modules']) {
    const value = fixture(scope, scope === 'ofstd' ? 468_775 : 86_028, 700_000);
    const badBaseline = structuredClone(value);
    badBaseline.decision.receipt.performanceEvidence.totalDurationMs = scope === 'ofstd' ? 540_001 : 120_001;
    assert.throws(() => acceptLocalPerformanceDecision(badBaseline), /真实达标/u);
    const badResult = structuredClone(value);
    if (scope === 'ofstd') badResult.currentResults.bindings.skippedVectorCount = 1;
    else badResult.currentResults.profiles[0].nativeVectorCount -= 1;
    assert.throws(() => acceptLocalPerformanceDecision(badResult), /结果\/向量/u);
    if (scope === 'ofstd') {
      const reused = structuredClone(value);
      reused.performance.stageModes.wave1 = 'verified-reused';
      assert.throws(() => acceptLocalPerformanceDecision(reused), /真实执行/u);
    }
    const timedOut = { ...value, performance: { totalDurationMs: 900_001 } };
    assert.throws(() => acceptLocalPerformanceDecision(timedOut), /900s/u);
  }
});

test('逐文件批准必须与实际差异精确匹配，不能豁免Core或向量修改', () => {
  const approved = [{ path: 'tests/migration/v2/localPerformanceAcceptance.mjs',
    beforeSha256: null, afterSha256: 'a'.repeat(64) }];
  assert.doesNotThrow(() => validateLocalPerformanceSourceChanges({ actual: approved, approved }));
  for (const path of ['cpp/core/ofstd/core.cpp', 'tests/modules/ofstd/vectors/v.json', 'cmake/ofsl-module.cmake']) {
    const changed = [{ ...approved[0], path }];
    assert.throws(() => validateLocalPerformanceSourceChanges({ actual: changed, approved: changed }), /禁止实现/u);
  }
  assert.throws(() => validateLocalPerformanceSourceChanges({ actual: [], approved }), /实际差异/u);
  assert.throws(() => validateLocalPerformanceSourceChanges({ actual: approved,
    approved: [{ ...approved[0], afterSha256: 'b'.repeat(64) }] }), /实际差异/u);
  assert.throws(() => validateLocalPerformanceSourceChanges({ actual: approved, approved: [] }), /逐文件/u);
});

test('bindings环境修复两精确路径仍须逐文件Root批准及原字节匹配', () => {
  const approved = ['tests/ofstd/v2/run-ofstd-bindings.mjs', 'tests/ofstd/v2/run-ofstd-bindings-order.test.mjs']
    .map((path) => ({ path, beforeSha256: 'a'.repeat(64), afterSha256: 'b'.repeat(64) }));
  assert.doesNotThrow(() => validateLocalPerformanceSourceChanges({ actual: approved, approved }));
  assert.throws(() => validateLocalPerformanceSourceChanges({ actual: approved, approved: [] }), /逐文件/u);
  const drifted = approved.map((change, index) => index === 0 ? { ...change, afterSha256: 'c'.repeat(64) } : change);
  assert.throws(() => validateLocalPerformanceSourceChanges({ actual: drifted, approved }), /实际差异/u);
  for (const path of ['tests/ofstd/v2/other.mjs', 'tests/ofstd/v2/*', 'cpp/core/ofstd/core.cpp',
    'tests/modules/ofstd/vectors/v.json', 'cmake/ofsl-module.cmake']) {
    const changed = [{ ...approved[0], path }];
    assert.throws(() => validateLocalPerformanceSourceChanges({ actual: changed, approved: changed }), /禁止实现/u);
  }
});

test('严格readback拒绝缺授权或伪造的接受字段，不借历史性能开关放行', () => {
  const accepted = acceptLocalPerformanceDecision(fixture('ofstd', 468_775, 702_989));
  assert.throws(() => validateLocalPerformanceEvidence({ scope: 'ofstd', performance: accepted, environment: {} }), /原预算/u);
  assert.throws(() => validateLocalPerformanceEvidence({ scope: 'ofstd', performance: {
    totalDurationMs: 1, baselineAccepted: false }, environment: {} }), /标记无效/u);
  assert.throws(() => validateLocalPerformanceEvidence({ scope: 'ofstd', performance: {
    totalDurationMs: 1, baselineAccepted: true }, environment: {} }), /缺少当前/u);
  assert.throws(() => createLocalPerformanceEvidence({ scope: 'ofstd', performance: { totalDurationMs: 1 },
    environment: { [LOCAL_PERFORMANCE_AUTH_PATH]: 'relative.json', [LOCAL_PERFORMANCE_AUTH_SHA256]: 'a'.repeat(64) } }), /绝对路径/u);
});

test('默认和无关CI阶段的过程限时不变，授权仅有路径不产生900s放宽', () => {
  for (const stageName of ['test:migration-ofstd-post-cutover', 'test:migration-modules-post-cutover', 'test:crypto-native']) {
    assert.equal(localPerformanceWatchdogMs({ stageName, environment: {} }), undefined);
  }
  assert.equal(localPerformanceWatchdogMs({ stageName: 'test:crypto-native',
    environment: { [LOCAL_PERFORMANCE_AUTH_PATH]: '/invalid' } }), undefined);
});

test('性能基线核对四个原执行及raw原字节，原metadata不完整仍原样保留', () => {
  const root = ownedFixtureRoot();
  const names = ['modules-aggregate', 'modules-crypto', 'modules-filesystem', 'modules-logger'];
  const base = { sourceRoot: root, sourceCommit: '1'.repeat(40) };
  const receipt = { migrationRunId: 'a'.repeat(64), previousManifestSnapshot: { sourceTreeDigest: 'b'.repeat(64) },
    caseExecutionEvidence: {} };
  const executions = [];
  for (const name of names) {
    const folder = resolve(root, name);
    mkdirSync(folder);
    const stdout = writeFixture(resolve(folder, 'stdout.raw'), '模型执行输出\n');
    const stderr = writeFixture(resolve(folder, 'stderr.raw'), '');
    const execution = { sourceRoot: root, ok: true, notExecuted: [],
      executionBinding: { migrationRunId: receipt.migrationRunId, sourceTreeDigest: 'b'.repeat(64),
        sourceState: { baseSourceCommit: base.sourceCommit } },
      stages: [{ name, kind: 'executed', state: 'passed', skipped: false, exitCode: 0,
        identityStability: { complete: true }, identity: { tools: { complete: false, files: {} } },
        raw: { stdout: { path: 'stdout.raw', sha256: stdout.sha256 }, stderr: { path: 'stderr.raw', sha256: stderr.sha256 } } }] };
    const reference = writeFixture(resolve(folder, 'execution.json'), JSON.stringify(execution));
    receipt.caseExecutionEvidence[name] = { reference: { path: `${name}/execution.json`, sha256: reference.sha256 } };
    executions.push({ execution, path: reference.path, stdout });
  }
  const options = { scope: 'modules', receipt, baseline: {}, baselineSource: base };
  assert.equal(verifyLocalPerformanceBaseline(options).length, 4);
  assert.equal(verifyLocalPerformanceBaseline(options)[0].identity.tools.complete, false);
  const first = executions[0];
  writeFileSync(first.stdout.path, '篡改raw\n');
  assert.throws(() => verifyLocalPerformanceBaseline(options), /原始字节漂移/u);
  writeFileSync(first.stdout.path, '模型执行输出\n');
  first.execution.stages[0].exitCode = 1;
  writeFileSync(first.path, JSON.stringify(first.execution));
  receipt.caseExecutionEvidence[names[0]].reference.sha256 = digest(readFileSync(first.path));
  assert.throws(() => verifyLocalPerformanceBaseline(options), /退出失败/u);
});

test('Root授权文件SHA漂移在任何Source或产品执行之前拒绝', () => {
  const root = ownedFixtureRoot();
  const reference = writeFixture(resolve(root, 'auth.json'), '{}\n');
  assert.throws(() => createLocalPerformanceEvidence({ scope: 'ofstd', performance: { totalDurationMs: 1 },
    environment: { [LOCAL_PERFORMANCE_AUTH_PATH]: reference.path, [LOCAL_PERFORMANCE_AUTH_SHA256]: 'a'.repeat(64) } }), /原始字节漂移/u);
});

test('真实receipt模型保持功能拒绝，历史性能开关不能接受缺少Root授权的新标记', () => {
  const receipt = JSON.parse(readFileSync(new URL('../../../reports/migrations/v2/ofstd-receipt.json', import.meta.url), 'utf8'));
  receipt.performanceEvidence = { totalDurationMs: 1,
    stageDurationsMs: Object.fromEntries(['wave1', 'wave2', 'aggregate', 'bindings'].map((name) => [name, 0])),
    stageModes: Object.fromEntries(['wave1', 'wave2', 'aggregate', 'bindings'].map((name) => [name, 'executed'])) };
  resignModelFixture(receipt);
  const options = { candidate: receipt.previousManifestSnapshot, validateContractReceipt: false };
  assert.doesNotThrow(() => validateOfstdReceipt(receipt, options));
  const overBudget = structuredClone(receipt);
  overBudget.performanceEvidence.totalDurationMs = 540_001;
  resignModelFixture(overBudget);
  assert.throws(() => validateOfstdReceipt(overBudget, options), /原预算/u);
  const skipped = structuredClone(receipt);
  skipped.bindingEvidence.skippedVectorCount = 1;
  resignModelFixture(skipped);
  assert.throws(() => validateOfstdReceipt(skipped, options), /skipped vectors/u);
  receipt.performanceEvidence.baselineAccepted = true;
  resignModelFixture(receipt);
  assert.throws(() => validateOfstdReceipt(receipt, { ...options, allowHistoricalPerformance: true }), /缺少当前/u);
});

test('原执行producer在生成端精确匹配A/B，快照读回使用原producer且不授权reader', () => {
  for (const scope of ['ofstd', 'modules']) {
    const fixture = producerFixture(scope);
    assert.equal(resolveLocalPerformanceProducer(fixture.options), fixture.outputRoot);
    assert.equal(resolveLocalPerformanceProducer({ ...fixture.options, outputRoot: fixture.outputRoot }), fixture.outputRoot);
    for (const outputRoot of [fixture.otherRoot, fixture.snapshotRoot]) assert.throws(
      () => resolveLocalPerformanceProducer({ ...fixture.options, outputRoot }), /生成端必须使用原执行producer/u);
    // 同一份原引用与reader物理位置无关；不移动、不复制或重签原执行。
    assert.equal(resolveLocalPerformanceProducer({ ...fixture.options }), fixture.outputRoot);
    assert.equal(fixture.records[0].execution.stages[0].identity.tools.complete, false);
  }
});

test('原执行producer拒绝混根、Source/cwd/run/tree/allocation/state、stage/case集合和raw漂移', () => {
  for (const mutate of [
    (execution, fixture) => { execution.executionBinding.outputRoot = fixture.otherRoot; },
    (execution, fixture) => { execution.sourceRoot = fixture.otherRoot; },
    (execution, fixture) => { execution.cwd = fixture.otherRoot; },
    (execution) => { execution.executionBinding.migrationRunId = '9'.repeat(64); },
    (execution) => { execution.executionBinding.sourceTreeDigest = '9'.repeat(64); },
    (execution) => { execution.executionBinding.caseAllocationDigest = '9'.repeat(64); },
    (execution) => { execution.executionBinding.sourceState.baseSourceCommit = '9'.repeat(40); },
    (execution) => { execution.requiredStages = []; },
    (execution) => { execution.stages[0].cases = []; },
  ]) {
    const fixture = producerFixture('modules');
    const record = fixture.records.at(-1);
    mutate(record.execution, fixture);
    record.rewrite();
    assert.throws(() => resolveLocalPerformanceProducer(fixture.options), /绑定不一致|source\/cwd|覆盖缺失|case|producer输出根不一致/u);
  }
  const fixture = producerFixture('ofstd');
  const record = fixture.records[0];
  const oldHash = record.reference.sha256;
  record.execution.executionBinding.outputRoot = fixture.otherRoot;
  writeFileSync(record.path, JSON.stringify(record.execution));
  assert.throws(() => resolveLocalPerformanceProducer(fixture.options), /原始文件摘要/u);
  record.reference.sha256 = oldHash;
  record.execution.executionBinding.outputRoot = fixture.outputRoot;
  record.rewrite();
  writeFileSync(record.stdout.path, '篡改raw\n');
  assert.throws(() => resolveLocalPerformanceProducer(fixture.options), /raw 字节被更改/u);
});

function producerFixture(scope) {
  const sourceRoot = ownedFixtureRoot();
  const outputRoot = resolve(sourceRoot, 'A');
  const otherRoot = resolve(sourceRoot, 'B');
  const snapshotRoot = resolve(sourceRoot, 'snapshot');
  const candidate = { status: 'contract-green', sourceCommit: null, baseSourceCommit: '1'.repeat(40),
    migrationRunId: 'a'.repeat(64), sourceTreeDigest: 'b'.repeat(64), candidateId: null,
    dirtyState: { boundToCommit: false }, receiptCoverageDigestMap: { caseAllocation: 'c'.repeat(64) } };
  const caseExecutionEvidence = {};
  const records = [];
  const owners = [...new Set(Object.values(CASE_ALLOCATION_GRAPH)
    .filter((row) => row.receiptScope === scope).map((row) => row.developmentOwnerStage))].sort();
  for (const owner of owners) {
    const folder = resolve(outputRoot, owner);
    const stdout = writeFixture(resolve(folder, 'stdout.raw'), '{}\n');
    const stderr = writeFixture(resolve(folder, 'stderr.raw'), '');
    const identity = Object.fromEntries(['inputs', 'dependencies', 'tools', 'config', 'environment', 'outputs']
      .map((field) => [field, { complete: false, files: {} }]));
    const stable = sha256OfCanonicalJson(Object.fromEntries(Object.entries(identity).filter(([field]) => field !== 'outputs')));
    const execution = { sourceRoot, cwd: sourceRoot, ok: true, notExecuted: [], requiredStages: [owner],
      executionBinding: migrationCaseBinding({ candidate, sourceRoot, outputRoot }),
      executedStages: [owner], verifiedReusedStages: [], executionMetadataComplete: false,
      stages: [{ name: owner, kind: 'executed', state: 'passed', skipped: false, exitCode: 0,
        command: process.execPath, args: ['fixture-only'], cwd: sourceRoot, identity,
        identityStability: { complete: true, before: stable, after: stable },
        cases: caseIdsForDevelopmentStage(owner).map((id) => ({ id, state: 'passed' })),
        raw: { stdout: { path: 'stdout.raw', sha256: stdout.sha256, bytes: readFileSync(stdout.path).length },
          stderr: { path: 'stderr.raw', sha256: stderr.sha256, bytes: 0 } } }] };
    const path = resolve(folder, 'execution.json');
    const file = writeFixture(path, JSON.stringify(execution));
    const reference = { path: relative(sourceRoot, path).replaceAll('\\', '/'), sha256: file.sha256 };
    caseExecutionEvidence[owner] = { reference };
    records.push({ execution, path, reference, stdout, rewrite() {
      writeFileSync(path, JSON.stringify(execution));
      reference.sha256 = digest(readFileSync(path));
    } });
  }
  return { options: { scope, candidate, sourceRoot, caseExecutionEvidence }, outputRoot, otherRoot, snapshotRoot, records };
}

function fixture(scope, baselineMs, actualMs) {
  const bindings = { nativeVectorCount: 102, wasmVectorCount: 102, skippedVectorCount: 0, resultDigest: 'c'.repeat(64) };
  const profiles = [{ profile: 'crypto', nativeVectorCount: 83, wasmVectorCount: 83, skippedVectorCount: 0 }];
  return { scope, performance: { totalDurationMs: actualMs,
    stageModes: Object.fromEntries(['wave1', 'wave2', 'aggregate', 'bindings'].map((name) => [name, 'executed'])) },
  candidate: { migrationRunId: 'd'.repeat(64), manifestDigest: 'e'.repeat(64),
    sourceTreeDigest: 'f'.repeat(64), baseSourceCommit: '1'.repeat(40) },
  currentResults: { bindings: structuredClone(bindings), profiles: structuredClone(profiles) },
  decision: { receipt: { receiptDigest: 'b'.repeat(64), performanceEvidence: { totalDurationMs: baselineMs },
    bindingEvidence: bindings, coverage: { profiles } }, authorization: { path: 'fixture-only', sha256: 'a'.repeat(64) },
  source: { sourceCommit: '1'.repeat(40) }, sourceReview: { path: 'fixture-review-only', sha256: '2'.repeat(64) },
  baseline: { path: 'fixture-baseline-only', sha256: '3'.repeat(64) }, originalToolMetadataComplete: false } };
}

function ownedFixtureRoot() {
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  const parent = resolve(root, 'temp/p50-root-review-s58-20261029/final-defaults/fixtures/performance');
  mkdirSync(parent, { recursive: true });
  if (!existsSync(resolve(parent, 'README.md'))) writeFileSync(resolve(parent, 'README.md'),
    '本目录归性能接受短夹具与回归证据所有；合成内容不代表产品执行。\n', { flag: 'wx' });
  const folder = mkdtempSync(resolve(parent, 'model-'));
  writeFileSync(resolve(folder, 'README.md'), '本次node:test创建的合成模型夹具，保留以便审查。\n', { flag: 'wx' });
  return folder;
}
function strictPolicyFixture() {
  const root = ownedFixtureRoot();
  const sourceRoot = resolve(root, 'source');
  mkdirSync(sourceRoot);
  const run = (args) => {
    const result = runTestProcess('git', args, { cwd: sourceRoot, encoding: 'utf8', timeout: 10_000,
      env: { ...process.env, GIT_AUTHOR_NAME: '合成测试', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
        GIT_COMMITTER_NAME: '合成测试', GIT_COMMITTER_EMAIL: 'fixture@example.invalid' } });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  run(['init']);
  writeFixture(resolve(sourceRoot, 'source.txt'), '合成Source\n');
  run(['add', '--', 'source.txt']);
  const anchorPath = 'reports/release/2.0.0/source-declaration.json';
  const tree = sourceTreeDigestAtCommit(sourceRoot, run(['write-tree']), anchorPath);
  const binding = { anchorPath, sessionId: 'strict-policy-fixture', sourceTree: tree };
  const anchor = writeFixture(resolve(sourceRoot, anchorPath), JSON.stringify({ sessionId: binding.sessionId, sourceTree: tree }));
  run(['add', '--', anchorPath]);
  const sourceCommit = run(['commit-tree', run(['write-tree']), '-m', '严格性能授权合成Source']);
  run(['update-ref', 'HEAD', sourceCommit]);
  const outputRoots = [resolve(root, 'A'), resolve(root, 'B')];
  const candidate = { baseSourceCommit: sourceCommit, sourceCommit: null,
    migrationRunId: 'a'.repeat(64), manifestDigest: 'b'.repeat(64), toolchainVersions: { node: process.version } };
  for (const outputRoot of outputRoots) writeFixture(resolve(outputRoot, 'reports/migrations/v2/candidate-manifest.json'),
    JSON.stringify(candidate));
  const auth = { sourceRoot, sourceCommit, rawAnchorSha256: anchor.sha256, binding,
    localPerformanceAcceptance: { schemaVersion: 'ofsl-plan0045-local-performance-policy-1', plan: 'Plan0045',
      mode: 'strict-original', budgetMs: { ofstd: 540_000, modules: 120_000 }, processWatchdogMs: 900_000, outputRoots } };
  const authPath = resolve(root, 'auth.json');
  const environment = { [LOCAL_PERFORMANCE_AUTH_PATH]: authPath };
  const options = { scope: 'ofstd', sourceRoot, outputRoot: outputRoots[0], environment,
    candidate, performance: { totalDurationMs: 1 } };
  const rewriteAuth = () => {
    writeFileSync(authPath, `${JSON.stringify(auth)}\n`);
    environment[LOCAL_PERFORMANCE_AUTH_SHA256] = digest(readFileSync(authPath));
  };
  rewriteAuth();
  return { root, options, auth, authPath, rewriteAuth };
}
function writeFixture(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, { flag: 'wx' });
  return { path, sha256: digest(readFileSync(path)) };
}
function bareGitFixture(root) {
  mkdirSync(root, { recursive: true });
  const run = (args, input) => {
    const result = runTestProcess('git', args, { cwd: root, input, encoding: 'buffer', timeout: 10_000,
      maxBuffer: 1024 * 1024 });
    assert.equal(result.status, 0, result.stderr?.toString('utf8'));
    return result.stdout.toString('utf8').trim();
  };
  run(['init', '--bare']);
  return { run, tree(files) {
    const entries = [...files].map(([path, bytes]) =>
      `100644 blob ${run(['hash-object', '-w', '--stdin'], bytes)}\t${path}\0`);
    return run(['mktree', '-z'], Buffer.from(entries.join('')));
  } };
}
function digest(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
function resignModelFixture(receipt) {
  const { receiptDigest: _old, ...body } = receipt;
  receipt.receiptDigest = sha256OfCanonicalJson(body);
}
