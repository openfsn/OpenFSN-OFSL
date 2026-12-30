import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  createOfslOutputLayoutEnvironment,
  resolveOfslOutputLayoutBinding,
} from '../../scripts/lib/ofsl-output-layout.mjs';
import { parseArguments } from '../../scripts/examples/run-source-free-ts-wasm-module.mjs';

const root = resolve(import.meta.dirname, '../..');

function sourceFreeArguments(extra = []) {
  return [
    '--module', 'crypto',
    '--package', '@openfsn/ofsl-crypto',
    '--release-version', '1.7.4',
    '--example-dir', 'examples/crypto-v2/typescript',
    ...extra,
  ];
}

test('source-free TS/WASM 默认从 OFSL 布局包目录读取制品', () => {
  const layout = resolveOfslOutputLayoutBinding({ sourceRoot: root, environment: {} });
  const parsed = parseArguments(sourceFreeArguments(), {});

  assert.equal(parsed.artifactDir, layout.paths.packages);
  assert.equal(parsed.releaseVersion, '1.7.4');
});

test('source-free TS/WASM 自定义输出根和候选参数使用统一布局绑定', () => {
  const layoutArgs = [
    '--output-root', 'temp/examples/source-free-layout/custom-output',
    '--mode', 'release',
    '--candidate-id', 'source-free-layout-candidate',
  ];
  const layout = resolveOfslOutputLayoutBinding({ sourceRoot: root, args: layoutArgs, environment: {} });
  const parsed = parseArguments(sourceFreeArguments(layoutArgs), {});

  assert.equal(parsed.artifactDir, layout.paths.packages);
  assert.equal(parsed.releaseVersion, '1.7.4');
});

test('source-free TS/WASM 显式制品目录仍可读取历史版本 tgz', () => {
  const historicalArtifacts = 'temp/examples/source-free-layout/historical-artifacts';
  const parsed = parseArguments(sourceFreeArguments([
    '--output-root', 'temp/examples/source-free-layout/custom-output',
    '--artifact-dir', historicalArtifacts,
  ]), {});

  assert.equal(parsed.artifactDir, resolve(root, historicalArtifacts));
  assert.equal(parsed.releaseVersion, '1.7.4');
});

test('source-free TS/WASM 拒绝与父进程布局绑定冲突的 CLI 参数', () => {
  const boundLayout = resolveOfslOutputLayoutBinding({
    sourceRoot: root,
    args: ['--output-root', 'temp/examples/source-free-layout/parent-output'],
    environment: {},
  });
  const environment = createOfslOutputLayoutEnvironment(boundLayout, {});

  assert.throws(
    () => parseArguments(sourceFreeArguments([
      '--output-root', 'temp/examples/source-free-layout/other-output',
    ]), environment),
    /CLI.*布局绑定不一致/u,
  );
});
