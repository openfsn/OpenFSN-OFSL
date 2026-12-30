// 通用离线 smoke 夹具构建与编排工具。

import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { checkGeneratedArtifacts } from '../artifact/index.js';
import { runCiProfile, type CiStageDescriptor, type RunCiProfileResult } from '../ci/index.js';
import { ensurePathInsideRoot } from '../path.js';

export interface SmokePackageSpec {
  name: string;
  spec: string;
}

export type SmokeCommandInput = string | { name?: string; command: string; args?: string[] };

export interface CreateOfflineSmokeFixtureOptions {
  fixtureDir?: string;
  fixture?: string;
  name?: string;
  packages?: SmokePackageSpec[];
  commands?: SmokeCommandInput[];
  dryRun?: boolean;
  failFast?: boolean;
  descriptorPath?: string;
}

export interface OfflineSmokeFixtureDescriptor {
  fixtureDir: string;
  packageJsonPath: string;
  commands: CiStageDescriptor[];
  result: RunCiProfileResult;
}

export function createOfflineSmokeFixture(
  options: CreateOfflineSmokeFixtureOptions,
): OfflineSmokeFixtureDescriptor {
  const fixtureDir = resolve(String(options.fixtureDir ?? options.fixture));
  mkdirSync(fixtureDir, { recursive: true });
  const packageJsonPath = ensurePathInsideRoot(fixtureDir, 'package.json', 'fixture package');
  const packageJson = {
    name: options.name ?? 'openfsn-codegen-smoke-fixture',
    private: true,
    type: 'module',
    dependencies: Object.fromEntries((options.packages ?? []).map((item) => [item.name, item.spec])),
  };
  writeFileSync(packageJsonPath, `${JSON.stringify(packageJson, null, 2)}\n`, 'utf8');
  const commands = (options.commands ?? []).map((command, index) => normalizeCommand(command, index));
  const result = runCiProfile({
    profile: 'smoke',
    stages: commands,
    cwd: fixtureDir,
    dryRun: options.dryRun ?? false,
    failFast: options.failFast,
  });
  const descriptor: OfflineSmokeFixtureDescriptor = {
    fixtureDir,
    packageJsonPath,
    commands,
    result,
  };
  if (options.descriptorPath) {
    const outputPath = ensurePathInsideRoot(fixtureDir, options.descriptorPath, 'fixture descriptor');
    checkGeneratedArtifacts({
      mode: 'write',
      plan: [{ outputPath, relativeOutputPath: options.descriptorPath, text: `${JSON.stringify(descriptor, null, 2)}\n` }],
    });
  }
  return descriptor;
}

function normalizeCommand(command: SmokeCommandInput, index: number): CiStageDescriptor {
  if (typeof command === 'string') {
    const [name, ...args] = command.split(',').map((item) => item.trim()).filter(Boolean);
    return { name: `smoke-${index + 1}`, command: name, args };
  }
  return {
    name: command.name ?? `smoke-${index + 1}`,
    command: command.command,
    args: command.args ?? [],
  };
}
