import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { posix, win32 } from 'node:path';
import { releaseGitEnvironment } from './release-git-environment.mjs';
import { runReleaseProcess, sha256OfCanonicalJson } from './release-utils.mjs';

export const INITIAL_REFERENCE_MECHANISM = Object.freeze([
  'scripts/compiler/compile-dsl.mjs',
  'scripts/generator/generate-from-idl.mjs',
  'tests/migration/v2/sourceTargetExpectation.mjs',
]);
const projectionCode = "import { readCurrentSourceApprovalDigest } from './tests/migration/v2/sourceTargetExpectation.mjs'; const result = readCurrentSourceApprovalDigest(); process.stdout.write(JSON.stringify({rowCount:result.rowCount,sourceApprovalDigest:result.sourceApprovalDigest}));";
const clearedEnvironment = new Set(['OPENFSN_OFSL_OUTPUT_LAYOUT', 'OPENFSN_VALIDATED_BUILD_PROFILES', 'NODE_OPTIONS', 'NODE_PATH']);
const hexDigest = /^[0-9a-f]{64}$/u;

export function describeBaselineBytes(path, bytes) {
  return { path, sha256: createHash('sha256').update(bytes).digest('hex'), sizeBytes: bytes.length };
}

export function readBaselineGit(rootDir, args, encoding = 'utf8') {
  const result = runReleaseProcess('git', args, {
    cwd: rootDir, env: releaseGitEnvironment(), encoding, timeout: 30_000, maxBuffer: 32 * 1024 * 1024,
  });
  if (result.error || result.status !== 0) throw new Error(`Git baseline 核验失败：${args[0]}`);
  return result.stdout;
}

export function readBaselineGitFile(rootDir, commit, path) {
  if (!/^[0-9a-f]{40}$/u.test(commit ?? '')) throw new Error('baseline Git commit 无效');
  const entry = readBaselineGit(rootDir, ['ls-tree', commit, '--', path]);
  if (!/^100(?:644|755) blob /u.test(entry) || !entry.trimEnd().endsWith(`\t${path}`)) {
    throw new Error(`baseline Source 原件必须为 Git 普通文件：${path}`);
  }
  return readBaselineGit(rootDir, ['show', `${commit}:${path}`], null);
}

function initialCommands(build, units) {
  return [
    ['compiler', [INITIAL_REFERENCE_MECHANISM[0], '--check', '--all-modules', '--profile', 'v2']],
    ['generator', [INITIAL_REFERENCE_MECHANISM[1], '--check', '--modules', units.join(','),
      '--out-dir', build.outputRoot, '--mode', 'release', '--candidate-id', build.candidateId]],
    ['projection', ['--input-type=module', '-e', projectionCode]],
  ];
}

function assertApprovedProjection(bytes, approval) {
  const result = JSON.parse(bytes.toString('utf8'));
  if (result.rowCount !== approval.rows || result.sourceApprovalDigest !== approval.sourceApprovalDigest) {
    throw new Error('历史 Source 机械投影与 Decision0001 批准摘要不一致');
  }
}

export function captureInitialMechanicalEvidence(build, units, approval) {
  const environment = releaseGitEnvironment();
  for (const key of Object.keys(environment)) {
    if (clearedEnvironment.has(key.toUpperCase())) delete environment[key];
  }
  const executable = process.execPath;
  const nodeBytes = readFileSync(executable);
  const tool = { ...describeBaselineBytes(executable, nodeBytes), version: process.version };
  const environmentDigest = sha256OfCanonicalJson(environment);
  const captures = initialCommands(build, units).map(([name, args]) => {
    const command = { cwd: build.sourceRoot, argv: [executable, ...args] };
    const result = runReleaseProcess(executable, args, {
      cwd: command.cwd, env: environment, encoding: null, timeout: 120_000, maxBuffer: 32 * 1024 * 1024,
    });
    if (result.error || result.status !== 0) {
      const detail = String(result.stderr ?? result.stdout ?? result.error?.message ?? '').slice(-1600);
      throw new Error(`历史 Source ${name} 失败（${result.status ?? result.error?.code}）：${detail}`);
    }
    if (name === 'projection') assertApprovedProjection(result.stdout, approval);
    return { entry: { name, command, status: result.status, tool, environmentDigest }, stdout: result.stdout, stderr: result.stderr };
  });
  if (!nodeBytes.equals(readFileSync(executable))) throw new Error('历史 Source 检查期间 Node 原件变化');
  return captures;
}

// 归档读回只看原始命令和字节。历史 Windows 路径在 Linux 读回时仍按 Windows 路径解释。
export function validateInitialMechanicalEvidence({ record, units, approval, readStream }) {
  const { build, mechanicalEvidence } = record;
  const commands = initialCommands(build, units);
  if (!Array.isArray(mechanicalEvidence) || mechanicalEvidence.length !== commands.length) {
    throw new Error('initial reference 机械命令集合不一致');
  }
  const absolute = (value) => typeof value === 'string' && (posix.isAbsolute(value) || win32.isAbsolute(value));
  const first = mechanicalEvidence[0];
  for (const [index, [name, args]] of commands.entries()) {
    const item = mechanicalEvidence[index];
    if (item?.name !== name || item.status !== 0 || item.command?.cwd !== build.sourceRoot
        || !absolute(item.tool?.path) || !/^v[0-9]+\.[0-9]+\.[0-9]+/u.test(item.tool?.version ?? '')
        || !hexDigest.test(item.tool?.sha256 ?? '') || !Number.isSafeInteger(item.tool?.sizeBytes) || item.tool.sizeBytes < 1
        || !hexDigest.test(item.environmentDigest ?? '') || first.environmentDigest !== item.environmentDigest
        || sha256OfCanonicalJson(item.tool) !== sha256OfCanonicalJson(first.tool)
        || JSON.stringify(item.command?.argv) !== JSON.stringify([item.tool.path, ...args])) {
      throw new Error(`initial reference 机械命令身份不匹配：${name}`);
    }
    const stdout = readStream(name, 'stdout', item.stdout);
    readStream(name, 'stderr', item.stderr);
    if (name === 'projection') assertApprovedProjection(stdout, approval);
  }
}
