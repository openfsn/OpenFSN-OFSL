// 受控生成物计划、原子写盘与幂等校验工具。

import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadJsonFile } from '../json.js';
import { ensureParentDir, ensurePathInsideRoot, toPosixPath } from '../path.js';

export interface ArtifactInputItem {
  relativeOutputPath?: string;
  path?: string;
  output?: string;
  text?: string;
  [key: string]: unknown;
}

export interface CreateArtifactPlanOptions {
  outDir: string;
  artifacts?: ArtifactInputItem[];
}

export interface ArtifactPlanItem {
  outputPath: string;
  relativeOutputPath: string;
  text: string;
  [key: string]: unknown;
}

export interface GeneratedWriteOperationsInput {
  writeFile?: (filePath: string, data: string, encoding: BufferEncoding) => void;
  rename?: (oldPath: string, newPath: string) => void;
  unlink?: (filePath: string) => void;
  sleep?: (milliseconds: number) => void;
}

interface NormalizedWriteOperations {
  writeFile: (filePath: string, data: string, encoding: BufferEncoding) => void;
  rename: (oldPath: string, newPath: string) => void;
  unlink: (filePath: string) => void;
  sleep: (milliseconds: number) => void;
}

export interface CheckGeneratedArtifactsOptions {
  planPath?: string;
  plan?: ArtifactPlanItem[];
  mode?: 'check' | 'write';
  fileOperations?: GeneratedWriteOperationsInput;
}

export interface CheckGeneratedArtifactsResult {
  ok: boolean;
  failures: string[];
  verified: number;
}

const generatedWriteRetryDelaysMs = [20, 50, 100];
const generatedWriteWaitSignal = new Int32Array(new SharedArrayBuffer(4));
let generatedWriteSequence = 0;

export function createArtifactPlan(options: CreateArtifactPlanOptions): ArtifactPlanItem[] {
  const outDir = resolve(String(options.outDir));
  return (options.artifacts ?? []).map((artifact) => {
    const relativeOutputPath = artifact.relativeOutputPath ?? artifact.path ?? artifact.output ?? '';
    const outputPath = ensurePathInsideRoot(outDir, relativeOutputPath, 'artifact output');
    return {
      ...artifact,
      outputPath,
      relativeOutputPath: toPosixPath(relativeOutputPath),
      text: artifact.text ?? '',
    };
  });
}

export function checkGeneratedArtifacts(options: CheckGeneratedArtifactsOptions): CheckGeneratedArtifactsResult {
  const plan = options.planPath ? loadJsonFile<ArtifactPlanItem[]>(options.planPath) : (options.plan ?? []);
  const mode = options.mode ?? 'check';
  const failures: string[] = [];
  let verified = 0;
  const fileOperations = mode === 'write' ? normalizeGeneratedWriteOperations(options.fileOperations) : null;
  for (const item of plan) {
    if (!item.outputPath) {
      failures.push(`${item.relativeOutputPath ?? '<unknown>'}: missing outputPath`);
      continue;
    }
    if (mode === 'write') {
      ensureParentDir(item.outputPath);
      const failure = writeGeneratedArtifactAtomically(item, fileOperations!);
      if (!failure) {
        verified += 1;
      } else {
        failures.push(formatWriteFailure(item, failure));
      }
      continue;
    }
    if (!existsSync(item.outputPath)) {
      failures.push(`${item.relativeOutputPath ?? item.outputPath}: missing generated artifact`);
      continue;
    }
    const actual = readFileSync(item.outputPath, 'utf8');
    if (actual !== (item.text ?? '')) {
      failures.push(`${item.relativeOutputPath ?? item.outputPath}: generated artifact is stale`);
      continue;
    }
    verified += 1;
  }
  return {
    ok: failures.length === 0,
    failures,
    verified,
  };
}

function normalizeGeneratedWriteOperations(options: GeneratedWriteOperationsInput = {}): NormalizedWriteOperations {
  if (options === null || typeof options !== 'object') {
    throw new TypeError('生成产物写入选项必须是对象');
  }
  const writeFile = options.writeFile ?? ((filePath: string, data: string, encoding: BufferEncoding) => writeFileSync(filePath, data, encoding));
  const rename = options.rename ?? renameSync;
  const unlink = options.unlink ?? unlinkSync;
  const sleep = options.sleep ?? waitForGeneratedWriteRetry;
  if ([writeFile, rename, unlink, sleep].some((value) => typeof value !== 'function')) {
    throw new TypeError('生成产物写入需要 writeFile、rename、unlink 与 sleep 函数');
  }
  return { writeFile, rename, unlink, sleep };
}

