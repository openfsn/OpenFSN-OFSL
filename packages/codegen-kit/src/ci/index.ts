// CI Profile 执行器（保持 shell: false 安全边界与阶段复用回调）。

import { spawnSync, type StdioOptions } from 'node:child_process';
import { loadJsonFile } from '../json.js';

export interface CiStageDescriptor {
  name: string;
  command: string;
  args?: string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
}

export type CiStageInput = string | CiStageDescriptor;

export interface CiStageResult {
  name: string;
  status: number;
  elapsedMs: number;
  skipped?: boolean;
  executionKind?: string;
  stdout?: string;
  stderr?: string;
  error?: string;
  timeoutMs?: number;
  command: string;
  args: string[];
}

export interface RunCiProfileOptions {
  profile?: string;
  profilePath?: string;
  profiles?: Record<string, CiStageInput[]>;
  stages?: CiStageInput[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  stdio?: StdioOptions;
  maxBuffer?: number;
  timeoutMs?: number;
  stageTimeoutMs?: number | Record<string, number> | ((stage: CiStageDescriptor) => number | undefined);
  dryRun?: boolean;
  failFast?: boolean;
  defaultCommand?: string;
  defaultArgsPrefix?: string[];
  onProfileStart?: (info: { profile: string; stages: CiStageInput[] }) => void;
  onStageStart?: (stage: CiStageDescriptor) => void;
  onStageEnd?: (result: CiStageResult) => void;
  verifyStageReuse?: (stage: CiStageDescriptor) => CiStageResult | null | undefined;
}

export interface RunCiProfileResult {
  ok: boolean;
  profile: string;
  results: CiStageResult[];
  elapsedMs: number;
}

export function runCiProfile(options: RunCiProfileOptions): RunCiProfileResult {
  const profileName = options.profile ?? 'full';
  const profileMap = options.profilePath
    ? loadJsonFile<Record<string, CiStageInput[]>>(options.profilePath)
    : options.profiles;
  const stages = options.stages ?? profileMap?.[profileName];
  if (!Array.isArray(stages)) {
    throw new Error(`ci profile not found: ${profileName}`);
  }
  const results: CiStageResult[] = [];
  const started = Date.now();
  options.onProfileStart?.({ profile: profileName, stages });
  for (const stage of stages) {
    const normalizedStage = normalizeStage(stage, options);
    const reused = options.dryRun ? null : options.verifyStageReuse?.(normalizedStage);
    if (reused && (reused.status !== 0 || reused.executionKind !== 'verified-reused')) {
      throw new Error('CI 复用回调必须返回已核验的成功结果');
    }
    if (!reused) options.onStageStart?.(normalizedStage);
    const result: CiStageResult = reused
      ? {
          ...reused,
          name: normalizedStage.name,
          command: normalizedStage.command,
          args: normalizedStage.args ?? [],
          elapsedMs: 0,
        }
      : runStage(normalizedStage, options);
    results.push(result);
    options.onStageEnd?.(result);
    if (result.status !== 0 && options.failFast !== false) {
      return {
        ok: false,
        profile: profileName,
        results,
        elapsedMs: Date.now() - started,
      };
    }
  }
  return {
    ok: results.every((item) => item.status === 0),
    profile: profileName,
    results,
    elapsedMs: Date.now() - started,
  };
}

function runStage(stage: CiStageInput, options: RunCiProfileOptions): CiStageResult {
  const normalized = normalizeStage(stage, options);
  const started = Date.now();
  const timeoutMs = resolveStageTimeoutMs(normalized, options);
  if (options.dryRun) {
    return {
      name: normalized.name ?? normalized.command,
      status: 0,
      elapsedMs: 0,
      skipped: true,
      command: normalized.command,
      args: normalized.args ?? [],
    };
  }
  const stdio = options.stdio ?? 'pipe';
  const baseOptions = {
    cwd: normalized.cwd ?? options.cwd,
    stdio,
    shell: false as const,
    env: normalized.env ?? options.env,
    timeout: timeoutMs,
  };
  const result = stdio === 'pipe'
    ? spawnSync(String(normalized.command), (normalized.args ?? []).map(String), {
        ...baseOptions,
        encoding: 'utf8' as const,
        maxBuffer: options.maxBuffer ?? 16 * 1024 * 1024,
      })
    : spawnSync(String(normalized.command), (normalized.args ?? []).map(String), baseOptions);
  const errCode = (result.error as { code?: string } | undefined)?.code;
  return {
    name: normalized.name ?? normalized.command,
    status: errCode === 'ETIMEDOUT' ? 124 : (result.status ?? 1),
    elapsedMs: Date.now() - started,
    stdout: typeof result.stdout === 'string' ? result.stdout : undefined,
    stderr: typeof result.stderr === 'string' ? result.stderr : undefined,
    error: result.error?.message,
    timeoutMs,
    command: normalized.command,
    args: normalized.args ?? [],
  };
}

function resolveStageTimeoutMs(stage: CiStageDescriptor, options: RunCiProfileOptions): number | undefined {
  if (Number.isInteger(stage.timeoutMs)) {
    return stage.timeoutMs;
  }
  if (typeof options.stageTimeoutMs === 'function') {
    return options.stageTimeoutMs(stage);
  }
  if (options.stageTimeoutMs && typeof options.stageTimeoutMs === 'object') {
    return options.stageTimeoutMs[stage.name ?? stage.command];
  }
  return options.timeoutMs;
}

export function normalizeCiStage(
  stage: CiStageInput,
  options: { defaultCommand?: string; defaultArgsPrefix?: string[] } = {},
): CiStageDescriptor {
  if (typeof stage !== 'string') {
    return stage;
  }
  if (options.defaultCommand) {
    return {
      name: stage,
      command: options.defaultCommand,
      args: [...(options.defaultArgsPrefix ?? []), 'run', stage],
    };
  }
  return {
    name: stage,
    ...defaultNpmRunCommand(stage),
  };
}

const normalizeStage = normalizeCiStage;

function defaultNpmRunCommand(stage: string): { command: string; args: string[] } {
  if (process.env.npm_execpath) {
    return {
      command: process.execPath,
      args: [process.env.npm_execpath, 'run', stage],
    };
  }
  if (process.platform === 'win32') {
    return {
      command: process.env.ComSpec ?? 'cmd.exe',
      args: ['/d', '/s', '/c', 'npm.cmd', 'run', stage],
    };
  }
  return {
    command: 'npm',
    args: ['run', stage],
  };
}
