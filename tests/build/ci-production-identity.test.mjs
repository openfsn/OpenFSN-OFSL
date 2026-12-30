import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { resolveNodeBundledNpmCli } from '../../scripts/lib/node-bundled-npm.mjs';

const parent = resolve('temp/p42-resume-incremental-20261017');
mkdirSync(parent, { recursive: true });
if (!existsSync(resolve(parent, 'README.md'))) writeFileSync(resolve(parent, 'README.md'), '本目录仅保存 Plan0042 I3 case 身份定向测试临时夹具及原始日志。\n');

const metadataParent = resolve('temp/p50-identity-graph-metadata-fix-20261026');
mkdirSync(metadataParent, { recursive: true });
if (!existsSync(resolve(metadataParent, 'README.md'))) writeFileSync(resolve(metadataParent, 'README.md'), 'CI graph 元数据复用回归的独占临时夹具，测试后仅清理本次子目录。\n');

// 调用真实文件系统，仅观测 graph 的元数据调用；不替换存在性、类型或字节结果。
function observeGraphMetadata(target, run, onRead = () => {}) {
  const originals = Object.fromEntries(['existsSync', 'lstatSync', 'readFileSync'].map((key) => [key, fs[key]]));
  const calls = { existsSync: 0, lstatSync: 0 };
  for (const key of Object.keys(originals)) fs[key] = (...args) => {
    const graph = /at (?:add|inspectGraph) \(/u.test(new Error().stack);
    if (graph && resolve(args[0]) === target && key !== 'readFileSync') calls[key] += 1;
    if (graph && key === 'readFileSync') onRead(resolve(args[0]));
    return originals[key](...args);
  };
  syncBuiltinESMExports();
  try { return { identity: run(), calls }; }
  finally { Object.assign(fs, originals); syncBuiltinESMExports(); }
}

test('VerifyIR 超长说明不会中断真实 stage 身份采集', async () => {
  const { createCiIdentityCapture } = await import('../../scripts/ci/ofsl-ci-identity.mjs');
  const root = process.cwd();
  const entry = 'scripts/quality/check-verify-ir-rules.mjs';
  const verify = 'scripts/compiler/lib/verify-ir.mjs';
  const source = readFileSync(resolve(root, entry), 'utf8');
  const description = source.match(/'VIR-009':\s*\{\s*implemented:\s*'([^']+)'/u)?.[1];
  assert.ok(description, '必须读取真实 VerifyIR 规则说明');
  if (process.platform === 'linux') assert.throws(() => fs.lstatSync(resolve(root, description),
    { throwIfNoEntry: false }), { code: 'ENAMETOOLONG' });
  const stage = { name: 'check:verify-ir-rules', command: process.execPath, args: [entry] };
  const { inputs } = createCiIdentityCapture({ sourceRoot: root, profile: 'focused',
    stages: [stage], environment: {} }).captureIdentity(stage);
  assert.equal(inputs.files[entry], sha(readFileSync(resolve(root, entry))));
  assert.equal(inputs.files[verify], sha(readFileSync(resolve(root, verify))));
  assert.equal(Object.keys(inputs.files).some((file) => file.startsWith(verify + ':')), false);
});

for (const [label, script, present, repetitions, complete] of [
  ['普通数据引用', "const data = './data.json';\n", true, 1, true],
  ['重复引用及未知动态输入', "const a = './data.json'; const b = './data.json'; import(process.argv[2]);\n", true, 2, false],
  ['缺失可选引用', "const a = './data.json'; const b = './blocker/child.json';\n", false, 1, true],
  ['外部引用边界', "const data = '../data.json';\n", 'external', 1, false],
]) test(`graph即时元数据复用：${label}`, async () => {
  const { createCiIdentityCapture } = await import('../../scripts/ci/ofsl-ci-identity.mjs');
  const owned = mkdtempSync(resolve(metadataParent, 'metadata-'));
  const root = resolve(owned, 'source');
  mkdirSync(root);
  const target = resolve(present === 'external' ? owned : root, 'data.json');
  try {
    writeFileSync(resolve(root, 'package.json'), '{}\n');
    writeFileSync(resolve(root, 'smoke.mjs'), script);
    writeFileSync(resolve(root, 'blocker'), '普通文件不能成为目录\n');
    if (present) writeFileSync(target, '{"value":42}\n');
    const stage = { name: 'metadata', command: process.execPath, args: ['smoke.mjs'] };
    const capture = createCiIdentityCapture({ sourceRoot: root, profile: 'focused', stages: [stage], environment: {} });
    const first = observeGraphMetadata(target, () => capture.captureIdentity(stage, 'before'));
    assert.equal(first.identity.inputs.complete, complete);
    assert.deepEqual(Object.keys(first.identity.inputs.files).sort(), ['package.json', 'smoke.mjs',
      ...(present === true ? ['data.json'] : [])].sort());
    if (present === true) assert.equal(first.identity.inputs.files['data.json'], sha(readFileSync(target)));
    assert.deepEqual(first.calls, { existsSync: present === true ? repetitions : 0, lstatSync: repetitions },
      '每次引用只查一次类型，入图保留现场存在性检查，缺失或越界不额外查存在性');
    const second = observeGraphMetadata(target, () => capture.captureIdentity(stage, 'after'));
    assert.deepEqual(second, first, 'after 必须重新进行相同现场检查与 raw 身份采集');
    console.log(JSON.stringify({ metadataFixture: label, callsPerCapture: first.calls }));
  } finally { rmSync(owned, { recursive: true }); }
});

test('graph复用metadata仍拒绝已访问输入删除、路径链接并刷新可选引用', async () => {
  const { createCiIdentityCapture } = await import('../../scripts/ci/ofsl-ci-identity.mjs');
  const root = mkdtempSync(resolve(metadataParent, 'boundaries-'));
  const stage = { name: 'boundaries', command: process.execPath, args: ['smoke.mjs'] };
  const factory = createCiIdentityCapture({ sourceRoot: root, profile: 'focused', stages: [stage], environment: {} });
  const capture = () => factory.captureIdentity(stage);
  try {
    writeFileSync(resolve(root, 'package.json'), '{}\n');
    writeFileSync(resolve(root, 'smoke.mjs'), "const optional = './optional.json';\n");
    assert.equal(capture().inputs.files['optional.json'], undefined);
    writeFileSync(resolve(root, 'optional.json'), '{}\n');
    assert.equal(capture().inputs.files['optional.json'], sha(readFileSync(resolve(root, 'optional.json'))));
    rmSync(resolve(root, 'optional.json'));
    assert.equal(capture().inputs.files['optional.json'], undefined);
    writeFileSync(resolve(root, 'smoke.mjs'), "import './visited.json'; import './remover.mjs';\n");
    writeFileSync(resolve(root, 'visited.json'), '{}\n');
    writeFileSync(resolve(root, 'remover.mjs'), "import './visited.json';\n");
    const removed = observeGraphMetadata(resolve(root, 'visited.json'), capture, (file) => {
      if (file === resolve(root, 'remover.mjs')) rmSync(resolve(root, 'visited.json'));
    });
    assert.equal(removed.identity.inputs.complete, false, '已访问输入删除后再次 import 必须使闭包不完整');
    assert.equal(removed.identity.inputs.files['visited.json'], null);
    mkdirSync(resolve(root, 'actual'));
    writeFileSync(resolve(root, 'actual/shared.mjs'), 'export const value = 42;\n');
    fs.symlinkSync(resolve(root, 'actual'), resolve(root, 'linked'), 'junction');
    writeFileSync(resolve(root, 'smoke.mjs'), "import './linked/shared.mjs';\n");
    assert.throws(capture, /链接/u, '真实祖先 Junction 必须由原 safeCiEvidencePath 拒绝');
    writeFileSync(resolve(root, 'smoke.mjs'), "const directory = './linked'; const dangling = './dangling';\n");
    fs.symlinkSync(resolve(root, 'absent'), resolve(root, 'dangling'), 'junction');
    assert.deepEqual(Object.keys(capture().inputs.files).sort(), ['package.json', 'smoke.mjs']);
  } finally { rmSync(root, { recursive: true }); }
});

test('跨factory只缓存同root同字节语法，文件字节与动态引用仍现场采集', async () => {
  const { createCiIdentityCapture } = await import('../../scripts/ci/ofsl-ci-identity.mjs');
  const require = createRequire(import.meta.url);
  const modulePath = require.resolve('typescript');
  const typescript = require('typescript');
  let parses = 0;
  require.cache[modulePath].exports = new Proxy(typescript, { get(target, key) {
    if (key === 'createSourceFile') return (...args) => { parses += 1; return target.createSourceFile(...args); };
    return Reflect.get(target, key);
  } });
  const roots = ['syntax-a-', 'syntax-b-'].map((prefix) => mkdtempSync(resolve(parent, prefix)));
  try {
    for (const root of roots) {
      writeFileSync(resolve(root, 'package.json'), '{}\n');
      writeFileSync(resolve(root, 'smoke.mjs'), "import './shared.mjs'; const optional = './optional.json';\n");
      writeFileSync(resolve(root, 'shared.mjs'), 'export const answer = 42;\n');
    }
    const stage = { name: 'syntax', command: process.execPath, args: ['smoke.mjs'] };
    const capture = (root) => createCiIdentityCapture({ sourceRoot: root, profile: 'focused', stages: [stage], environment: {} })
      .captureIdentity(stage);
    const first = capture(roots[0]);
    const initialParses = parses;
    assert.equal(initialParses, 2);
    assert.deepEqual(capture(roots[0]), first);
    assert.equal(parses, initialParses, '同root同字节的第二个factory必须复用纯语法分析');
    capture(roots[1]);
    assert.equal(parses, initialParses + 2, '相同字节不能共享包含其他root解析结果的语法');
    const shared = resolve(roots[0], 'shared.mjs');
    const previous = statSync(shared);
    writeFileSync(shared, 'export const answer = 43;\n');
    utimesSync(shared, previous.atime, previous.mtime);
    assert.notEqual(capture(roots[0]).inputs.files['shared.mjs'], first.inputs.files['shared.mjs']);
    assert.equal(parses, initialParses + 3, '同size/mtime但字节变化必须重新分析');
    writeFileSync(resolve(roots[0], 'optional.json'), '{}\n');
    assert.ok(capture(roots[0]).inputs.files['optional.json'], '缓存语法中的动态文件引用仍须现场检查存在性');
    rmSync(shared);
    const missing = capture(roots[0]);
    assert.equal(missing.inputs.complete, false);
    assert.equal(missing.inputs.files['shared.mjs'], undefined);
  } finally {
    require.cache[modulePath].exports = typescript;
    for (const root of roots) rmSync(root, { recursive: true });
  }
});

test('affected开发执行沿原unit build入口且不把partial声明为完整profile', async () => {
  const { createAffectedCiPlan } = await import('../../scripts/ci/ofsl-ci.mjs');
  assert.equal(typeof createAffectedCiPlan, 'function');
  const units = Object.fromEntries(['logger', 'binary', 'crypto'].map((unit) => [unit, {
    inputs: [`${unit}.cpp`], dependencies: unit === 'crypto' ? ['binary'] : [],
    build: { native: 'scripts/native/build-module-native.mjs', wasm: 'scripts/wasm/build-module-wasm.mjs' },
  }]));
  const stages = ['logger-test', 'crypto-test', 'unrelated-test'];
  const facts = { units, packages: {}, stages: stages.map((name, index) => ({ name, inputs: [],
    units: [index === 0 ? 'logger' : index === 1 ? 'crypto' : 'other'], complete: false })) };
  const plan = createAffectedCiPlan({ sourceRoot: process.cwd(), stages, facts, modifiedPaths: ['logger.cpp'] });
  assert.equal(plan.executionScope.kind, 'affected-partial');
  assert.deepEqual(plan.executionScope.fullRequiredStages, stages);
  assert.deepEqual(plan.executionScope.units, ['logger']);
  assert.equal(plan.stages.some((stage) => (typeof stage === 'string' ? stage : stage.name) === 'crypto-test'), false);
  for (const lane of ['native', 'wasm', 'sdk']) {
    const stage = plan.stages.find((item) => item.name === `build:${lane}:unit:logger`);
    assert.ok(stage);
    assert.deepEqual(stage.args.slice(-2), ['--module', 'logger']);
  }
  assert.throws(() => createAffectedCiPlan({ sourceRoot: process.cwd(), stages, facts, modifiedPaths: ['logger.cpp'], buildLanes: ['unknown'] }), /lane/u);
});

test('普通full保留原集合，release候选full沿原allocation追加fresh语义owner', async () => {
  const { ciStagesForLayout, OFSL_FULL_STAGES } = await import('../../scripts/ci/ofsl-ci.mjs');
  const { createCiIdentityCapture } = await import('../../scripts/ci/ofsl-ci-identity.mjs');
  const { CASE_ALLOCATION_GRAPH } = await import('../../tests/migration/v2/caseAllocationModel.mjs');
  assert.deepEqual(ciStagesForLayout({ profile: 'full', layout: { mode: 'development' } }), OFSL_FULL_STAGES);
  assert.deepEqual(ciStagesForLayout({ profile: 'full', layout: { mode: 'release' } }), OFSL_FULL_STAGES);
  const definitions = ciStagesForLayout({ profile: 'full', layout: { mode: 'release', candidateId: 'current', version: '2.0.0',
    outputBaseRoot: resolve('temp/filesystem-error-contract-20261101'),
    generated: resolve('temp/filesystem-error-contract-20261101/generated'),
  } });
  assert.deepEqual(definitions.slice(0, OFSL_FULL_STAGES.length), OFSL_FULL_STAGES);
  const added = definitions.filter((stage) => stage.postCutoverScope);
  assert.equal(added.length, new Set(Object.values(CASE_ALLOCATION_GRAPH).filter((item) => item.finalPolicy === 'rerun').map((item) => item.receiptScope)).size);
  const capture = createCiIdentityCapture({ sourceRoot: process.cwd(), profile: 'full', stages: definitions });
  const actual = added.flatMap((stage) => {
    assert.equal(stage.fresh, true);
    assert.ok(stage.args.includes('--post-cutover-cases'));
    return capture.requiredCasesForStage(stage);
  }).sort();
  const expected = Object.entries(CASE_ALLOCATION_GRAPH).filter(([, item]) => item.finalPolicy === 'rerun').map(([id]) => id).sort();
  assert.deepEqual(actual, expected);
  assert.deepEqual(capture.requiredCasesForStage({ name: 'test:ofstd-native' }), []);
  for (const args of [['--affected-lanes=native'], ['--affected', '--verify-execution=missing.json']]) {
    const result = spawnSync(process.execPath, ['scripts/ci/ofsl-ci.mjs', ...args], { cwd: process.cwd(), encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /affected/u);
  }
});

test('生产 capture 在执行前绑定实际源码、工具字节和未知环境，动态依赖拒 complete', async () => {
  const { createCiIdentityCapture } = await import('../../scripts/ci/ofsl-ci-identity.mjs');
  const root = mkdtempSync(resolve(parent, 'capture-'));
  try {
    writeFileSync(resolve(root, 'package.json'), JSON.stringify({ scripts: { smoke: 'node smoke.mjs' } }));
    writeFileSync(resolve(root, 'smoke.mjs'), "import './shared.mjs';\n");
    writeFileSync(resolve(root, 'shared.mjs'), 'export const answer = 42;\n');
    const stage = { name: 'smoke', command: process.execPath, args: ['smoke.mjs'] };
    const factory = createCiIdentityCapture({ sourceRoot: root, profile: 'fast', stages: [stage], environment: { UNKNOWN: 'one' } });
    const before = factory.captureIdentity(stage, 'before');
    assert.equal(before.inputs.complete, true);
    assert.match(before.inputs.files['shared.mjs'], /^[a-f0-9]{64}$/u);
    assert.equal(before.tools.complete, true);
    assert.ok(Object.values(before.tools.files).includes(sha(readFileSync(process.execPath))));
    const next = createCiIdentityCapture({ sourceRoot: root, profile: 'fast', stages: [stage], environment: { UNKNOWN: 'two' } });
    assert.notEqual(before.environment.digest, next.captureIdentity(stage, 'before').environment.digest);
    assert.equal(JSON.stringify(before).includes('one'), false);
    writeFileSync(resolve(root, 'shared.mjs'), "import {readFileSync} from 'node:fs'; readFileSync(process.argv[2]);\n");
    assert.equal(factory.captureIdentity(stage, 'after').inputs.complete, false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('未知动态闭包不扫描全产物且拒复用，完整output owner仍核真实产物字节', async () => {
  const { createCiIdentityCapture } = await import('../../scripts/ci/ofsl-ci-identity.mjs');
  const { captureCiInputs } = await import('../../scripts/ci/ofsl-ci-evidence.mjs');
  const { runOfslCiExecution } = await import('../../scripts/ci/ofsl-ci.mjs');
  const root = mkdtempSync(resolve(parent, 'unknown-outputs-'));
  try {
    writeFileSync(resolve(root, 'package.json'), '{}\n');
    writeFileSync(resolve(root, 'input.txt'), '真实输入\n');
    writeFileSync(resolve(root, 'dynamic.mjs'), 'import {readFileSync} from "node:fs"; console.log(readFileSync("input.txt", "utf8"));\n');
    writeFileSync(resolve(root, 'not-a-directory'), '这不是输出目录；未知stage不得枚举它。\n');
    writeFileSync(resolve(root, 'artifact.bin'), '已知产物A');
    const stage = { name: 'dynamic', command: process.execPath, args: ['dynamic.mjs'], cwd: root };
    const unknown = createCiIdentityCapture({ sourceRoot: root, profile: 'focused', stages: [stage], environment: {},
      layout: { paths: { outputBaseRoot: root, generated: resolve(root, 'not-a-directory') } } });
    const identity = unknown.captureIdentity(stage);
    assert.equal(identity.outputs.complete, false);
    assert.deepEqual(identity.outputs.files, {});
    assert.match(identity.outputs.reason, /闭包/u);
    const execute = (captureIdentity, reuseEvidencePath) => runOfslCiExecution({ profile: 'focused', stages: [stage],
      cwd: root, env: {}, failFast: true }, { sourceRoot: root, evidenceParent: root, replayOutput: false,
      captureIdentity, reuseEvidencePath });
    const first = execute(unknown.captureIdentity);
    const second = execute(unknown.captureIdentity, first.evidencePath);
    assert.deepEqual(JSON.parse(readFileSync(second.evidencePath)).executedStages, ['dynamic']);
    const complete = () => captureCiInputs({ sourceRoot: root, inputPaths: ['dynamic.mjs', 'input.txt'],
      configPaths: ['package.json'], dependencies: { complete: true, units: [] }, environment: {}, toolsComplete: true,
      outputPaths: ['artifact.bin'] });
    const original = execute(complete);
    const reused = execute(complete, original.evidencePath);
    assert.deepEqual(JSON.parse(readFileSync(reused.evidencePath)).verifiedReusedStages, ['dynamic']);
    writeFileSync(resolve(root, 'artifact.bin'), '已知产物B');
    const changed = execute(complete, original.evidencePath);
    assert.deepEqual(JSON.parse(readFileSync(changed.evidencePath)).executedStages, ['dynamic']);
  } finally { rmSync(root, { recursive: true }); }
});

function sha(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

test('真实 npm 包装注入的绝对 prefix 有完整工具闭包，配置与环境变化仍改变身份', async () => {
  const { createCiIdentityCapture, normalizeCiBehaviorEnvironment } = await import('../../scripts/ci/ofsl-ci-identity.mjs');
  const owned = resolve('temp/p42-resume-ci-npm-prefix-20261017');
  mkdirSync(owned, { recursive: true });
  if (!existsSync(resolve(owned, 'README.md'))) writeFileSync(resolve(owned, 'README.md'), 'Plan0042 正常 npm prefix 身份回归的独占夹具，子目录测试结束即清理。\n');
  const root = mkdtempSync(resolve(owned, 'identity-'));
  try {
    const npmCli = resolveNodeBundledNpmCli();
    writeFileSync(resolve(root, 'package.json'), JSON.stringify({ scripts: { environment: 'node environment.mjs', typecheck: 'node smoke.mjs' } }));
    writeFileSync(resolve(root, 'environment.mjs'), 'console.log(JSON.stringify(process.env));\n');
    writeFileSync(resolve(root, 'smoke.mjs'), 'console.log("实际静态门禁成功");\n');
    const userconfig = resolve(root, 'user.npmrc');
    const globalconfig = resolve(root, 'global.npmrc');
    writeFileSync(userconfig, 'audit=false\n');
    writeFileSync(globalconfig, 'fund=false\n');
    const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => /^(?:path|comspec|systemroot|windir|temp|tmp|appdata|localappdata)$/iu.test(name)));
    Object.assign(environment, { USERPROFILE: root, HOME: root, npm_config_userconfig: userconfig, npm_config_globalconfig: globalconfig });
    const wrapped = spawnSync(process.execPath, [npmCli, 'run', '--silent', 'environment'], { cwd: root, env: environment, encoding: 'utf8' });
    assert.equal(wrapped.status, 0, wrapped.stderr);
    const actual = JSON.parse(wrapped.stdout);
    assert.ok(actual.npm_config_prefix, 'prefix 必须来自真实 npm 包装默认注入');
    const stage = { name: 'typecheck', command: process.execPath, args: [npmCli, 'run', 'typecheck'], cwd: root };
    const capture = (env = actual, definition = 'typecheck', current = stage) => createCiIdentityCapture({ sourceRoot: root, profile: 'focused',
      stages: [definition], environment: normalizeCiBehaviorEnvironment({ sourceRoot: root, environment: env, npmCli }).environment }).captureIdentity(current);
    const first = capture();
    assert.equal(first.inputs.complete, true);
    assert.equal(first.tools.complete, true);
    assert.equal(first.tools.files[globalconfig.replaceAll('\\', '/')], sha(readFileSync(globalconfig)));
    assert.equal(first.relocation.complete, true);
    const prefix = capture({ ...actual, npm_config_prefix: resolve(root, 'another-prefix') });
    assert.notEqual(prefix.environment.digest, first.environment.digest);
    assert.notEqual(prefix.relocation.environmentDigest, first.relocation.environmentDigest);
    writeFileSync(globalconfig, 'fund=true\n');
    assert.notDeepEqual(capture().tools.files, first.tools.files, '真实 globalconfig 字节必须参与工具身份');
    for (const value of ['relative-prefix', '${UNKNOWN}/npm']) assert.equal(capture({ ...actual, npm_config_prefix: value }).tools.complete, false);
    assert.equal(capture({ ...actual, npm_config_script_shell: process.env.ComSpec ?? process.env.COMSPEC }).tools.complete, false);
    assert.equal(capture({ ...actual, 'npm_config_script-shell': process.env.ComSpec ?? process.env.COMSPEC }).tools.complete, false);
    assert.equal(capture({ ...actual, 'NPM_CONFIG_NODE-OPTIONS': '--no-warnings' }).tools.complete, false);
    assert.equal(capture({ ...actual, NPM_CONFIG_GLOBALCONFIG: userconfig }).tools.complete, false);
    assert.equal(capture({ ...actual, NPM_CONFIG_USERCONFIG: globalconfig }).tools.complete, false);
    assert.equal(capture({ ...actual, NPM_CONFIG_PREFIX: resolve(root, 'conflicting') }).tools.complete, false);
    const upper = { ...actual, NPM_CONFIG_PREFIX: actual.npm_config_prefix };
    delete upper.npm_config_prefix;
    assert.equal(capture(upper).tools.complete, true, 'Windows 大小写环境键须绑定同一已知 prefix');
    writeFileSync(globalconfig, 'script-shell=cmd.exe\n');
    assert.equal(capture().tools.complete, false);
    const direct = { name: 'typecheck', command: process.execPath, args: ['smoke.mjs'], cwd: root };
    assert.equal(capture(actual, direct, direct).tools.complete, false, '非 npm stage 不能借 prefix 获得工具完整声明');
  } finally { rmSync(root, { recursive: true }); }
});

test('npm 实际 INI 引号及环境替换后的敏感键不能声明配置闭包完整', async () => {
  const { createCiIdentityCapture } = await import('../../scripts/ci/ofsl-ci-identity.mjs');
  const owned = resolve('temp/p42-resume-ci-npm-config-closure-fix-20261017');
  mkdirSync(owned, { recursive: true });
  if (!existsSync(resolve(owned, 'README.md'))) writeFileSync(resolve(owned, 'README.md'), 'Plan0042 npm 配置闭包回归的独占临时夹具及原始日志。\n');
  const root = mkdtempSync(resolve(owned, 'parsed-keys-'));
  try {
    const npmCli = resolveNodeBundledNpmCli();
    writeFileSync(resolve(root, 'package.json'), JSON.stringify({ scripts: { typecheck: 'node smoke.mjs' } }));
    writeFileSync(resolve(root, 'smoke.mjs'), 'console.log("静态门禁成功");\n');
    const external = resolve(root, 'external.npmrc');
    writeFileSync(external, 'fund=false\n');
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => /^(?:path|comspec|systemroot|windir|temp|tmp|appdata|localappdata)$/iu.test(name)));
    Object.assign(env, { HOME: root, USERPROFILE: resolve(root, 'different-profile'), KEY_SUFFIX: 'config', KEY_END: 'shell', NODE_END: 'options', PREFIX_END: 'fix' });
    const stage = { name: 'typecheck', command: process.execPath, args: [npmCli, 'run', 'typecheck'], cwd: root };
    const capture = () => createCiIdentityCapture({ sourceRoot: root, profile: 'focused', stages: ['typecheck'], environment: env }).captureIdentity(stage);
    for (const [name, encoded, value] of [
      ['globalconfig', 'global${KEY_SUFFIX}', external], ['userconfig', 'user${KEY_SUFFIX}', external],
      ['script-shell', 'script-${KEY_END}', 'cmd.exe'], ['node-options', 'node-${NODE_END}', '--no-warnings'],
      ['prefix', 'pre${PREFIX_END}', resolve(root, 'prefix')],
    ]) {
      for (const key of [`"${name}"`, encoded]) {
        writeFileSync(resolve(root, '.npmrc'), `${key}=${value.replaceAll('\\', '/')}\n`);
        const actual = spawnSync(process.execPath, [npmCli, 'config', 'get', name], { cwd: root, env, encoding: 'utf8', shell: false });
        assert.equal(actual.status, 0, actual.stderr);
        assert.equal(actual.stdout.trim().replaceAll('\\', '/'), value.replaceAll('\\', '/'), `真实 npm 必须识别 ${key}`);
        assert.equal(capture().tools.complete, false, `${key} 不能漏掉外部配置或工具`);
      }
    }
  } finally { rmSync(root, { recursive: true }); }
});

test('npm 缺省 HOME 时由 stage 子进程 homedir 绑定真实 userconfig', async () => {
  const { createCiIdentityCapture } = await import('../../scripts/ci/ofsl-ci-identity.mjs');
  const owned = resolve('temp/p42-resume-ci-npm-config-closure-fix-20261017');
  mkdirSync(owned, { recursive: true });
  if (!existsSync(resolve(owned, 'README.md'))) writeFileSync(resolve(owned, 'README.md'), 'Plan0042 npm 配置闭包回归的独占临时夹具及原始日志。\n');
  const root = mkdtempSync(resolve(owned, 'missing-home-'));
  try {
    const npmCli = resolveNodeBundledNpmCli();
    const home = resolve(root, 'child-profile');
    mkdirSync(home);
    writeFileSync(resolve(home, '.npmrc'), 'fund=false\n');
    writeFileSync(resolve(root, 'package.json'), JSON.stringify({ scripts: { typecheck: 'node smoke.mjs' } }));
    writeFileSync(resolve(root, 'smoke.mjs'), 'console.log("静态门禁成功");\n');
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => /^(?:path|comspec|systemroot|windir|temp|tmp|appdata|localappdata)$/iu.test(name)));
    Object.assign(env, { USERPROFILE: home });
    const actual = spawnSync(process.execPath, [npmCli, 'config', 'get', 'userconfig'], { cwd: root, env, encoding: 'utf8', shell: false });
    assert.equal(actual.status, 0, actual.stderr);
    assert.equal(actual.stdout.trim().replaceAll('\\', '/'), resolve(home, '.npmrc').replaceAll('\\', '/'));
    const stage = { name: 'typecheck', command: process.execPath, args: [npmCli, 'run', 'typecheck'], cwd: root, env };
    const capture = createCiIdentityCapture({ sourceRoot: root, profile: 'focused', stages: ['typecheck'], environment: { HOME: root } });
    const identity = capture.captureIdentity(stage);
    assert.equal(identity.tools.complete, true);
    assert.equal(identity.tools.files[resolve(home, '.npmrc').replaceAll('\\', '/')], sha(readFileSync(resolve(home, '.npmrc'))));
  } finally { rmSync(root, { recursive: true }); }
});

test('原 error registry 门禁采集真实受管输入，包装正规化发生在实际执行环境', async () => {
  const { createCiIdentityCapture, normalizeCiBehaviorEnvironment } = await import('../../scripts/ci/ofsl-ci-identity.mjs');
  const root = process.cwd();
  const capture = createCiIdentityCapture({ sourceRoot: root, profile: 'full', stages: ['check:error-registry'] });
  const npmCli = resolveNodeBundledNpmCli();
  const stage = { name: 'check:error-registry', command: process.execPath, args: [npmCli, 'run', 'check:error-registry'] };
  const identity = capture.captureIdentity(stage, 'before');
  assert.equal(identity.inputs.complete, true);
  assert.equal(identity.dependencies.complete, true);
  assert.equal(identity.tools.complete, true);
  assert.equal(identity.outputs.complete, true);
  assert.equal(identity.inputs.files['ofsl/registry/errors.json'], sha(readFileSync('ofsl/registry/errors.json')));
  assert.equal(identity.dependencies.relocationSafe, true);
  const original = { npm_lifecycle_event: 'outer', npm_lifecycle_script: 'outer script', UNKNOWN: 'preserved' };
  assert.equal(capture.captureIdentity({ ...stage, args: [...stage.args, '--', '--write'] }).inputs.complete, false);
  const normalized = normalizeCiBehaviorEnvironment({ sourceRoot: root, environment: original, npmCli });
  assert.equal(normalized.environment.npm_lifecycle_event, undefined);
  assert.equal(normalized.environment.UNKNOWN, 'preserved');
  assert.equal(normalized.environment.npm_execpath, npmCli);
  assert.equal(original.npm_lifecycle_event, 'outer');
  assert.match(normalized.wrapperBinding.digest, /^[a-f0-9]{64}$/u);
  const direct = normalizeCiBehaviorEnvironment({ sourceRoot: root, npmCli, environment: { Path: 'C:/custom', UNKNOWN: 'preserved' } });
  const wrapped = normalizeCiBehaviorEnvironment({ sourceRoot: root, npmCli, environment: {
    PATH: `${resolve(root, 'node_modules/.bin')};C:/custom`, npm_lifecycle_event: 'ci', UNKNOWN: 'preserved',
  } });
  assert.deepEqual(wrapped.environment, direct.environment);
  const changed = normalizeCiBehaviorEnvironment({ sourceRoot: root, npmCli, environment: { Path: 'C:/changed', UNKNOWN: 'preserved' } });
  assert.notDeepEqual(changed.environment, direct.environment);
  const readback = normalizeCiBehaviorEnvironment({ sourceRoot: root, npmCli, environment: {
    ...original, OPENFSN_OFSL_CI_EXECUTION_REFERENCE: 'temp/full-ci-reference.json',
  } });
  const behaviorIdentity = (environment) => createCiIdentityCapture({ sourceRoot: root,
    profile: 'full', stages: ['check:error-registry'], environment }).captureIdentity(stage);
  assert.deepEqual(behaviorIdentity(readback.environment), behaviorIdentity(normalized.environment),
    '执行后新增的纯读回引用不得改变原阶段行为身份');
  assert.notEqual(behaviorIdentity({ ...readback.environment, UNKNOWN: 'changed' }).environment.digest,
    behaviorIdentity(normalized.environment).environment.digest, '其它未知环境仍须绑定实际身份');
});

test('可重定位行为身份只正规化已证明的Source/layout绑定，保留未知环境及路径差异', async () => {
  const { createCiIdentityCapture } = await import('../../scripts/ci/ofsl-ci-identity.mjs');
  const roots = ['a-', 'b-'].map((prefix) => mkdtempSync(resolve(parent, prefix)));
  try {
    const identities = roots.map((root, index) => {
      writeFileSync(resolve(root, 'package.json'), '{}\n');
      writeFileSync(resolve(root, 'smoke.mjs'), 'console.log("成功");\n');
      const stage = { name: 'smoke', command: process.execPath, args: ['smoke.mjs'], cwd: root };
      const layout = { paths: { sourceRoot: root, outputBaseRoot: resolve(root, 'out'), mode: 'release', candidateId: `c${index}` } };
      const environment = { INIT_CWD: root, UNKNOWN: '相同', OPENFSN_OFSL_OUTPUT_LAYOUT: JSON.stringify({
        sourceRoot: root, outputBaseRoot: layout.paths.outputBaseRoot, mode: 'release', candidateId: `c${index}`,
      }) };
      const capture = (env = environment) => createCiIdentityCapture({ sourceRoot: root, profile: 'focused',
        stages: [stage], environment: env, layout }).captureIdentity(stage);
      const identity = capture();
      assert.equal(identity.relocation.complete, true);
      assert.notEqual(identity.relocation.environmentDigest, capture({ ...environment, UNKNOWN: '变化' }).relocation.environmentDigest);
      assert.notEqual(identity.relocation.environmentDigest, capture({ ...environment, INIT_CWD: resolve(root, 'other') }).relocation.environmentDigest);
      return identity;
    });
    assert.notEqual(identities[0].environment.digest, identities[1].environment.digest);
    assert.equal(identities[0].relocation.environmentDigest, identities[1].relocation.environmentDigest);
  } finally { for (const root of roots) rmSync(root, { recursive: true }); }
});