function waitForGeneratedWriteRetry(milliseconds: number): void {
  // WHY：保持 Generator 写入 API 同步，避免调用方在 materialize 中观察到中间状态。
  Atomics.wait(generatedWriteWaitSignal, 0, 0, milliseconds);
}

function writeGeneratedArtifactAtomically(
  item: ArtifactPlanItem,
  fileOperations: NormalizedWriteOperations,
): (Error & { code?: string; syscall?: string }) | null {
  const attempts: unknown[] = [];
  for (let attempt = 0; attempt <= generatedWriteRetryDelaysMs.length; attempt += 1) {
    const temporaryPath = `${item.outputPath}.ofsl-write-${process.pid}-${generatedWriteSequence += 1}`;
    let writeFailure: unknown = null;
    try {
      if (existsSync(item.outputPath)
        && readFileSync(item.outputPath).equals(Buffer.from(item.text ?? '', 'utf8'))) return null;
      fileOperations.writeFile(temporaryPath, item.text ?? '', 'utf8');
      fileOperations.rename(temporaryPath, item.outputPath);
    } catch (error) {
      attempts.push(error);
      writeFailure = error;
    }
    const cleanupFailure = removeTemporaryGeneratedArtifact(temporaryPath, fileOperations);
    if (cleanupFailure) {
      attempts.push(cleanupFailure);
      return createGeneratedWriteFailure(attempts);
    }
    if (writeFailure === null) return null;
    if (!isTransientGeneratedWriteError(writeFailure) || attempt === generatedWriteRetryDelaysMs.length) {
      return createGeneratedWriteFailure(attempts);
    }
    fileOperations.sleep(generatedWriteRetryDelaysMs[attempt]);
  }
  return createGeneratedWriteFailure(attempts);
}

function removeTemporaryGeneratedArtifact(temporaryPath: string, fileOperations: NormalizedWriteOperations): unknown {
  for (let attempt = 0; attempt <= generatedWriteRetryDelaysMs.length; attempt += 1) {
    try {
      fileOperations.unlink(temporaryPath);
      return null;
    } catch (error) {
      const code = (error as { code?: string } | null)?.code;
      if (code === 'ENOENT') return null;
      if (!isTransientGeneratedWriteError(error) || attempt === generatedWriteRetryDelaysMs.length) {
        return error;
      }
      // WHY：Windows 临时锁释放晚于 rename 失败；成功前不得留下生成器暂存文件。
      fileOperations.sleep(generatedWriteRetryDelaysMs[attempt]);
    }
  }
  return null;
}

function isTransientGeneratedWriteError(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  return typeof code === 'string' && ['EBUSY', 'EPERM', 'UNKNOWN'].includes(code);
}

function createGeneratedWriteFailure(attempts: unknown[]): Error & { code: string; syscall: string } {
  const last = attempts.at(-1) as { code?: string; syscall?: string } | undefined;
  const error = new Error(
    `atomic generated artifact write failed after ${attempts.length} attempt(s): ${attempts.map(formatGeneratedWriteAttempt).join(' | ')}`,
  );
  return Object.assign(error, {
    code: last?.code ?? 'UNKNOWN',
    syscall: last?.syscall ?? 'write',
  });
}

function formatGeneratedWriteAttempt(error: unknown): string {
  const err = error as { code?: unknown; message?: unknown } | null;
  const code = typeof err?.code === 'string' ? `${err.code}: ` : '';
  return `${code}${typeof err?.message === 'string' ? err.message : String(error)}`;
}

function formatWriteFailure(item: ArtifactPlanItem, error: { code?: string; syscall?: string; message?: string }): string {
  const path = item.outputPath ?? item.relativeOutputPath ?? '<unknown>';
  const code = error?.code ?? 'UNKNOWN';
  const syscall = error?.syscall ?? 'write';
  const message = error?.message ?? 'unknown error';
  return `${item.relativeOutputPath ?? path}: generated artifact write failed path=${path} code=${code} syscall=${syscall} message=${message}`;
}
