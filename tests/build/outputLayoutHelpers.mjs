// outputLayout 测试辅助夹具：封装候选脏状态、空生成根与布局环境变量作用域，保持主测试精简。
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';

import {
  createOfslOutputLayoutEnvironment,
  OFSL_OUTPUT_LAYOUT_BINDING_ENV,
  resolveOfslOutputLayout,
} from '../../scripts/lib/ofsl-output-layout.mjs';
import { CPP_SDK_SOURCE_MANIFEST_FORMAT } from '../../scripts/generator/lib/cpp-sdk-sharding.mjs';
import { createCleanCandidateSource } from '../framework/cleanCandidateCliSource.mjs';

export function createCandidateDirtyStateFixture(t, sourceRoot, prefix, candidateId = 'fixture-a') {
  const sandbox = mkdtempSync(resolve(sourceRoot, 'temp', prefix));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  const source = createCleanCandidateSource(resolve(sandbox, 'source'));
  const base = resolve(source.sourceRoot, 'temp/output');
  const layout = resolveOfslOutputLayout({
    sourceRoot: source.sourceRoot,
    outputBaseRoot: base,
    outputTarget: 'windows-x64',
    mode: 'release',
    candidateId,
  });
  const statePath = resolve(base, 'reports/build/candidate-dirty-state.json');
  const state = {
    candidateId,
    sourceRoot: source.sourceRoot,
    outputBaseRoot: base,
    outputTarget: 'windows-x64',
    sourceCommit: source.sourceCommit,
    paths: [],
    passedStages: [],
  };
  return { sandbox, source, base, layout, statePath, state };
}

export function createEmptyGeneratedRootFixture(t, sourceRoot) {
  const fixtureSourceRoot = mkdtempSync(resolve(sourceRoot, 'temp', 'ofsl-layout-generated-root-'));
  t.after(() => {
    assert.equal(relative(resolve(sourceRoot, 'temp'), fixtureSourceRoot).startsWith('..'), false);
    rmSync(fixtureSourceRoot, { recursive: true, force: true });
  });
  writeFileSync(resolve(fixtureSourceRoot, 'README.md'), '本夹具验证空根下的 SDK expected-path；测试结束后删除。\n', 'utf8');
  mkdirSync(resolve(fixtureSourceRoot, 'ofsl/registry'), { recursive: true });
  writeFileSync(
    resolve(fixtureSourceRoot, 'ofsl/registry/modules.json'),
    readFileSync(resolve(sourceRoot, 'ofsl/registry/modules.json')),
  );
  writeFileSync(
    resolve(fixtureSourceRoot, 'openfsn.package.json'),
    readFileSync(resolve(sourceRoot, 'openfsn.package.json'), 'utf8'),
  );
  const fixtureLayout = resolveOfslOutputLayout({
    sourceRoot: fixtureSourceRoot,
    outputBaseRoot: fixtureSourceRoot,
  });
  const generatedRoot = fixtureLayout.paths.generated;
  const cppSdkRoot = resolve(generatedRoot, 'cpp_sdk', 'crypto_primitives');
  mkdirSync(cppSdkRoot, { recursive: true });
  mkdirSync(resolve(cppSdkRoot, 'owners', 'hash'), { recursive: true });
  writeFileSync(
    resolve(cppSdkRoot, 'CryptoPrimitives.hpp'),
    ['#pragma once', '#include "owners/hash/SHA256.hpp"', ''].join('\n'),
    'utf8',
  );
  writeFileSync(resolve(cppSdkRoot, 'CryptoPrimitivesTypes.hpp'), ['#pragma once', '#include "CryptoPrimitives.hpp"', ''].join('\n'), 'utf8');
  writeFileSync(resolve(cppSdkRoot, 'owners', 'hash', 'SHA256.hpp'), '#pragma once\n', 'utf8');
  writeFileSync(resolve(cppSdkRoot, 'CryptoPrimitives.cpp'), '测试用 C++ SDK 源计划。\n', 'utf8');
  writeFileSync(resolve(cppSdkRoot, 'CryptoPrimitives.sources.json'), `${JSON.stringify({
    format: CPP_SDK_SOURCE_MANIFEST_FORMAT,
    module: 'crypto_primitives',
    surface: 'CryptoPrimitives',
    sources: ['CryptoPrimitives.cpp'],
    privateSupport: [],
  })}\n`, 'utf8');
  return { fixtureSourceRoot, fixtureLayout, generatedRoot };
}

export async function withOutputLayoutEnvironment(layout, operation) {
  const previous = process.env[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
  const scopedEnvironment = createOfslOutputLayoutEnvironment(layout);
  process.env[OFSL_OUTPUT_LAYOUT_BINDING_ENV] = scopedEnvironment[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
  try {
    return await operation();
  } finally {
    if (previous === undefined) delete process.env[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
    else process.env[OFSL_OUTPUT_LAYOUT_BINDING_ENV] = previous;
  }
}
