// 原 CI 的执行结果与 raw；供原 receipt owner 核验，不是第二种 receipt。
import { createHash } from 'node:crypto';
import { closeSync, existsSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, realpathSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { checkGeneratedArtifacts, createArtifactPlan, ensurePathInsideRoot } from '@openfsn/codegen-kit';
import { stableValue } from '../lib/ofsl-package-plan.mjs';

const digest = (value) => createHash('sha256').update(value).digest('hex');
const canonical = (value) => JSON.stringify(stableValue(value));
const slash = (value) => value.replaceAll('\\', '/');
const identityFields = ['inputs', 'dependencies', 'tools', 'config', 'environment', 'outputs'];
const stableExecutionIdentity = (identity) => digest(canonical(Object.fromEntries(
  identityFields.filter((field) => field !== 'outputs').map((field) => [field, identity?.[field] ?? null]),
)));

export function safeCiEvidencePath(root, path) {
  const absolute = ensurePathInsideRoot(root, path, 'CI 证据路径');
  // 悬空链接仍按原 existsSync 合同视为缺失，普通路径只查询一次状态。
  let current = resolve(root);
  for (let ancestor = current; ; ancestor = dirname(ancestor)) {
    const stat = lstatSync(ancestor, { throwIfNoEntry: false });
    if (stat?.isSymbolicLink() && existsSync(ancestor)) throw new Error(`CI 证据根不能穿过链接：${ancestor}`);
    if (dirname(ancestor) === ancestor) break;
  }
  for (const segment of relative(root, absolute).split(/[\\/]/u).filter(Boolean)) {
    current = resolve(current, segment);
    const stat = lstatSync(current, { throwIfNoEntry: false });
    if (stat?.isSymbolicLink() && existsSync(current)) throw new Error(`CI 证据不能穿过链接：${current}`);
  }
  return absolute;
}
const safePath = safeCiEvidencePath;

export function readCiExecutionEvidence({ sourceRoot, evidencePath, expectedDigest } = {}) {
  if (typeof evidencePath !== 'string' || !evidencePath) throw new Error('CI 证据必须提供真实文件路径');
  const path = safePath(resolve(sourceRoot), evidencePath);
  if (!lstatSync(path).isFile()) throw new Error('CI 执行证据路径不是普通文件');
  const bytes = readFileSync(path);
  const sha256 = digest(bytes);
  if (expectedDigest && sha256 !== expectedDigest) throw new Error('CI execution 原始文件摘要不一致');
  return { path, sha256, evidenceRoot: dirname(path), evidence: JSON.parse(bytes.toString('utf8')) };
}

export function ciExecutionReference({ sourceRoot, evidencePath } = {}) {
  const value = readCiExecutionEvidence({ sourceRoot, evidencePath });
  return { path: slash(relative(sourceRoot, value.path)), sha256: value.sha256 };
}

// 原 build/receipt reader 共用此入口：重新读文件与 raw，不信任报告中的绿色摘要。
export function readCiExecutionCoverage({ sourceRoot, reference, requiredStages, requiredCases = [], currentStages, expectedBinding,
  evidenceBoundaryRoot = sourceRoot, archiveRelocation = null } = {}) {
  const loaded = readCiExecutionEvidence({ sourceRoot: archiveRelocation?.rootDir ?? sourceRoot, evidencePath: reference?.path, expectedDigest: reference?.sha256 });
  if (!/^[a-f0-9]{64}$/u.test(reference?.sha256 ?? '')) throw new Error('CI 文件引用缺少原字节摘要');
  const value = loaded.evidence;
  if (value.executionScope?.kind === 'affected-partial') throw new Error('CI affected partial 不具完整profile覆盖，不能签正式receipt');
  if (expectedBinding && canonical(value.executionBinding) !== canonical(expectedBinding)) throw new Error('CI 当前 Source/Output/candidate 绑定不一致');
  if (value.sourceRoot !== resolve(sourceRoot) || value.cwd !== resolve(sourceRoot)) throw new Error('CI 当前 source/cwd 绑定不一致');
  if (!Array.isArray(requiredStages) || new Set(requiredStages).size !== requiredStages.length
    || canonical(value.requiredStages) !== canonical(requiredStages)
    || canonical(value.stages?.map((item) => item.name)) !== canonical(requiredStages)
    || value.ok !== true || value.notExecuted?.length !== 0) throw new Error('CI required 覆盖缺失、重复或未完成');
  const executedStages = [];
  const verifiedReusedStages = [];
  const partialOutputStages = [];
  const optionalSkippedStages = [];
  const reuseIncompleteStages = [];
  const executionIncompleteReasons = [];
  if (!currentStages) executionIncompleteReasons.push('缺少原owner当前stage身份');
  if (!expectedBinding) executionIncompleteReasons.push('缺少当前Source/Output/candidate预期绑定');
  const cases = [];
  const archiveSourceDigests = archiveRelocation ? readArchivedSourceDigests(value.stages, archiveRelocation) : null;
  for (const record of value.stages) {
    const current = currentStages?.find((item) => item.name === record.name);
    if (currentStages) {
      if (!current || current.command !== record.command || canonical(current.args ?? []) !== canonical(record.args)
        || resolve(current.cwd ?? sourceRoot) !== record.cwd) throw new Error(`CI ${record.name} 当前命令/cwd 身份漂移`);
      if (archiveRelocation) {
        verifyArchivedCiSourceIdentity(record, archiveRelocation, archiveSourceDigests);
        if (record.kind === 'executed' && record.identity?.outputs?.complete === false) partialOutputStages.push(record.name);
      }
      for (const field of archiveRelocation ? [] : identityFields) {
        if (field === 'outputs' && record.kind === 'executed' && record.identity?.outputs?.complete === false) {
          partialOutputStages.push(record.name);
          continue;
        }
        if (!record.identity?.[field] || canonical(record.identity[field]) !== canonical(current.identity?.[field])) {
          throw new Error(`CI ${record.name} 当前 ${field} 身份漂移或缺失`);
        }
      }
    }
    if (!['passed', 'skipped'].includes(record.state) || record.exitCode !== 0
      || !Array.isArray(record.cases) || record.cases.some((item) => item.state !== 'passed')) throw new Error(`CI ${record.name} 未完整通过`);
    if (record.kind === 'executed') {
      if (record.cwd !== resolve(sourceRoot)) throw new Error(`CI ${record.name} 当前 cwd 不一致`);
      const raw = validateRaw(record, loaded.evidenceRoot, { allowOptionalSkipped: record.cases.length === 0 });
      if (record.skipped === true && !raw.optionalSkipped) throw new Error('CI skipped/dryRun 未提供真实可选跳过 raw');
      if (raw.optionalSkipped) optionalSkippedStages.push(record.name);
      const stability = record.identityStability;
      if (stability?.complete !== true || stability.before !== stability.after
        || stability.before !== stableExecutionIdentity(record.identity)) {
        executionIncompleteReasons.push(`${record.name} 缺少真实执行前后稳定身份`);
      }
      const optionalAllowed = record.cases.length === 0 && raw.optionalSkipped
        && raw.skipDetails.length > 0 && raw.skipDetails.every((line) => (
          current?.optionalSkipPatterns?.some((pattern) => new RegExp(pattern, 'u').test(line))
        ));
      if ((record.state !== 'passed' || record.skipped !== false || raw.optionalSkipped) && !optionalAllowed) {
        executionIncompleteReasons.push(`${record.name} 存在可选跳过，不能声明完整执行`);
      }
      executedStages.push(record.name);
    } else if (record.kind === 'verified-reused') {
      if (archiveRelocation) throw new Error('当前 archive 合同只接受原始 executed CI，禁止将 reused 链当作自包含原执行');
      const original = readCiExecutionEvidence({ sourceRoot: evidenceBoundaryRoot, evidencePath: record.reusedFrom?.executionPath,
        expectedDigest: record.reusedFrom?.executionSha256 });
      if (original.evidence.ok !== true || original.evidence.notExecuted?.length !== 0) throw new Error('CI 复用原执行未完整成功');
      if (!/^[a-f0-9]{64}$/u.test(record.reusedFrom?.executionSha256 ?? '')) throw new Error('CI 复用缺少原执行文件摘要');
      const checked = verifyCiExecutionEvidence({ ...original, current: { stages: [record] },
        requiredStages: [record.name], requiredCases: record.cases.map((item) => item.id) });
      if (!checked.ok) throw new Error(`CI ${record.name} 复用原件失效：${checked.failures.join('；')}`);
      verifiedReusedStages.push(record.name);
    } else throw new Error(`CI ${record.name} 执行种类无效`);
    if (!identityComplete(record.identity)) reuseIncompleteStages.push(record.name);
    cases.push(...record.cases.map((item) => item.id));
  }
  for (const id of requiredCases) if (cases.filter((item) => item === id).length !== 1) throw new Error(`CI required case 覆盖缺失或重复：${id}`);
  if (canonical([...cases].sort()) !== canonical([...requiredCases].sort())) throw new Error('CI case exact-set 与原 owner 不一致');
  if (canonical(value.executedStages) !== canonical(executedStages)
    || canonical(value.verifiedReusedStages) !== canonical(verifiedReusedStages)) throw new Error('CI executed/reused 分类漂移');
  return { reference: { ...reference }, requiredStages: [...requiredStages], executedStages,
    verifiedReusedStages, cases, notExecuted: [], optionalSkippedStages,
    executionBinding: value.executionBinding ?? null,
    executionMetadataComplete: value.executionMetadataComplete === true,
    executionComplete: executionIncompleteReasons.length === 0,
    executionIncompleteReasons,
    reuseMetadataComplete: reuseIncompleteStages.length === 0,
    reuseIncompleteStages,
    partial: value.executionMetadataComplete !== true || optionalSkippedStages.length > 0 || partialOutputStages.length > 0,
    ...(currentStages ? { partialOutputStages } : {}) };
}

// 归档只核验原 S 的输入字节与原执行稳定元数据，不采集当前工具或环境来冒充原运行。
function verifyArchivedCiSourceIdentity(record, archive, sourceDigests) {
  if (!/^[0-9a-f]{40}$/u.test(archive.sourceCommit ?? '')) throw new Error('archive CI 缺少 source commit');
  for (const field of ['inputs', 'config']) {
    const files = record.identity?.[field]?.files;
    if (!files || typeof files !== 'object') throw new Error(`archive CI ${record.name} 缺少 ${field} 文件身份`);
    for (const [path, expected] of Object.entries(files)) {
      if (isAbsolute(path) || path.includes('\\') || path.split('/').some((part) => !part || part === '..' || part === '.')) throw new Error('archive CI 源码身份路径越界');
      if (sourceDigests.get(path) !== expected) throw new Error(`archive CI ${record.name} 的 ${field} 与 source S 原字节不一致：${path}`);
    }
  }
  if (!record.identity?.dependencies || !record.identity?.tools || !record.identity?.environment) throw new Error('archive CI 原依赖/工具/环境身份缺失');
}

function readArchivedSourceDigests(stages, archive) {
  if (!/^[0-9a-f]{40}$/u.test(archive.sourceCommit ?? '')) throw new Error('archive CI source commit 无效');
  const paths = [...new Set(stages.flatMap((stage) => ['inputs', 'config'].flatMap((field) => Object.keys(stage.identity?.[field]?.files ?? {}))))];
  if (paths.some((path) => /[\r\n\\]/u.test(path) || isAbsolute(path) || path.split('/').some((part) => !part || part === '.' || part === '..'))) throw new Error('archive CI source 路径越界');
  const result = spawnSync('git', ['cat-file', '--batch'], { cwd: archive.rootDir,
    input: Buffer.from(paths.map((path) => `${archive.sourceCommit}:${path}\n`).join(''), 'utf8'), encoding: 'buffer', shell: false, maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0 || result.error || !Buffer.isBuffer(result.stdout)) throw new Error('archive CI 无法读取 Git S 原输入');
  const indexResult = spawnSync('git', ['ls-files', '--stage', '-z'], { cwd: archive.rootDir, encoding: 'buffer', shell: false, maxBuffer: 16 * 1024 * 1024 });
  if (indexResult.status !== 0 || indexResult.error) throw new Error('archive CI 无法读取 F index 文件身份');
  const indexEntries = new Map(indexResult.stdout.toString('utf8').split('\0').filter(Boolean).map((entry) => {
    const match = entry.match(/^(100644|100755) ([0-9a-f]+) 0\t(.+)$/u);
    return match ? [match[3], match[2]] : [entry, null];
  }));
  let offset = 0;
  const digests = new Map();
  for (const path of paths) {
    const end = result.stdout.indexOf(10, offset);
    const header = result.stdout.subarray(offset, end).toString('utf8').match(/^([0-9a-f]+) blob ([0-9]+)$/u);
    if (end < offset || !header) throw new Error(`archive CI 缺少 Git S 普通文件：${path}`);
    const size = Number(header[2]);
    const start = end + 1;
    if (!Number.isSafeInteger(size) || start + size >= result.stdout.length || result.stdout[start + size] !== 10) throw new Error('archive CI Git blob 字节不完整');
    if (indexEntries.get(path) !== header[1]) throw new Error(`archive CI F input 未保持 source S Git blob：${path}`);
    const physical = safePath(archive.rootDir, path);
    if (!lstatSync(physical).isFile()) throw new Error(`archive CI source input 不是普通文件：${path}`);
    // Git blob 身份与工作副本 raw 分别核验，保留受管 CMD 等 CRLF checkout 例外。
    digests.set(path, digest(readFileSync(physical)));
    offset = start + size + 1;
  }
  if (offset !== result.stdout.length) throw new Error('archive CI Git blob 返回集合不精确');
  return digests;
}

function validateRaw(record, evidenceRoot, { allowOptionalSkipped = false } = {}) {
  let optionalSkipped = false;
  const skipDetails = [];
  for (const stream of ['stdout', 'stderr']) {
    const raw = record.raw?.[stream];
    if (!raw || typeof raw.path !== 'string' || !Number.isSafeInteger(raw.bytes) || raw.bytes < 0) throw new Error('缺少 raw 身份');
    const bytes = readFileSync(safePath(resolve(evidenceRoot), raw.path));
    if (bytes.length !== raw.bytes || digest(bytes) !== raw.sha256) throw new Error('raw 字节被更改');
    const text = bytes.toString('utf8');
    if (/(?:^\s*#\s*fail\s+[1-9]\d*|^not ok \d+)/mu.test(text)) throw new Error('raw 含失败结果');
    const skipped = /(?:^\s*#\s*skipped\s+[1-9]\d*|^.*\b#\s*SKIP\b|"skipped(?:VectorCount)?"\s*:\s*[1-9])/mu.test(text);
    if (skipped && !allowOptionalSkipped) throw new Error('raw 含跳过结果');
    skipDetails.push(...text.split(/\r?\n/u).filter((line) => /#\s*SKIP\b/u.test(line)));
    optionalSkipped ||= skipped;
  }
  return { optionalSkipped, skipDetails };
}

function writeRecord(root, path, value) {
  const output = safePath(root, path);
  if (existsSync(output)) throw new Error(`CI 执行证据禁止覆盖：${output}`);
  const text = typeof value === 'string' ? value : `${JSON.stringify(stableValue(value), null, 2)}\n`;
  const result = checkGeneratedArtifacts({ mode: 'write', plan: createArtifactPlan({ outDir: root,
    artifacts: [{ relativeOutputPath: path, text }] }) });
  if (!result.ok) throw new Error(result.failures.join('\n'));
}

export function captureCiFileIdentities({ root, paths }) {
  return Object.fromEntries([...new Set(paths)].sort().map((path) => {
    const file = safePath(root, path);
    const logicalPath = slash(relative(root, file));
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (!stat || (stat.isSymbolicLink() && !existsSync(file))) return [logicalPath, null];
    if (!stat.isFile()) throw new Error(`CI 输入不是普通文件：${file}`);
    return [logicalPath, digest(readFileSync(file))];
  }));
}

export function captureCiInputs({ sourceRoot, environment = process.env, inputPaths,
  dependencies, toolPaths = [process.execPath], toolsComplete = false, outputPaths,
  environmentKeys, outputRoot = sourceRoot, configPaths = ['openfsn.package.json', 'package.json', 'package-lock.json'] } = {}) {
  const root = resolve(sourceRoot);
  let source;
  if (inputPaths) source = captureCiFileIdentities({ root, paths: inputPaths });
  else {
    const git = spawnSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
      cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024,
    });
    if (git.error || git.status !== 0) throw new Error(`CI 完整输入集合读取失败：${git.error?.message ?? git.stderr}`);
    source = captureCiFileIdentities({ root, paths: git.stdout.split('\0').filter(Boolean) });
  }
  const tools = {};
  for (const path of [...new Set(toolPaths)].sort()) {
    if (!isAbsolute(path)) throw new Error(`CI 工具身份必须是实际绝对路径：${path}`);
    const actual = realpathSync(path);
    tools[slash(actual)] = digest(readFileSync(actual));
  }
  return {
    inputs: { complete: true, files: source },
    dependencies: dependencies ?? { complete: false, reason: '尚未接入原 stage/case 完整依赖投影' },
    tools: { complete: toolsComplete, files: tools },
    config: { complete: true, files: captureCiFileIdentities({ root, paths: configPaths }) },
    environment: { digest: digest(canonical(environmentKeys
      ? Object.fromEntries([...new Set(environmentKeys)].sort().map((key) => [key, environment[key] ?? null])) : environment)) },
    outputs: { complete: Array.isArray(outputPaths), root: resolve(outputRoot),
      files: outputPaths ? captureCiFileIdentities({ root: outputRoot, paths: outputPaths }) : {} },
  };
}

export function listCiOutputFiles(root) {
  if (!existsSync(root)) return [];
  safePath(root, root);
  const result = [];
  const walk = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const file = safePath(root, resolve(directory, entry.name));
      if (entry.isDirectory()) walk(file);
      else if (entry.isFile()) result.push(slash(relative(root, file)));
      else throw new Error(`CI 输出身份拒绝特殊文件：${file}`);
    }
  };
  walk(root);
  return result.sort();
}

function identityComplete(identity) {
  if (!identity || identityFields.some((field) => !identity[field] || typeof identity[field] !== 'object')) return false;
  if (!/^[a-f0-9]{64}$/u.test(identity.environment.digest ?? '')) return false;
  for (const field of ['inputs', 'dependencies', 'tools', 'config', 'outputs']) {
    if (identity[field].complete !== true) return false;
  }
  for (const field of ['inputs', 'tools', 'config', 'outputs']) {
    const files = identity[field].files;
    if (!files || typeof files !== 'object' || Array.isArray(files)
      || Object.values(files).some((value) => !/^[a-f0-9]{64}$/u.test(value))) return false;
  }
  return Object.keys(identity.inputs.files).length > 0 && Object.keys(identity.tools.files).length > 0;
}

const freshStage = (stage) => stage.fresh === true || /(?:cold|perf|saniti[sz]er|fresh|offline|readback|isolation)/iu.test(stage.name);
const relativeArgv = (args, root) => args.map((arg) => {
  if (!isAbsolute(arg)) return arg;
  const logical = relative(root, arg);
  return logical && !logical.startsWith('..') && !isAbsolute(logical) ? `<source>/${slash(logical)}` : arg;
});

function relocatedBehavior(record, current) {
  const old = record.identity?.relocation;
  const now = current.identity?.relocation;
  if (freshStage(current) || old?.complete !== true || now?.complete !== true
    || old.contract !== 'source-relative-readonly-v1' || now.contract !== old.contract) return false;
  for (const [entry, binding] of [[record, old], [current, now]]) {
    if (!isAbsolute(binding.sourceRoot ?? '') || resolve(binding.sourceRoot) !== entry.cwd
      || slash(entry.cwd) !== binding.cwd || !isAbsolute(binding.outputRoot ?? '')
      || canonical(relativeArgv(entry.args, entry.cwd)) !== canonical(binding.args)
      || !/^[a-f0-9]{64}$/u.test(binding.environmentDigest ?? '')
      || Object.keys(entry.identity.outputs.files).length !== 0
      || resolve(entry.identity.outputs.root ?? '') !== resolve(binding.outputRoot)) return false;
  }
  if (canonical(old.args) !== canonical(now.args) || old.environmentDigest !== now.environmentDigest) return false;
  const project = (identity, binding) => Object.fromEntries(identityFields.map((field) => {
    const value = structuredClone(identity[field]);
    if (field === 'dependencies') {
      if (value.sourceRoot !== binding.sourceRoot || value.relocationSafe !== true) return [field, null];
      value.sourceRoot = '<source>';
    }
    if (field === 'environment') value.digest = binding.environmentDigest;
    if (field === 'outputs') value.root = '<output>';
    if (field === 'tools') value.files = Object.fromEntries(Object.entries(value.files).map(([file, hash]) => {
      const logical = relative(binding.sourceRoot, file);
      return [logical && !logical.startsWith('..') && !isAbsolute(logical) ? `<source>/${slash(logical)}` : file, hash];
    }));
    return [field, value];
  }));
  const left = project(record.identity, old);
  const right = project(current.identity, now);
  return left.dependencies !== null && right.dependencies !== null && canonical(left) === canonical(right);
}

export function verifyCiExecutionEvidence({ evidence, current, evidenceRoot, requiredStages, requiredCases = [] } = {}) {
  const failures = [];
  if (!Array.isArray(requiredStages) || requiredStages.length === 0 || new Set(requiredStages).size !== requiredStages.length) {
    return { ok: false, failures: ['必须由原 owner 提供不重复的 required stage 集合'], verifiedStages: [], verifiedCases: [] };
  }
  if (!Array.isArray(requiredCases) || new Set(requiredCases).size !== requiredCases.length) {
    return { ok: false, failures: ['required case 集合无效或重复'], verifiedStages: [], verifiedCases: [] };
  }
  const old = evidence?.stages;
  const now = current?.stages;
  if (!Array.isArray(old) || !Array.isArray(now) || typeof evidenceRoot !== 'string') {
    return { ok: false, failures: ['缺少原执行结果、当前投影或 raw 根目录'], verifiedStages: [], verifiedCases: [] };
  }
  const verifiedStages = [];
  const verifiedCases = [];
  for (const name of requiredStages) {
    const records = old.filter((item) => item.name === name);
    const currents = now.filter((item) => item.name === name);
    const before = failures.length;
    if (records.length !== 1 || currents.length !== 1) { failures.push(`${name} 缺失或重复`); continue; }
    const record = records[0];
    const expected = currents[0];
    if (record.kind !== 'executed' || record.state !== 'passed' || record.exitCode !== 0 || record.skipped !== false) failures.push(`${name} 不是完整成功执行`);
    const stability = record.identityStability;
    if (stability?.complete !== true || stability.before !== stability.after
      || stability.before !== stableExecutionIdentity(record.identity)) failures.push(`${name} 缺少真实执行前后稳定身份`);
    if (!Array.isArray(record.cases)) failures.push(`${name} 缺少 case 执行集合`);
    const relocated = identityComplete(record.identity) && identityComplete(expected.identity) && relocatedBehavior(record, expected);
    if (record.command !== expected.command || (!relocated && canonical(record.args) !== canonical(expected.args))
      || !Array.isArray(record.args) || typeof record.command !== 'string' || !record.command) failures.push(`${name} 命令身份不一致`);
    if (!isAbsolute(record.cwd ?? '') || (!relocated && record.cwd !== expected.cwd)) failures.push(`${name} 工作目录身份不一致`);
    if (!identityComplete(record.identity) || !identityComplete(expected.identity)) failures.push(`${name} 必要输入元数据不完整`);
    else if (!relocated) for (const field of identityFields) if (canonical(record.identity[field]) !== canonical(expected.identity[field])) failures.push(`${name} ${field} 已失效`);
    try { validateRaw(record, evidenceRoot); } catch (error) { failures.push(`${name} raw：${error.message}`); }
    if (before === failures.length) {
      verifiedStages.push(name);
      for (const item of record.cases ?? []) {
        if (item.state === 'passed') verifiedCases.push(item.id);
        else failures.push(`${name} case ${item.id} 并未通过`);
      }
    }
  }
  for (const id of requiredCases) if (verifiedCases.filter((value) => value === id).length !== 1) failures.push(`required case 缺失、重复或未通过：${id}`);
  return { ok: failures.length === 0, failures, verifiedStages, verifiedCases };
}

function replay(file, stream) {
  const fd = openSync(file, 'r');
  const buffer = Buffer.alloc(64 * 1024);
  try {
    let count;
    while ((count = readSync(fd, buffer, 0, buffer.length, null)) > 0) stream.write(buffer.subarray(0, count));
  } finally { closeSync(fd); }
}

function readFrozenPrefix(file, bytes) {
  const fd = openSync(file, 'r');
  const buffer = Buffer.alloc(bytes);
  let offset = 0;
  try {
    while (offset < buffer.length) {
      const count = readSync(fd, buffer, offset, buffer.length - offset, offset);
      if (count === 0) throw new Error('CI stage raw 在冻结读取期间意外缩短');
      offset += count;
    }
    return buffer;
  } finally { closeSync(fd); }
}

export function createCiExecutionRecorder({ sourceRoot, profile, requiredStages, environment,
  cwd = sourceRoot, evidenceParent, evidenceBoundaryRoot = sourceRoot,
  captureIdentity = (stage) => captureCiInputs({ sourceRoot, environment: stage.env ?? environment }),
  captureCases = () => [], requiredCasesForStage = () => [], reuseEvidencePath,
  wrapperBinding = null, executionBinding = null, executionScope = null, replayOutput = true } = {}) {
  if (reuseEvidencePath !== undefined) {
    if (typeof reuseEvidencePath !== 'string') throw new Error('CI 复用证据必须是文件路径');
    safePath(resolve(evidenceBoundaryRoot), reuseEvidencePath);
  }
  const parent = safePath(resolve(sourceRoot), evidenceParent ?? 'temp');
  mkdirSync(parent, { recursive: true });
  const root = mkdtempSync(resolve(parent, 'ci-execution-'));
  writeRecord(root, 'README.md', '本目录归原 OFSL CI 所有，保存本轮 stage 执行结果与完整 raw；非正式 receipt，不可覆盖旧证据。\n');
  const stdio = ['inherit', 'inherit', 'inherit'];
  const records = [];
  const ownedPaths = new Set();
  let active;
  let reusedRecord;
  const writeOwnedRecord = (path, value) => {
    const output = safePath(root, path);
    const existed = existsSync(output);
    try { writeRecord(root, path, value); }
    finally {
      if (!existed && existsSync(output)) ownedPaths.add(path);
    }
  };
  const writeOwnedFile = (path, value, options) => {
    const output = safePath(root, path);
    const existed = existsSync(output);
    try { writeFileSync(output, value, options); }
    finally {
      if (!existed && existsSync(output)) ownedPaths.add(path);
    }
  };
  const removeOwnedPath = (path) => {
    if (!ownedPaths.has(path)) return null;
    try {
      unlinkSync(safePath(root, path));
      ownedPaths.delete(path);
      return null;
    } catch (error) {
      if (error?.code === 'ENOENT') {
        ownedPaths.delete(path);
        return null;
      }
      return error;
    }
  };
  const closeActive = (state = active) => {
    if (!state) return;
    let failure;
    while (state.fds.length > 0) {
      const fd = state.fds.shift();
      try { closeSync(fd); }
      catch (error) { failure ??= error; }
    }
    if (failure) throw failure;
  };
  const cleanupAttempt = (state, { includeFinal = false, includeRecord = false } = {}) => {
    if (!state) return;
    let failure;
    try { closeActive(state); }
    catch (error) { failure ??= error; }
    const paths = [...Object.values(state.stagingPaths)];
    if (includeFinal) paths.push(...Object.values(state.paths));
    if (includeRecord) paths.push(state.recordPath);
    for (const path of paths) {
      const error = removeOwnedPath(path);
      if (error && !['EACCES', 'EBUSY', 'EPERM'].includes(error?.code)) failure ??= error;
    }
    if (failure) throw failure;
  };
  return {
    root, stdio,
    verifyStageReuse(stage) {
      if (!reuseEvidencePath || freshStage(stage)) return null;
      try {
        // 每阶段即时读取原文件，不能以先前预选或内存中的 passed 代替核验。
        const original = readCiExecutionEvidence({ sourceRoot: evidenceBoundaryRoot, evidencePath: reuseEvidencePath });
        if (original.evidence.profile !== profile || original.evidence.ok !== true || original.evidence.notExecuted?.length !== 0) return null;
        const current = { name: stage.name, command: stage.command, args: stage.args ?? [],
          cwd: resolve(stage.cwd ?? cwd), identity: captureIdentity(stage, 'before') };
        const verified = verifyCiExecutionEvidence({ ...original, current: { stages: [current] },
          requiredStages: [stage.name], requiredCases: requiredCasesForStage(stage) });
        if (!verified.ok) return null;
        const prior = original.evidence.stages.find((item) => item.name === stage.name);
        reusedRecord = { ...prior, ...current, kind: 'verified-reused', elapsedMs: 0,
          reusedFrom: { executionPath: original.path, executionSha256: original.sha256, stageName: stage.name } };
        return { status: 0, executionKind: 'verified-reused' };
      } catch { return null; }
    },
    onStageStart(stage) {
      if (active) throw new Error('CI stage 不得交叠');
      const ordinal = String(records.length + 1).padStart(3, '0');
      const prefix = `${ordinal}-${stage.name.replace(/[^a-zA-Z0-9_-]/gu, '_')}`;
      const paths = { stdout: `${prefix}.stdout.raw`, stderr: `${prefix}.stderr.raw` };
      const stagingPaths = { stdout: `${prefix}.stdout.active.raw`, stderr: `${prefix}.stderr.active.raw` };
      const state = { stage, paths, stagingPaths, recordPath: `${ordinal}.json`, fds: [] };
      active = state;
      try {
        state.identity = captureIdentity(stage, 'before');
        for (const stream of ['stdout', 'stderr']) {
          const path = stagingPaths[stream];
          const fd = openSync(safePath(root, path), 'wx');
          state.fds.push(fd);
          ownedPaths.add(path);
        }
        [stdio[1], stdio[2]] = state.fds;
      } catch (error) {
        active = null;
        try { cleanupAttempt(state, { includeFinal: true, includeRecord: true }); } catch {}
        throw error;
      }
    },
    onStageEnd(result) {
      if (result.executionKind === 'verified-reused') {
        if (!reusedRecord || reusedRecord.name !== result.name || active) throw new Error('CI 复用结果与证据 owner 不符');
        records.push(reusedRecord);
        writeOwnedRecord(`${String(records.length).padStart(3, '0')}.json`, reusedRecord);
        reusedRecord = null;
        return;
      }
      if (!active || active.stage.name !== result.name) throw new Error('CI stage 结果与 raw owner 不符');
      const state = active;
      try {
        const frozenBytes = Object.fromEntries(['stdout', 'stderr'].map((stream, index) => (
          [stream, fstatSync(state.fds[index]).size]
        )));
        closeActive(state);
        const raw = {};
        let skipped = result.skipped === true;
        for (const stream of ['stdout', 'stderr']) {
          const path = state.paths[stream];
          const stagingPath = safePath(root, state.stagingPaths[stream]);
          const finalPath = safePath(root, path);
          writeOwnedFile(path, readFrozenPrefix(stagingPath, frozenBytes[stream]), { flag: 'wx' });
          const bytes = readFileSync(finalPath);
          raw[stream] = { path, sha256: digest(bytes), bytes: bytes.length };
          if (/^\s*# (?:skipped [1-9]\d*|.*\bSKIP\b)/mu.test(bytes.toString('utf8'))) skipped = true;
          if (replayOutput) replay(finalPath, process[stream]);
        }
        const afterIdentity = captureIdentity(state.stage, 'after');
        const beforeDigest = stableExecutionIdentity(state.identity);
        const afterDigest = stableExecutionIdentity(afterIdentity);
        const identity = { ...state.identity, outputs: afterIdentity.outputs };
        for (const field of identityFields.filter((name) => name !== 'outputs')) {
          if (canonical(state.identity[field]) !== canonical(afterIdentity[field])) {
            identity.inputs = { ...identity.inputs, complete: false, reason: `stage 执行期间 ${field} 变化` };
          }
        }
        const cases = captureCases(state.stage, result, { raw, evidenceRoot: root });
        cleanupAttempt(state);
        const record = { name: result.name, kind: 'executed', state: result.status === 0 ? (skipped ? 'skipped' : 'passed') : 'failed',
          exitCode: result.status, skipped, command: result.command, args: result.args, cwd: resolve(state.stage.cwd ?? cwd),
          elapsedMs: result.elapsedMs, timeoutMs: result.timeoutMs, error: result.error ?? null,
          identity, identityStability: { complete: beforeDigest === afterDigest, before: beforeDigest, after: afterDigest },
          raw, cases };
        writeOwnedRecord(state.recordPath, record);
        records.push(record);
      } catch (error) {
        try { cleanupAttempt(state, { includeFinal: true, includeRecord: true }); } catch {}
        throw error;
      } finally {
        active = null;
      }
    },
    finish(result) {
      const state = active;
      active = null;
      cleanupAttempt(state, { includeFinal: true, includeRecord: true });
      const executed = new Set(records.map((record) => record.name));
      const value = { profile, sourceRoot: resolve(sourceRoot), cwd: resolve(cwd), ok: result.ok,
        wrapperBinding,
        executionBinding,
        executionScope,
        requiredStages, elapsedMs: result.elapsedMs, stages: records,
        executedStages: records.filter((record) => record.kind === 'executed').map((record) => record.name),
        verifiedReusedStages: records.filter((record) => record.kind === 'verified-reused').map((record) => record.name),
        notExecuted: requiredStages.filter((name) => !executed.has(name)),
        executionMetadataComplete: records.every((record) => identityComplete(record.identity)),
        reuseMetadataComplete: records.every((record) => identityComplete(record.identity)),
        formalReuseEnabled: false };
      const executionPath = 'execution.json';
      const stagingPath = 'execution.active.json';
      const finalPath = safePath(root, executionPath);
      const completed = { ...result, evidenceRoot: root, evidencePath: finalPath };
      writeOwnedRecord(stagingPath, value);
      if (existsSync(finalPath)) throw new Error(`CI 执行证据禁止覆盖：${finalPath}`);
      renameSync(safePath(root, stagingPath), finalPath);
      ownedPaths.delete(stagingPath);
      ownedPaths.add(executionPath);
      return completed;
    },
    abort() {
      const state = active;
      active = null;
      reusedRecord = null;
      const failures = [];
      try { closeActive(state); }
      catch (error) { failures.push({ path: null, code: error?.code ?? null, message: error?.message ?? String(error) }); }
      for (const path of [...ownedPaths]) {
        const error = removeOwnedPath(path);
        if (error) failures.push({ path, code: error?.code ?? null, message: error?.message ?? String(error) });
      }
      records.length = 0;
      return { failures };
    },
  };
}
