// @aiep ofsl-plan-0005-filesystem-original-chain-cross-platform#feature/filesystem-core
import assert from 'node:assert/strict';
import test from 'node:test';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runCommandResult } from '../framework/run-command.mjs';
import { runSyncFilesystem } from './native/syncFilesystemRunner.mjs';
import { filesystemTestRoot } from './native/trustedProviderRunner.mjs';
import { mkRepoTempDirIn } from '../framework/temp-root.mjs';

import { resolveNativeArtifactTarget } from '../../scripts/native/native-artifact-specs.mjs';

const root = resolve(import.meta.dirname, '../..');
test('七同步API经正式生成C ABI、受管policy与Native真实Provider执行', {
  timeout: 240000,
  skip: !['win32', 'linux'].includes(process.platform) ? '本定向向量尚未准入当前 Native 宿主' : false,
}, () => {
  const parent = filesystemTestRoot();
  const generated = mkRepoTempDirIn(root, parent, 'formal-generated');
  writeFileSync(resolve(generated, 'README.md'), '本轮七API focused使用的正式Generator输出；绑定本次Native编译，不是发布候选。\n');
  const generation = runCommandResult(
    process.execPath,
    [
      'scripts/generator/generate-from-idl.mjs',
      '--modules',
      'filesystem_io,filesystem_meta,filesystem_watch,filesystem_lock',
      '--output-target',
      resolveNativeArtifactTarget().outputTarget,
      '--out-dir',
      generated,
    ],
    { cwd: root, timeout: 60000, windowsHide: true },
  );
  writeFileSync(resolve(generated, 'generation-filesystem-result.json'), `${JSON.stringify(generation, null, 2)}\n`);
  assert.equal(generation.status, 0, `${generation.stdout}\n${generation.stderr}`);
  const result = runSyncFilesystem(generated, 'sync-formal');
  assert.equal(result.compile.status, 0, `${result.compile.stdout}\n${result.compile.stderr}`);
  assert.equal(result.run?.status, 0, result.run?.stderr);
  assert.match(result.run.stdout, /七同步API正式生成C ABI与真实Provider向量通过/u);
  assert.equal(result.remainingCheckStatus, 0);
  assert.deepEqual(result.remaining, []);
});
