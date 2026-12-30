#!/usr/bin/env node
// 在 clean pre-S HEAD 创建一次性 source declaration anchor；不 add、commit 或触发任何外向动作。
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  REQUIRED_OFSTD_RELEASE_GATE_NAMES,
  releaseBindingAtRoot,
  sourceDeclarationAnchorPath,
  sourceTreeDigestAtCommit,
  resolveVerificationRoot,
} from './lib/release-binding.mjs';
import { assertReleaseVersion, repoRoot, sha256OfCanonicalJson, sortKeysDeep } from './lib/release-utils.mjs';
import { releaseGitEnvironment } from './lib/release-git-environment.mjs';

function parseArgs(argv = []) {
  let version = null;
  let sessionId = null;
  let refreezeFrom = null;
  let expectedAnchorSha256 = null;
  let rootDir = repoRoot;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') return { help: true };
    if (arg === '--version') version = argv[++index] ?? null;
    else if (arg.startsWith('--version=')) version = arg.slice('--version='.length);
    else if (arg === '--session-id') sessionId = argv[++index] ?? null;
    else if (arg.startsWith('--session-id=')) sessionId = arg.slice('--session-id='.length);
    else if (arg === '--refreeze-from') {
      const next = argv[index + 1];
      refreezeFrom = next === undefined || next.startsWith('--') ? '' : argv[++index];
    }
    else if (arg.startsWith('--refreeze-from=')) refreezeFrom = arg.slice('--refreeze-from='.length);
    else if (arg === '--expected-anchor-sha256') {
      const next = argv[index + 1];
      expectedAnchorSha256 = next === undefined || next.startsWith('--') ? '' : argv[++index];
    }
    else if (arg.startsWith('--expected-anchor-sha256=')) expectedAnchorSha256 = arg.slice('--expected-anchor-sha256='.length);
    else if (arg === '--root') rootDir = argv[++index] ?? null;
    else if (arg.startsWith('--root=')) rootDir = arg.slice('--root='.length);
    else if (!arg.startsWith('-') && version === null) version = arg;
    else throw new Error(`未知参数：${arg}`);
  }
  if (version === null) throw new Error('必须提供 --version <semver>');
  assertReleaseVersion(version);
  if (typeof sessionId === 'string' && sessionId.length === 0) throw new Error('显式 sessionId 不能为空');
  return { help: false, version, sessionId, refreezeFrom, expectedAnchorSha256, rootDir };
}

function safeRoot(rootDir) {
  const root = resolve(rootDir ?? repoRoot);
  const repository = resolve(repoRoot);
  const tempPrefix = `${repository}${sep}temp${sep}`;
  if (root !== repository && !root.startsWith(tempPrefix)) {
    throw new Error('root 只能是 repoRoot 或其 temp 子目录');
  }
  return resolveVerificationRoot(root);
}

function git(rootDir, args) {
  const result = spawnSync('git', args, { cwd: rootDir, env: releaseGitEnvironment(), encoding: 'utf8', shell: false, stdio: 'pipe' });
  return {
    code: result.status,
    stdout: String(result.stdout ?? '').trim(),
    stderr: String(result.stderr ?? '').trim(),
    error: result.error?.message ?? null,
  };
}

function readGitBlobRaw(rootDir, commit, anchorPath) {
  return spawnSync('git', ['cat-file', 'blob', `${commit}:${anchorPath}`], {
    cwd: rootDir,
    env: releaseGitEnvironment(),
    encoding: 'buffer',
    shell: false,
    stdio: 'pipe',
    maxBuffer: 1024 * 1024,
  });
}

