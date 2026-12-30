import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  expandTemplatesForModule,
  resolveOutputPath,
  resolveTsSdkDisposeKind,
  validateTemplateContracts,
  validateV2TsSdkRuntimeArtifacts,
} from '../dist/index.js';

test('resolveOutputPath 与 expandTemplatesForModule 正确展开模块模板', () => {
  assert.equal(
    resolveOutputPath('ts/<SdkSurface>.ts', 'deterministic_random', 'DeterministicRandom'),
    'ts/DeterministicRandom.ts',
  );

  const sdkTargets = {
    alwaysEmitTemplateGroups: ['core_c_api'],
    templateGroups: {
      core_c_api: ['generator/templates/c_api/header.ejs'],
      ts: ['generator/templates/ts_sdk/sdk.ejs'],
    },
    targets: [
      { id: 'ts', supportStatus: 'active', templateGroup: 'ts' },
    ],
  };
  const modulesRegistry = {
    activeProfiles: ['crypto'],
    modules: {
      crypto: { sdkSurface: 'Crypto', sdkTargets: ['ts'] },
    },
    sdkCompositions: {},
  };
  const schemaMap = {
    templates: [
      { path: 'generator/templates/c_api/header.ejs', output: 'c_api/ofsn_<module>.h' },
      { path: 'generator/templates/ts_sdk/sdk.ejs', output: 'ts/<SdkSurface>.ts' },
    ],
  };

  const failures = [];
  const expanded = expandTemplatesForModule({
    moduleName: 'crypto',
    sdkTargets,
    modulesRegistry,
    schemaMap,
    failures,
  });
  assert.deepEqual(failures, []);
  assert.deepEqual(expanded, [
    ['generator/templates/c_api/header.ejs', 'c_api/ofsn_crypto.h'],
    ['generator/templates/ts_sdk/sdk.ejs', 'ts/Crypto.ts'],
  ]);

  const check = validateTemplateContracts({ schemaMap, sdkTargets, requireFilesExist: false });
  assert.equal(check.valid, true);
  assert.equal(check.checkedTemplates, 2);
});

test('resolveTsSdkDisposeKind 严格按 O2 决策分派 async / sync / null', () => {
  assert.equal(resolveTsSdkDisposeKind({ resourceCompanion: { handle: 'h' }, functions: [] }), 'async');
  assert.equal(
    resolveTsSdkDisposeKind({
      functions: [{ method: 'dispose', sdkSignatureModel: { isStatic: false, tsParamList: '', tsReturnType: 'void', disposeKind: 'sync' } }],
    }),
    'sync',
  );
  assert.equal(
    resolveTsSdkDisposeKind({
      functions: [{ method: 'ping', sdkSignatureModel: { isStatic: false, tsParamList: '', tsReturnType: 'void' } }],
    }),
    null,
  );
});

test('validateV2TsSdkRuntimeArtifacts 支持三槽 owner-parts 布局校验', () => {
  const root = join(tmpdir(), `ofsl-generator-test-${Date.now()}`);
  try {
    mkdirSync(join(root, 'ts/owners'), { recursive: true });
    mkdirSync(join(root, 'js/owners'), { recursive: true });
    mkdirSync(join(root, 'types/default/owners'), { recursive: true });

    writeFileSync(join(root, 'package.json'), JSON.stringify({
      name: '@openfsn/ofsl-demo',
      openfsn: { sdkLayout: 'owner-parts' },
      exports: { '.': { 'openfsn-src': './ts/Demo.ts' } },
    }));
    writeFileSync(join(root, 'ts/Demo.ts'), "export { DemoClient } from './owners/DemoClient';\n");
    writeFileSync(join(root, 'js/Demo.js'), "export { DemoClient } from './owners/DemoClient.js';\n");
    writeFileSync(join(root, 'types/default/Demo.d.ts'), "export { DemoClient } from './owners/DemoClient';\n");
    writeFileSync(join(root, 'ts/owners/DemoClient.ts'), 'export class DemoClient {}\n');
    writeFileSync(join(root, 'js/owners/DemoClient.js'), 'export class DemoClient {}\n');
    writeFileSync(join(root, 'types/default/owners/DemoClient.d.ts'), 'export declare class DemoClient {}\n');

    const failures = [];
    const plan = validateV2TsSdkRuntimeArtifacts(root, failures);
    assert.deepEqual(failures, []);
    assert.ok(plan);
    assert.equal(plan.ownerParts.length, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
