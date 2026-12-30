import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  buildFourConditionExport,
  buildUnsupportedMethodMap,
  projectPackageExportsForThreeSlot,
  projectWebDeclarationTree,
  relocateWasmUrls,
  validateSdkPackagePurity,
} from '../dist/index.js';

test('buildFourConditionExport 与 projectPackageExportsForThreeSlot 构造标准四条件导出', () => {
  const branch = buildFourConditionExport('Crypto');
  assert.deepEqual(branch, {
    'ofsl-web': { types: './types/web/Crypto.d.ts', default: './js/Crypto.js' },
    browser: { types: './types/web/Crypto.d.ts', default: './js/Crypto.js' },
    'openfsn-src': './ts/Crypto.ts',
    default: { types: './types/default/Crypto.d.ts', default: './js/Crypto.js' },
  });

  const projected = projectPackageExportsForThreeSlot({
    '.': { types: './dist/index.d.ts', import: './dist/index.js', 'openfsn-src': './ts/index.ts' },
  });
  assert.equal(projected['.'].browser.types, './types/web/index.d.ts');
  assert.equal(projected['.'].default.default, './js/index.js');
});

test('relocateWasmUrls 正确重定位 .wasm.js 资产 URL', () => {
  const source = "const url = new globalThis.URL('./crypto.wasm.js', import.meta.url);";
  const updated = relocateWasmUrls(source, {
    sourcePath: 'Crypto.ts',
    destination: 'ts/Crypto.ts',
    loader: 'wasm/crypto.wasm.js',
    unit: 'crypto',
  });
  assert.equal(updated, "const url = new globalThis.URL('../wasm/crypto.wasm.js', import.meta.url);");
});

test('projectWebDeclarationTree 与 validateSdkPackagePurity 端到端校验三槽纯净包', () => {
  const root = join(tmpdir(), `ofsl-delivery-kit-test-${Date.now()}`);
  try {
    mkdirSync(join(root, 'ts'), { recursive: true });
    mkdirSync(join(root, 'js'), { recursive: true });
    mkdirSync(join(root, 'types/default'), { recursive: true });
    mkdirSync(join(root, 'wasm'), { recursive: true });

    writeFileSync(join(root, 'ts/Demo.ts'), "const u = new URL('../wasm/demo.wasm.js', import.meta.url);\nexport const x = u.href;\n");
    writeFileSync(join(root, 'js/Demo.js'), "const u = new URL('../wasm/demo.wasm.js', import.meta.url);\nexport const x = u.href;\n");
    writeFileSync(join(root, 'wasm/demo.wasm.js'), 'export default {};\n');
    writeFileSync(join(root, 'types/default/Demo.d.ts'), 'export declare class DemoClient {\n  bindHost(): Promise<void>;\n}\n');
    writeFileSync(join(root, 'package.json'), JSON.stringify({
      name: '@openfsn/ofsl-demo',
      openfsn: { kind: 'sdk' },
      exports: { '.': buildFourConditionExport('Demo') },
    }));

    const map = buildUnsupportedMethodMap([{
      module: 'demo',
      services: {
        DemoService: {
          functions: {
            bindHost: {
              publicOwner: 'demo.DemoClient',
              publicMethod: 'bindHost',
              attributes: { targetSupport: { web: 'unsupported', webReason: 'requires native fd' } },
            },
          },
        },
      },
    }]);

    const projected = projectWebDeclarationTree({
      defaultTypesDir: join(root, 'types/default'),
      webTypesDir: join(root, 'types/web'),
      unsupportedMethodMap: map,
      rootUnit: 'demo',
    });
    assert.equal(projected.transformedFiles, 1);
    const webDecl = readFileSync(join(root, 'types/web/Demo.d.ts'), 'utf8');
    assert.match(webDecl, /OfslWebUnsupported</u);

    const purity = validateSdkPackagePurity(root);
    assert.equal(purity.valid, true, purity.errors.join('\n'));
    assert.equal(purity.stats.tsFiles, 1);
    assert.equal(purity.stats.jsFiles, 1);
    assert.equal(purity.stats.defaultTypeFiles, 1);
    assert.equal(purity.stats.webTypeFiles, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
