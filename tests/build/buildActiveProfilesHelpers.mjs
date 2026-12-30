// active profiles 测试辅助夹具：集中管理生成清单夹具、OFSTD 回读目录与最小 tar.gz 构造，保持主测试精简。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

import { requiredNativeArtifactPaths } from '../../scripts/build/build-active-profiles.mjs';
import { expectedMaterializedPaths } from '../../scripts/sdk/materialize-delivery.mjs';
import { buildStagedPackageManifest } from '../../scripts/sdk/materialize-package-manifest.mjs';
import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import {
  resolveOfslLayoutPath,
  resolveOfslOutputLayout,
} from '../../scripts/lib/ofsl-output-layout.mjs';

export function createGeneratedInventoryFixture(t, repoRoot, moduleNames) {
  const outputRoot = mkdtempSync(resolve(repoRoot, 'temp', 'active-profile-inventory-'));
  writeFileSync(resolve(outputRoot, 'README.md'), '归属：active profile inventory 生成输入夹具；测试结束清理。\n', 'utf8');
  t.after(() => rmSync(outputRoot, { recursive: true, force: true }));
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: outputRoot });
  const generated = runGenerator({ moduleNames, outputRoot, generatedRoot: layout.paths.generated });
  assert.deepEqual(generated.failures, [], 'inventory 夹具必须来自当前 Generator');
  if (moduleNames.includes('foundation')) {
    const packageRoot = resolve(layout.paths.generated, 'ts', 'foundation');
    const manifest = JSON.parse(readFileSync(resolve(packageRoot, 'package.json'), 'utf8'));
    const writeMissingArtifact = (path) => {
      const target = resolve(packageRoot, path);
      if (existsSync(target)) return;
      mkdirSync(resolve(target, '..'), { recursive: true });
      writeFileSync(target, 'inventory 派生文件夹具\n', 'utf8');
    };
    const writeExportTargets = (value) => {
      if (typeof value === 'string' && value.startsWith('./')) writeMissingArtifact(value.slice(2));
      else if (value && typeof value === 'object') Object.values(value).forEach(writeExportTargets);
    };
    writeExportTargets(manifest.exports);
    for (const path of manifest.files) {
      if (path.includes('/')) mkdirSync(resolve(packageRoot, path), { recursive: true });
      else writeMissingArtifact(path);
    }
  }
  return layout.paths.generated;
}

export function buildTarPackageJson(metadata) {
  const content = Buffer.from(`${JSON.stringify(metadata)}\n`);
  const header = Buffer.alloc(512);
  header.write('package/package.json', 0, 'utf8');
  header.write('0000644\0', 100, 'ascii');
  header.write('0000000\0', 108, 'ascii');
  header.write('0000000\0', 116, 'ascii');
  header.write(`${content.length.toString(8).padStart(11, '0')}\0`, 124, 'ascii');
  header.write('00000000000\0', 136, 'ascii');
  header.fill(0x20, 148, 156);
  header[156] = '0'.charCodeAt(0);
  header.write('ustar\0', 257, 'ascii');
  const checksum = [...header].reduce((sum, byte) => sum + byte, 0);
  header.write(`${checksum.toString(8).padStart(6, '0')}\0 `, 148, 'ascii');
  const padding = Buffer.alloc((512 - content.length % 512) % 512);
  return Buffer.concat([header, content, padding, Buffer.alloc(1024)]);
}

