import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import { buildCandidateStagePlan } from '../../scripts/build/build-all.mjs';
import { loadModulesRegistry } from '../../scripts/generator/load-sdk-targets.mjs';
import { listReleaseEligibleModules } from '../../scripts/release/module-profiles.mjs';
import { resolveProfiles } from '../../scripts/build/build-active-profiles.mjs';
import { sha256OfCanonicalJson } from '../../scripts/release/lib/release-utils.mjs';
import { resolveNodeBundledNpmCli } from '../../scripts/lib/node-bundled-npm.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const parent = resolve(repoRoot, 'temp/p42-ci-env-boundary-fix-20261018');
if (!existsSync(resolve(repoRoot, 'temp'))) mkdirSync(resolve(repoRoot, 'temp'));
assert.equal(lstatSync(resolve(repoRoot, 'temp')).isSymbolicLink(), false);
if (!existsSync(parent)) {
  mkdirSync(parent);
  writeFileSync(resolve(parent, 'README.md'), 'Plan0042 CI npm 包装环境边界回归夹具；保留本轮原始执行证据。\n');
}
assert.equal(lstatSync(parent).isSymbolicLink(), false);
const moduleUrl = (name) => pathToFileURL(resolve(repoRoot, name)).href;

function candidate(root) {
  const eligibleProfiles = listReleaseEligibleModules().map((name) => (name === 'foundation' ? 'ofstd' : name));
  const config = JSON.parse(readFileSync(resolve(repoRoot, 'openfsn.package.json'), 'utf8'));
  config.version = '2.0.0';
  if (config?.extensions?.['openfsn.ofsl']?.options) {
    config.extensions['openfsn.ofsl'].options.profiles = eligibleProfiles;
  }
  writeFileSync(resolve(root, 'openfsn.package.json'), `${JSON.stringify(config)}\n`, { flag: 'wx' });
  cpSync(resolve(repoRoot, 'baseline'), resolve(root, 'baseline'), { recursive: true, filter: (path) => {
    assert.equal(lstatSync(path).isSymbolicLink(), false); return true;
  } });
  mkdirSync(resolve(root, 'ofsl/registry'), { recursive: true });
  const registry = { ...loadModulesRegistry(), activeProfiles: eligibleProfiles };
  writeFileSync(resolve(root, 'ofsl/registry/modules.json'), `${JSON.stringify(registry, null, 2)}\n`, { flag: 'wx' });
  const requiredProfiles = resolveProfiles(registry.activeProfiles, registry)
    .map(({ name, moduleNames }) => ({ profile: name, contractUnits: moduleNames }));
  const digest = 'a'.repeat(64);
  const sourceCommit = 'b'.repeat(40);
  const receiptCoverageDigestMap = { caseAllocation: digest, contract: digest, cutover: digest, modules: digest, ofstd: digest, final: null };
  const receipts = Object.fromEntries(['contractReceipt', 'cutoverReceipt', 'moduleReceipt', 'ofstdReceipt', 'cutoverReadyReceipt']
    .map((name) => [name, { path: `reports/migrations/v2/${name}.json`, receiptDigest: digest }]));
  const body = { version: '2.0.0', againstVersion: '0.8.0', status: 'cutover-applied', candidateId: 'wrapper-boundary',
    sourceCommit, sourceTreeDigest: digest, cutoverDigest: digest, generationRunId: '包装边界回归',
    sourceDigestMap: { foundation: digest }, idlDigestMap: { foundation: digest },
    aggregateSourceDigest: sha256OfCanonicalJson({ foundation: digest }), aggregateIdlDigest: sha256OfCanonicalJson({ foundation: digest }),
    dirtyState: { boundToCommit: true, sourceCommit }, requiredProfiles, receiptCoverageDigestMap,
    receipts: { ...receipts, finalReceipt: null }, candidateInputs: { candidateId: 'wrapper-boundary',
      postCutoverSourceTreeDigest: digest, cutoverDigest: digest, version: '2.0.0', againstVersion: '0.8.0',
      toolchain: {}, requiredProfiles, receiptCoverageDigestMap } };
  return buildCandidateStagePlan({ version: '2.0.0', candidateManifest: { ...body, manifestDigest: sha256OfCanonicalJson(body) }, outputRoot: root, sourceRoot: root, registry });
}

