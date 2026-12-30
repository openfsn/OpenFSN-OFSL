import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  assertResolvedPathInside,
  resolveFoundationConsumerArtifacts,
} from '../build/check-foundation-consumer-install.mjs';
import { resolveOfslOutputLayoutBinding } from '../../scripts/lib/ofsl-output-layout.mjs';
import { loadOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan-loader.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

test('独立套件使用 codegen 和 consumer-kit 各自的包版本', () => {
  const tempRoot = resolve(repoRoot, 'temp');
  mkdirSync(tempRoot, { recursive: true });
  const codegenVersion = JSON.parse(readFileSync(resolve(repoRoot, 'packages', 'codegen-kit', 'package.json'), 'utf8')).version;
  const workspace = mkdtempSync(resolve(tempRoot, 'consumer-layout-'));
  try {
    writeFileSync(resolve(workspace, 'README.md'), '独立消费包归档测试的临时工作区。\n');
    const artifactRoot = resolve(workspace, 'new-parent', 'artifacts');
    assert.equal(existsSync(artifactRoot), false);
    mkdirSync(artifactRoot, { recursive: true });
    writeFileSync(resolve(artifactRoot, 'README.md'), '独立版本包路径测试。\n');
    const expected = [
      resolve(artifactRoot, `openfsn-codegen-kit-${codegenVersion}.tgz`),
      resolve(artifactRoot, 'openfsn-ofsl-consumer-kit-2.8.1.tgz'),
    ];
    for (const path of expected) writeFileSync(path, 'fixture');
    assert.deepEqual(resolveFoundationConsumerArtifacts('2.8.2', ['--artifact-root', artifactRoot]), expected);
    assert.ok(expected.every((path) => existsSync(path)));
    assert.throws(() => resolveFoundationConsumerArtifacts('2.8.1', ['--artifact-root', artifactRoot]), /套件版本.*包计划/u);
  } finally {
    const relation = relative(tempRoot, workspace);
    assert.notEqual(relation, '');
    assert.notEqual(relation, '..');
    assert.equal(isAbsolute(relation), false);
    assert.equal(relation.startsWith(`..${sep}`), false);
    rmSync(workspace, { recursive: true, force: true });
  }
});

test('已安装包 realpath 必须位于 fresh consumer 的 node_modules 内', () => {
  assert.doesNotThrow(() => assertResolvedPathInside(
    'D:\\repo\\temp\\consumer\\node_modules\\@openfsn\\codegen-kit',
    'D:\\repo\\temp\\consumer\\node_modules',
  ));
  assert.throws(
    () => assertResolvedPathInside(
      'D:\\repo\\packages\\codegen-kit',
      'D:\\repo\\temp\\consumer\\node_modules',
    ),
    /解析到 fresh consumer node_modules 之外/,
  );
});

test('候选 artifact root 按各 package.json 版本选择真实归档', () => {
  const codegen = JSON.parse(readFileSync(resolve(repoRoot, 'packages', 'codegen-kit', 'package.json'), 'utf8'));
  const tempRoot = resolve(repoRoot, 'temp');
  mkdirSync(tempRoot, { recursive: true });
  const candidateRoot = mkdtempSync(resolve(tempRoot, 'foundation-artifact-selection-'));
  try {
    writeFileSync(resolve(candidateRoot, 'README.md'), '候选归档路径选择临时夹具。\n', 'utf8');
    const codegenPath = resolve(candidateRoot, `openfsn-codegen-kit-${codegen.version}.tgz`);
    const consumerPath = resolve(candidateRoot, 'openfsn-ofsl-consumer-kit-2.0.0.tgz');
    writeFileSync(codegenPath, 'codegen-kit candidate');
    writeFileSync(consumerPath, 'consumer-kit candidate');

    const config = JSON.parse(readFileSync(resolve(repoRoot, 'openfsn.package.json'), 'utf8'));
    config.version = '2.0.0';
    config.extensions['openfsn.ofsl'].options.packages = {};
    const packagePlan = loadOfslPackagePlan({ config, supportPackages: {
      runtime: { name: '@openfsn/ofsl-runtime', version: '2.0.0' },
      'consumer-kit': { name: '@openfsn/ofsl-consumer-kit', version: '2.0.0' },
    } });
    const selected = resolveFoundationConsumerArtifacts('2.0.0', ['--artifact-root', relative(repoRoot, candidateRoot)], { packagePlan });
    assert.deepEqual(selected, [codegenPath, consumerPath]);
    assert.ok(selected.every((path) => existsSync(path)));
    assert.equal(codegen.version, '0.9.0');

    const defaultLayout = resolveOfslOutputLayoutBinding({
      sourceRoot: repoRoot,
      args: [],
      environment: process.env,
    });
    assert.deepEqual(resolveFoundationConsumerArtifacts('2.8.2', []), [
      resolve(defaultLayout.paths.packages, `openfsn-codegen-kit-${codegen.version}.tgz`),
      resolve(defaultLayout.paths.packages, 'openfsn-ofsl-consumer-kit-2.8.1.tgz'),
    ]);
  } finally {
    rmSync(candidateRoot, { recursive: true, force: true });
  }
});