export function setupOfstdReadbackFixture(t, repoRoot, repositoryVersion) {
  const fixtureRoot = mkdtempSync(resolve(repoRoot, 'temp', 'active-profile-ofstd-readback-'));
  writeFileSync(resolve(fixtureRoot, 'README.md'), '归属：OFSTD profile readback 回归测试；测试结束自动清理。\n', 'utf8');
  t.after(() => rmSync(fixtureRoot, { recursive: true, force: true }));
  const layout = resolveOfslOutputLayout({
    sourceRoot: repoRoot,
    outputBaseRoot: fixtureRoot,
    mode: 'release',
    candidateId: `ofstd-readback-${process.pid}`,
  });
  const profile = { name: 'ofstd', kind: 'composition', moduleNames: ['foundation'] };
  const deliveryRoot = resolve(layout.paths.sdk, 'modules', profile.name);
  const generatedPackageRoot = resolve(layout.paths.generated, 'ts', 'foundation');
  const metadata = {
    name: '@openfsn/ofstd',
    version: repositoryVersion,
    type: 'module',
    exports: {
      '.': { types: './Foundation.d.ts', import: './Foundation.js' },
      './numeric': './units/numeric/Numeric.js',
    },
    files: ['Foundation.js', 'Foundation.d.ts', 'owners/', 'units/'],
  };
  for (const [path, content] of [
    ['package.json', `${JSON.stringify(metadata, null, 2)}\n`],
    ['Foundation.ts', 'export class Foundation {}\n'],
    ['Foundation.js', "import './owners/FoundationSupport.js';\nexport class Foundation {}\n"],
    ['Foundation.d.ts', "import './owners/FoundationSupport.js';\nexport declare class Foundation {}\n"],
    ['owners/FoundationSupport.js', 'export const foundationSupport = true;\n'],
    ['owners/FoundationSupport.d.ts', 'export declare const foundationSupport: true;\n'],
    ['units/numeric/Numeric.js', 'export class Numeric {}\n'],
  ]) {
    const target = resolve(generatedPackageRoot, ...path.split('/'));
    mkdirSync(resolve(target, '..'), { recursive: true });
    writeFileSync(target, content, 'utf8');
  }
  const generatedCppRoot = resolve(layout.paths.generated, 'cpp_sdk', 'foundation');
  mkdirSync(generatedCppRoot, { recursive: true });
  writeFileSync(resolve(generatedCppRoot, 'Foundation.hpp'), '#pragma once\n', 'utf8');

  const requiredPaths = expectedMaterializedPaths({
    moduleNames: profile.moduleNames,
    compositionName: profile.name,
    rootDir: repoRoot,
    sourceRoot: repoRoot,
    generatedRoot: layout.paths.generated,
    nativeRoot: resolve(layout.paths.libraries, 'native'),
  });
  for (const relativePath of requiredPaths) {
    const target = resolve(deliveryRoot, ...relativePath.split('/'));
    mkdirSync(resolve(target, '..'), { recursive: true });
    writeFileSync(target, 'OFSTD readback fixture\n', 'utf8');
  }
  const stagedPackageRoots = ['modules/foundation/ts', 'modules/foundation/js']
    .map((stagedRoot) => resolve(deliveryRoot, ...stagedRoot.split('/')));
  const writeStagedManifest = (root, manifest) => {
    const target = root === stagedPackageRoots[1] ? buildStagedPackageManifest(manifest, 'js') : manifest;
    writeFileSync(resolve(root, 'package.json'), `${JSON.stringify(target, null, 2)}\n`, 'utf8');
  };
  for (const root of stagedPackageRoots) {
    writeStagedManifest(root, metadata);
    writeFileSync(resolve(root, 'Foundation.js'), "import './owners/FoundationSupport.js';\nexport class Foundation {}\n", 'utf8');
    const supportRoot = resolve(root, 'owners');
    mkdirSync(supportRoot, { recursive: true });
    writeFileSync(resolve(supportRoot, 'FoundationSupport.js'), 'export const foundationSupport = true;\n', 'utf8');
    if (root === stagedPackageRoots[0]) {
      writeFileSync(resolve(root, 'Foundation.d.ts'), "import './owners/FoundationSupport.js';\nexport declare class Foundation {}\n", 'utf8');
      writeFileSync(resolve(supportRoot, 'FoundationSupport.d.ts'), 'export declare const foundationSupport: true;\n', 'utf8');
    }
    const unitEntry = resolve(root, 'units', 'numeric', 'Numeric.js');
    mkdirSync(resolve(unitEntry, '..'), { recursive: true });
    writeFileSync(unitEntry, 'export class Numeric {}\n', 'utf8');
  }
  mkdirSync(deliveryRoot, { recursive: true });
  const deliveryManifestPath = resolve(deliveryRoot, 'manifest.json');
  const deliveryManifest = {
    module: 'ofstd',
    modules: profile.moduleNames,
    selection: { profile: profile.name, modules: profile.moduleNames },
    files: requiredPaths.map((path) => {
      const content = readFileSync(resolve(deliveryRoot, ...path.split('/')));
      return {
        path,
        bytes: content.length,
        sha256: createHash('sha256').update(content).digest('hex'),
      };
    }),
  };
  const writeDeliveryManifest = () => {
    writeFileSync(deliveryManifestPath, `${JSON.stringify(deliveryManifest, null, 2)}\n`, 'utf8');
  };
  const refreshDeliveryRecord = (path) => {
    const record = deliveryManifest.files.find((entry) => entry.path === path);
    assert.ok(record, `delivery manifest 缺少测试记录：${path}`);
    const content = readFileSync(resolve(deliveryRoot, ...path.split('/')));
    record.bytes = content.length;
    record.sha256 = createHash('sha256').update(content).digest('hex');
    writeDeliveryManifest();
  };
  writeDeliveryManifest();
  for (const nativePath of requiredNativeArtifactPaths('foundation')) {
    const target = resolveOfslLayoutPath(layout, nativePath);
    mkdirSync(resolve(target, '..'), { recursive: true });
    writeFileSync(target, 'native fixture\n', 'utf8');
  }
  mkdirSync(layout.paths.packages, { recursive: true });
  writeFileSync(
    resolve(layout.paths.packages, `openfsn-ofstd-${repositoryVersion}.tgz`),
    gzipSync(buildTarPackageJson({ name: '@openfsn/ofstd', version: repositoryVersion })),
  );

  return {
    fixtureRoot,
    layout,
    profile,
    deliveryRoot,
    generatedPackageRoot,
    metadata,
    stagedPackageRoots,
    deliveryManifest,
    writeStagedManifest,
    writeDeliveryManifest,
    refreshDeliveryRecord,
  };
}