test('候选真实嵌套npm入口与原严格readback共用环境身份，仍拒绝未知变量及路径配置漂移', () => {
  const root = mkdtempSync(resolve(parent, 'boundary-'));
  const stage = candidate(root).stages.find((item) => item.name === 'ci');
  assert.equal(stage.command, process.execPath);
  assert.equal(stage.shell, false);
  // 保留候选计划的实际入口和参数前缀，仅把昂贵 full 脚本替换为最小原 recorder。
  const runIndex = stage.commandArgs.indexOf('run');
  const invocation = { command: stage.command, args: [...stage.commandArgs.slice(0, runIndex), 'run', '--silent', 'capture'] };
  writeFileSync(resolve(root, 'invocation.json'), `${JSON.stringify(invocation)}\n`);
  writeFileSync(resolve(root, 'package.json'), `${JSON.stringify({ scripts: { outer: 'node outer.mjs', capture: 'node capture.mjs', typecheck: 'node smoke.mjs' } })}\n`);
  writeFileSync(resolve(root, 'smoke.mjs'), 'console.log("真实最小静态门禁通过");\n');
  const imports = `import { normalizeCiBehaviorEnvironment, createCiIdentityCapture } from ${JSON.stringify(moduleUrl('scripts/ci/ofsl-ci-identity.mjs'))};
import { runOfslCiExecution } from ${JSON.stringify(moduleUrl('scripts/ci/ofsl-ci.mjs'))};
import { ciExecutionReference, readCiExecutionCoverage } from ${JSON.stringify(moduleUrl('scripts/ci/ofsl-ci-evidence.mjs'))};
import { resolveNodeBundledNpmCli } from ${JSON.stringify(moduleUrl('scripts/lib/node-bundled-npm.mjs'))};
import { resolve } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
const root = process.cwd();
const npmCli = resolveNodeBundledNpmCli();
const normalize = (environment) => normalizeCiBehaviorEnvironment({ sourceRoot: root, environment, npmCli }).environment;
const environment = normalize(process.env);
const definition = { name: 'typecheck', command: process.execPath, args: [npmCli, 'run', 'typecheck'], cwd: root };
const factory = (env = environment) => createCiIdentityCapture({ sourceRoot: root, profile: 'focused', stages: ['typecheck'], environment: env });
const binding = { sourceRoot: root, outputRoot: root, candidateId: null, mode: 'development' };
`;
  writeFileSync(resolve(root, 'capture.mjs'), `${imports}
const startedAt = new Date().toISOString();
const result = runOfslCiExecution({ profile: 'focused', stages: ['typecheck'], defaultCommand: process.execPath,
  defaultArgsPrefix: [npmCli], cwd: root, env: environment }, { sourceRoot: root, evidenceParent: root,
  ...factory(), executionBinding: binding, replayOutput: false });
console.log(JSON.stringify({ pid: process.pid, ppid: process.ppid, startedAt, finishedAt: new Date().toISOString(),
  reference: ciExecutionReference({ sourceRoot: root, evidencePath: result.evidencePath }) }));
`);
  writeFileSync(resolve(root, 'outer.mjs'), `${imports}
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
const invocation = JSON.parse(readFileSync('invocation.json'));
const startedAt = new Date().toISOString();
const result = spawnSync(invocation.command, invocation.args, { encoding: 'utf8', shell: false, windowsHide: true });
assert.equal(result.status, 0, result.stderr);
const child = JSON.parse(result.stdout);
writeFileSync('processes.json', JSON.stringify({ pid: process.pid, ppid: process.ppid, startedAt,
  child, finishedAt: new Date().toISOString(), childExitCode: result.status }) + '\\n');
const loaded = JSON.parse(readFileSync(resolve(root, child.reference.path)));
const current = (env = environment) => ({ ...definition, identity: factory(env).captureIdentity(definition, 'after') });
const options = { sourceRoot: root, reference: child.reference, requiredStages: ['typecheck'], requiredCases: [], expectedBinding: binding };
const coverage = readCiExecutionCoverage({ ...options, currentStages: [current()] });
assert.equal(coverage.executionComplete, true);
assert.deepEqual(coverage.partialOutputStages, []);
assert.deepEqual(coverage.cases, []);
assert.equal(loaded.stages[0].identityStability.complete, true);
assert.throws(() => readCiExecutionCoverage({ ...options, requiredCases: ['缺失的原owner用例'], currentStages: [current()] }), /required case/);
const variant = (name, mutate) => {
  const value = structuredClone(loaded);
  mutate(value);
  const evidencePath = resolve(root, child.reference.path, '..', name + '.json');
  writeFileSync(evidencePath, JSON.stringify(value) + '\\n');
  return readCiExecutionCoverage({ ...options, reference: ciExecutionReference({ sourceRoot: root, evidencePath }), currentStages: [current()] });
};
assert.equal(variant('不稳定身份', (value) => { value.stages[0].identityStability.complete = false; }).executionComplete, false);
assert.throws(() => variant('原始输出漂移', (value) => { value.stages[0].raw.stdout.sha256 = '0'.repeat(64); }), /raw 字节/);
const partial = variant('动态产物局部闭包', (value) => {
  value.stages[0].identity.outputs.complete = false;
  value.executionMetadataComplete = false;
});
assert.equal(partial.executionComplete, true);
assert.equal(partial.executionMetadataComplete, false);
assert.equal(partial.reuseMetadataComplete, false);
assert.deepEqual(partial.partialOutputStages, ['typecheck']);
for (const env of [{ ...environment, UNKNOWN_BEHAVIOR: '发生变化' }, { ...environment, [process.platform === 'win32' ? 'Path' : 'PATH']: root }]) {
  assert.throws(() => readCiExecutionCoverage({ ...options, currentStages: [current(env)] }), /身份漂移/);
}
writeFileSync('.npmrc', 'audit=false\\n');
assert.throws(() => readCiExecutionCoverage({ ...options, currentStages: [current()] }), /身份漂移/);
console.log(JSON.stringify({ pid: process.pid, ppid: process.ppid, childPid: child.pid, childParentPid: child.ppid,
  startedAt, finishedAt: new Date().toISOString(), childExitCode: result.status, executionComplete: coverage.executionComplete,
  requiredCases: coverage.cases, partialOutputStages: coverage.partialOutputStages }));
`);
  const npmCli = resolveNodeBundledNpmCli();
  const startedAt = new Date().toISOString();
  const result = spawnSync(process.execPath, [npmCli, 'run', '--silent', 'outer'], { cwd: root, encoding: 'utf8', shell: false, windowsHide: true });
  writeFileSync(resolve(root, 'test-process.json'), `${JSON.stringify({ pid: process.pid, ppid: process.ppid,
    startedAt, finishedAt: new Date().toISOString(), exitCode: result.status })}\n`);
  writeFileSync(resolve(root, 'outer.stdout.raw'), result.stdout);
  writeFileSync(resolve(root, 'outer.stderr.raw'), result.stderr);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).partialOutputStages, []);
});
