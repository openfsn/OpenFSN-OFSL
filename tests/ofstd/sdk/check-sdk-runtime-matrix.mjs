import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

import {
  findTargetById,
  loadModulesRegistry,
  loadSdkTargetsRegistry,
} from '../../../scripts/generator/load-sdk-targets.mjs';

const repoRoot = new URL('../../../', import.meta.url);

test('OFSTD SDK runtime matrix 从 registry 驱动 active target 并默认排除 frozen target', () => {
  const modules = loadModulesRegistry();
  const sdkTargets = loadSdkTargetsRegistry();
  const ofstd = modules.sdkCompositions?.ofstd;
  assert.ok(ofstd, 'modules.json 必须登记 sdkCompositions.ofstd');

  const activeTargets = ofstd.sdkTargets
    .map((targetId) => findTargetById(sdkTargets, targetId))
    .filter((target) => target?.supportStatus === 'active');
  const frozenTargets = (sdkTargets.targets ?? []).filter((target) => target.supportStatus === 'frozen');
  assert.ok(activeTargets.length > 0, 'OFSTD 必须至少有一个 active target');
  assert.ok(frozenTargets.length > 0, 'SDK registry 必须保留 frozen target 负例面');
  const activeTargetIds = activeTargets.map((target) => target.id);
  const activeAdapters = activeTargets.map((target) => target.matrixAdapter);
  const frozenAdapters = frozenTargets.map((target) => target.matrixAdapter).filter(Boolean);

  const result = spawnSync(process.execPath, [
    'tests/modules/ofstd/check-matrix.mjs',
    '--suite=foundation',
  ], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
  });
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;

  assert.equal(result.status, 0, output);
  assert.match(
    output,
    new RegExp(`\\[OFSTD SDK runtime matrix\\] activeTargets=${activeTargetIds.join(',')} adapters=${activeAdapters.join(',')}`),
  );
  assert.match(output, new RegExp(`foundation\\/abi-version\\/(${activeAdapters.join('|')})`));
  for (const adapter of frozenAdapters) {
    assert.doesNotMatch(output, new RegExp(`\\[OFSTD SDK runtime\\].*\\/${adapter} `));
  }
});
