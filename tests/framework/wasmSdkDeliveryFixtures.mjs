// WASM SDK 交付测试使用的纯合成交付夹具与路径安全校验辅助。
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';

import { loadOfslPackagePlan, projectOfslPackageManifest } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import { resolveModuleBinaryUnit } from '../../scripts/generator/load-sdk-targets.mjs';

export function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function createWasmSdkDeliveryHelpers({ repoRoot, tempDir }) {
  function sdkBuildFixture(label, moduleNames = ['numeric', 'memory_buffer', 'synchronization'], layout = null) {
    const fixtureRoot = resolve(tempDir, `sdk-build-${label}`);
    const generated = layout?.paths.generated ?? resolve(fixtureRoot, 'generated');
    const surface = (unit) => unit.split('_').map((part) => part[0].toUpperCase() + part.slice(1)).join('');
    const write = (path, content) => { mkdirSync(resolve(path, '..'), { recursive: true }); writeFileSync(path, content); };
    for (const unit of moduleNames) {
      const name = surface(unit);
      const source = resolve(generated, 'ts', unit);
      const barrel = `export { ${name}Owner } from './owners/${name}Owner.js';\n`;
      write(resolve(source, `${name}.ts`), barrel);
      write(resolve(source, `owners/${name}Owner.ts`), `export { MemoryArena as ${name}Owner } from '@openfsn/ofsl-runtime';\n`);
      write(resolve(source, 'tsconfig.json'), '{}\n');
      write(resolve(source, 'package.json'), `${JSON.stringify({
        name: `@openfsn/ofsl-${unit}`, version: '2.0.0', type: 'module',
        openfsn: { sdkLayout: 'owner-parts' },
        exports: { '.': { 'openfsn-src': `./${name}.ts`, default: `./${name}.js` } },
      })}\n`);
      const binaryUnit = resolveModuleBinaryUnit(unit, { rootDir: repoRoot });
      write(resolve(generated, 'wasm', binaryUnit, `${binaryUnit}.js`), 'export default () => {};\n');
      write(resolve(generated, 'wasm', binaryUnit, `${binaryUnit}.wasm`), Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]));
    }
    return { moduleNames, surface,
      outputLayout: layout ?? { paths: { outputBaseRoot: fixtureRoot, generated, mode: 'development', candidateId: null } },
      emit() {
        for (const unit of moduleNames) {
          const name = surface(unit);
          const binaryUnit = resolveModuleBinaryUnit(unit, { rootDir: repoRoot });
          const source = resolve(generated, 'ts', unit);
          write(resolve(source, `${name}.js`), readFileSync(resolve(source, `${name}.ts`)));
          write(resolve(source, `${name}.d.ts`), readFileSync(resolve(source, `${name}.ts`)));
          for (const suffix of ['.js', '.d.ts']) write(resolve(source, `owners/${name}Owner${suffix}`),
            readFileSync(resolve(source, `owners/${name}Owner.ts`)));
          // 正式 producer 同时保留 copy-native-sources 镜像的 WASM 资产。
          for (const suffix of ['js', 'wasm']) write(resolve(source,
            `${binaryUnit}.${suffix === 'js' ? 'wasm.js' : suffix}`), readFileSync(resolve(generated, 'wasm', binaryUnit, `${binaryUnit}.${suffix}`)));
        }
      },
      materialize(unit, materializedTsRoot = resolve(fixtureRoot, 'materialized', unit)) {
        const binaryUnit = resolveModuleBinaryUnit(unit, { rootDir: repoRoot });
        const source = resolve(generated, 'ts', unit);
        for (const path of collectDerivedArtifacts(source)) {
          write(resolve(materializedTsRoot, 'dist', relative(source, path)), readFileSync(path));
        }
        for (const suffix of ['js', 'wasm']) write(resolve(materializedTsRoot, 'dist',
          `${binaryUnit}.${suffix === 'js' ? 'wasm.js' : suffix}`), readFileSync(resolve(generated, 'wasm', binaryUnit, `${binaryUnit}.${suffix}`)));
        const runtimeRoot = resolve(materializedTsRoot, 'runtime');
        cpSync(resolve(repoRoot, 'packages/ofsl-runtime/dist'), resolve(runtimeRoot, 'dist'), { recursive: true });
        write(resolve(runtimeRoot, 'package.json'), `${JSON.stringify(projectOfslPackageManifest(
          readJson(resolve(repoRoot, 'packages/ofsl-runtime/package.json')), loadOfslPackagePlan({ rootDir: repoRoot })), null, 2)}\n`);
        return { materializedTsRoot, outputRoot: resolve(fixtureRoot, 'current-sdk', unit) };
      },
    };
  }

  function assertNoCheckoutLeak(directory) {
    const checkout = repoRoot.replaceAll('\\', '/').toLowerCase();
    for (const path of collectDerivedArtifacts(directory)) {
      const text = readFileSync(path, 'utf8').replaceAll('\\', '/').toLowerCase();
      assert.equal(text.includes(checkout), false, `临时 SDK 不得泄漏 checkout 路径: ${path}`);
    }
  }

  return { sdkBuildFixture, assertNoCheckoutLeak };
}

export function collectDerivedArtifacts(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) files.push(...collectDerivedArtifacts(path));
    else if (entry.isFile() && /\.(?:js|d\.ts)$/u.test(entry.name)) files.push(path);
  }
  return files;
}

export function pathInside(parent, child) {
  const relation = relative(resolve(parent), resolve(child));
  return relation !== '' && relation !== '..' && !relation.startsWith('..\\') && !relation.startsWith('../');
}