function sha256Raw(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function canonicalJson(value) {
  return `${JSON.stringify(sortKeysDeep(value), null, 2)}\n`;
}

export function createSourceDeclaration({
  version,
  rootDir = repoRoot,
  sessionId = null,
  refreezeFrom = null,
  expectedAnchorSha256 = null,
  gitRunner = git,
  write = true,
} = {}) {
  assertReleaseVersion(version);
  const root = safeRoot(rootDir);
  const anchorPath = sourceDeclarationAnchorPath(version);
  const absoluteAnchorPath = resolve(root, anchorPath);
  const reasons = [];
  const hasRefreezeFrom = refreezeFrom !== null && refreezeFrom !== undefined;
  const hasExpectedAnchorSha256 = expectedAnchorSha256 !== null && expectedAnchorSha256 !== undefined;
  const refreezeRequested = hasRefreezeFrom || hasExpectedAnchorSha256;
  const normalizedExpectedAnchorSha256 = typeof expectedAnchorSha256 === 'string'
    ? expectedAnchorSha256.toLowerCase()
    : '';
  if (hasRefreezeFrom !== hasExpectedAnchorSha256) {
    reasons.push('--refreeze-from 与 --expected-anchor-sha256 必须成对提供');
  }
  if (refreezeRequested && (!/^[0-9a-f]{40}$/.test(refreezeFrom ?? '') || /^0{40}$/.test(refreezeFrom ?? ''))) {
    reasons.push('--refreeze-from 必须是完整、非零的小写 40 位 commit SHA');
  }
  if (refreezeRequested && !/^[0-9a-f]{64}$/i.test(expectedAnchorSha256 ?? '')) {
    reasons.push('--expected-anchor-sha256 必须是完整 64 位十六进制 SHA-256');
  }
  if (reasons.length > 0) return { status: 'NO-GO', reasons, anchorPath };

  const status = gitRunner(root, ['status', '--porcelain=v1', '--untracked-files=all']);
  if (status.code !== 0) reasons.push(`无法读取 pre-S checkout 状态：${status.stderr || 'git status failed'}`);
  else if (status.stdout !== '') reasons.push(`pre-S checkout 必须 clean：${status.stdout}`);
  const head = gitRunner(root, ['rev-parse', '--verify', 'HEAD']);
  const preSourceCommit = head.code === 0 ? head.stdout : '';
  if (!/^[0-9a-f]{40}$/.test(preSourceCommit) || /^0{40}$/.test(preSourceCommit)) reasons.push('无法读取真实 pre-S HEAD');
  const anchorProbe = gitRunner(root, ['cat-file', '-e', `${preSourceCommit}:${anchorPath}`]);
  const diskAnchorExists = existsSync(absoluteAnchorPath);
  let oldBinding = null;
  if (!refreezeRequested) {
    if (diskAnchorExists) reasons.push(`拒绝覆盖已存在 source declaration anchor：${anchorPath}`);
    if (anchorProbe.code === 0) reasons.push(`source declaration anchor 已存在于 pre-S HEAD：${anchorPath}`);
  } else {
    if (!diskAnchorExists) reasons.push(`重新冻结要求磁盘存在旧 source declaration anchor：${anchorPath}`);
    if (anchorProbe.code !== 0) reasons.push(`重新冻结要求 anchor 已存在于 clean pre-S HEAD：${anchorPath}`);

    const oldCommit = gitRunner(root, ['rev-parse', '--verify', `${refreezeFrom}^{commit}`]);
    if (oldCommit.code !== 0 || oldCommit.stdout !== refreezeFrom) {
      reasons.push(`旧 Source 必须是可读取的真实完整 commit：${refreezeFrom}：${oldCommit.stderr || oldCommit.error || 'git rev-parse failed'}`);
    } else {
      const ancestor = gitRunner(root, ['merge-base', '--is-ancestor', refreezeFrom, preSourceCommit]);
      if (ancestor.code !== 0) reasons.push(`旧 Source commit 必须是 pre-S HEAD 的祖先：${refreezeFrom}`);
      try {
        oldBinding = releaseBindingAtRoot(version, { rootDir: root, commit: refreezeFrom });
      } catch (error) {
        reasons.push(`旧 Source anchor strict binding 校验失败：${error.message}`);
      }
      if (!oldBinding) reasons.push('旧 Source anchor strict binding 缺失或无效');
    }

    if (diskAnchorExists && oldBinding && oldBinding.sessionId === sessionId) {
      reasons.push('新 sessionId 必须与旧 Source sessionId 不同');
    }
    if (diskAnchorExists && anchorProbe.code === 0 && oldBinding) {
      let diskBytes;
      try {
        diskBytes = readFileSync(absoluteAnchorPath);
      } catch (error) {
        reasons.push(`无法读取磁盘 source declaration anchor 原始字节：${error.message}`);
      }
      const headBlob = readGitBlobRaw(root, preSourceCommit, anchorPath);
      const oldBlob = readGitBlobRaw(root, refreezeFrom, anchorPath);
      if (headBlob.error || headBlob.status !== 0 || !Buffer.isBuffer(headBlob.stdout)) {
        reasons.push(`无法读取 pre-S HEAD anchor Git blob 原始字节：${String(headBlob.stderr ?? '').trim() || headBlob.error?.message || 'git cat-file failed'}`);
      }
      if (oldBlob.error || oldBlob.status !== 0 || !Buffer.isBuffer(oldBlob.stdout)) {
        reasons.push(`无法读取旧 Source anchor Git blob 原始字节：${String(oldBlob.stderr ?? '').trim() || oldBlob.error?.message || 'git cat-file failed'}`);
      }
      if (Buffer.isBuffer(diskBytes) && Buffer.isBuffer(headBlob.stdout) && Buffer.isBuffer(oldBlob.stdout)) {
        const actualSha256 = sha256Raw(diskBytes);
        if (actualSha256 !== normalizedExpectedAnchorSha256) reasons.push('磁盘 source declaration anchor 原始 SHA-256 与 expected-anchor-sha256 不一致');
        if (!diskBytes.equals(headBlob.stdout)) reasons.push('磁盘 source declaration anchor 原始字节与 pre-S HEAD Git blob 不一致');
        if (!diskBytes.equals(oldBlob.stdout)) reasons.push('磁盘 source declaration anchor 原始字节与旧 Source Git blob 不一致');
      }
    }
  }
  const gates = [...REQUIRED_OFSTD_RELEASE_GATE_NAMES];
  if (new Set(gates).size !== gates.length) reasons.push('canonical required gate 集合存在重复项');
  if (reasons.length > 0) return { status: 'NO-GO', reasons, anchorPath, preSourceCommit };

  const sourceTree = sourceTreeDigestAtCommit(root, preSourceCommit, anchorPath);
  if (!sourceTree) return { status: 'NO-GO', reasons: ['无法计算排除 anchor 自身后的 sourceTree digest'], anchorPath, preSourceCommit };
  const resolvedSessionId = sessionId ?? randomUUID();
  if (typeof resolvedSessionId !== 'string' || resolvedSessionId.length === 0) {
    return { status: 'NO-GO', reasons: ['sessionId 缺失'], anchorPath, preSourceCommit };
  }
  if (oldBinding && resolvedSessionId === oldBinding.sessionId) {
    return { status: 'NO-GO', reasons: ['新 sessionId 必须与旧 Source sessionId 不同'], anchorPath, preSourceCommit };
  }
  const anchor = {
    version,
    sourceTree,
    sessionId: resolvedSessionId,
    requiredGates: gates,
  };
  const text = canonicalJson(anchor);
  if (!write) {
    return {
      status: 'PREPARED',
      version,
      anchorPath,
      preSourceCommit,
      sourceTree,
      sessionId: resolvedSessionId,
      requiredGates: gates,
      readback: 'SKIPPED_WRITE_FALSE',
      mode: refreezeRequested ? 'REFREEZE' : 'CREATE',
    };
  }
  if (refreezeRequested) {
    const temporaryAnchorPath = resolve(root, 'temp', `.source-declaration-${process.pid}-${randomUUID()}.tmp`);
    const temporaryAnchorRelativePath = relative(root, temporaryAnchorPath).replaceAll('\\', '/');
    let descriptor = null;
    let temporaryCreated = false;
    try {
      mkdirSync(dirname(temporaryAnchorPath), { recursive: true });
      descriptor = openSync(temporaryAnchorPath, 'wx');
      temporaryCreated = true;
      writeFileSync(descriptor, Buffer.from(text, 'utf8'));
      fsyncSync(descriptor);
      closeSync(descriptor);
      descriptor = null;

      const finalStatus = gitRunner(root, ['status', '--porcelain=v1', '--untracked-files=all']);
      if (finalStatus.code !== 0) throw new Error(`替换前无法读取 worktree 状态：${finalStatus.stderr || 'git status failed'}`);
      const unexpectedStatus = finalStatus.stdout.split(/\r?\n/).filter(Boolean)
        .filter((line) => line !== `?? ${temporaryAnchorRelativePath}`);
      if (unexpectedStatus.length > 0) throw new Error(`替换前 pre-S worktree 出现并发改动：${unexpectedStatus.join('\n')}`);

      const finalOldBinding = releaseBindingAtRoot(version, { rootDir: root, commit: refreezeFrom });
      if (sha256OfCanonicalJson(finalOldBinding) !== sha256OfCanonicalJson(oldBinding)) {
        throw new Error('替换前旧 Source strict binding 已变化');
      }
      const finalHead = gitRunner(root, ['rev-parse', '--verify', 'HEAD']);
      if (finalHead.code !== 0 || finalHead.stdout !== preSourceCommit) {
        throw new Error('替换前 HEAD 已变化，拒绝覆盖 anchor');
      }
      const finalHeadBlob = readGitBlobRaw(root, preSourceCommit, anchorPath);
      const finalOldBlob = readGitBlobRaw(root, refreezeFrom, anchorPath);
      const finalDiskBytes = readFileSync(absoluteAnchorPath);
      if (sha256Raw(finalDiskBytes) !== normalizedExpectedAnchorSha256
        || !Buffer.isBuffer(finalHeadBlob.stdout)
        || finalHeadBlob.status !== 0
        || !finalDiskBytes.equals(finalHeadBlob.stdout)
        || !Buffer.isBuffer(finalOldBlob.stdout)
        || finalOldBlob.status !== 0
        || !finalDiskBytes.equals(finalOldBlob.stdout)) {
        throw new Error('替换前磁盘、pre-S HEAD 与旧 Source anchor 原始身份已变化');
      }
      renameSync(temporaryAnchorPath, absoluteAnchorPath);
      temporaryCreated = false;
    } catch (error) {
      reasons.push(`source declaration anchor 原子替换失败：${error.message}`);
    } finally {
      if (descriptor !== null) {
        try {
          closeSync(descriptor);
        } catch (error) {
          reasons.push(`关闭 source declaration anchor 临时文件失败：${error.message}`);
        }
      }
      if (temporaryCreated) {
        try {
          unlinkSync(temporaryAnchorPath);
        } catch (error) {
          reasons.push(`清理本次创建的 source declaration 临时文件失败：${error.message}`);
        }
      }
    }
    if (reasons.length > 0) return { status: 'NO-GO', reasons, anchorPath, preSourceCommit };
  } else if (write) {
    try {
      mkdirSync(dirname(absoluteAnchorPath), { recursive: true });
      writeFileSync(absoluteAnchorPath, text, { encoding: 'utf8', flag: 'wx' });
    } catch (error) {
      return { status: 'NO-GO', reasons: [`source declaration anchor 写入失败：${error.message}`], anchorPath, preSourceCommit };
    }
  }
  let readback;
  try {
    const raw = readFileSync(absoluteAnchorPath, 'utf8');
    readback = JSON.parse(raw);
    if (raw !== text || sha256OfCanonicalJson(readback) !== sha256OfCanonicalJson(anchor)) {
      return { status: 'NO-GO', reasons: ['source declaration anchor readback 非 canonical 或摘要不一致'], anchorPath, preSourceCommit };
    }
  } catch (error) {
    return { status: 'NO-GO', reasons: [`source declaration anchor readback 失败：${error.message}`], anchorPath, preSourceCommit };
  }
  return {
    status: refreezeRequested ? 'REFROZEN' : 'CREATED',
    version,
    anchorPath,
    preSourceCommit,
    sourceTree,
    sessionId: resolvedSessionId,
    requiredGates: gates,
    anchorDigest: sha256OfCanonicalJson(readback),
    readback: 'GO',
    mode: refreezeRequested ? 'REFREEZE' : 'CREATE',
    nextStep: '提交该 anchor 后，提交后的新 HEAD 才是 source S；必须在新 S 上重跑 formal gates、manifest 与 receipts。sourceTree 算法排除 anchor 自身以避免自引用。',
  };
}

export function main(argv = process.argv.slice(2)) {
  try {
    const args = parseArgs(argv);
    if (args.help) {
      console.log('用法：node scripts/release/create-source-declaration.mjs --version <semver> [--session-id <id>] [--refreeze-from <full40SHA> --expected-anchor-sha256 <raw64SHA>] [--root <repoRoot|temp>].');
      return 0;
    }
    const result = createSourceDeclaration(args);
    const output = canonicalJson(result);
    if (!['CREATED', 'REFROZEN'].includes(result.status)) {
      console.error(output);
      return 1;
    }
    console.log(output);
    return 0;
  } catch (error) {
    console.error(canonicalJson({ status: 'NO-GO', reasons: [error.message] }));
    return 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main();
