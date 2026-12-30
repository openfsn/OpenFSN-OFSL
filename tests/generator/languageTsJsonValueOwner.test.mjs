import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

import { resolveEmitJobs, runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { compileTypeScriptSdkPackage } from '../../scripts/sdk/build-sdk.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');

test('Language owner 与 deferred wrapper 必须复用公共 JsonValue 并经真实 TypeScript 编译闭合', async (t) => {
  const root = mkRepoTempDir(repoRoot, ['p42-language-ts-jsonvalue-fix-20261016'], 'language');
  writeFileSync(resolve(root, 'README.md'),
    '本目录属于 Plan0042 Language TS JsonValue 导入回归，使用当前真实 IDL、Generator 和受管 SDK 编译入口；测试结束后删除。\n', 'utf8');
  t.after(() => cleanupRepoTempDir(repoRoot, root));
  const layout = resolveOfslOutputLayout({
    sourceRoot: repoRoot,
    outputBaseRoot: root,
    mode: 'development',
  });
  const jobFailures = [];
  const jobs = resolveEmitJobs({ allModules: true }, jobFailures)
    .filter((job) => job.moduleName === 'language');
  assert.deepEqual(jobFailures, []);
  assert.equal(jobs.length, 1, '只生成当前 Language 契约单元');
  const generated = runGenerator({
    jobs,
    outputRoot: root,
    generatedRoot: layout.paths.generated,
    packageLicense: layout.config.license,
    apiPath: layout.config.api,
    mode: layout.paths.mode,
  });
  assert.deepEqual(generated.failures, []);
  assert.ok(generated.totalTemplates > 0);
  const sourceRoot = resolve(layout.paths.generated, 'ts/language');
  const sourceOwner = readFileSync(resolve(sourceRoot, 'owners/Language.ts'), 'utf8');
  assert.match(sourceOwner, /configure\(config: JsonValue\)/u);
  assert.match(sourceOwner, /transAsync\(value: JsonValue, options: JsonValue \| null\): Promise<JsonValue>/u);
  assert.match(sourceOwner, /static async start\([^\n]*value: JsonValue/u);
  assert.doesNotMatch(sourceOwner, /(?:type|interface) JsonValue\b/u,
    'owner 不得复制公共 JsonValue 类型定义');

  const outputRoot = resolve(root, 'compiled');
  const compiled = compileTypeScriptSdkPackage({
    root: repoRoot,
    sourceRoot,
    outputRoot,
    generatedRoot: layout.paths.generated,
  });
  assert.equal(compiled.outputRoot, outputRoot);
  assert.match(sourceOwner, /static async start\(wasm: OfslWasmModule, language: OfslHandle,/u,
    '私有 deferred helper 应保留原始 resource carrier，不能使用物理类型名');
  assert.ok(compiled.artifactPlan?.ownerParts.length > 0);
  for (const owner of compiled.artifactPlan.ownerParts) {
    for (const artifact of owner.artifacts) {
      assert.ok(existsSync(resolve(outputRoot, artifact)), `缺少 Language owner 派生产物：${artifact}`);
    }
  }
  const declaration = readFileSync(resolve(outputRoot, 'owners/Language.d.ts'), 'utf8');
  assert.match(declaration, /import type \{[^}]*\bJsonValue\b[^}]*\} from '@openfsn\/ofsl-runtime'/u);
  assert.match(declaration, /configure\(config: JsonValue\): Promise<void>/u);
  assert.match(declaration, /trans\(value: JsonValue, options: JsonValue \| null\): Promise<JsonValue>/u);
  assert.match(declaration, /transAsync\(value: JsonValue, options: JsonValue \| null\): Promise<JsonValue>/u);

  const { Language } = await import(pathToFileURL(resolve(outputRoot, 'Language.js')).href);
  const calls = [];
  const wasm = {
    deferredDispatcher: {},
    async runDeferred(request) {
      calls.push(request);
      return new TextEncoder().encode('{"translated":true}');
    },
  };
  const language = Language.createFromOwner(wasm, wasm, 37, wasm);
  assert.deepEqual(await language.transAsync({ text: '原文' }, null), { translated: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].startExportName, 'ofsn_language_trans_operation_start');
  assert.equal(calls[0].inputs[4], 37, '真实生成公共方法应将 owner 解包为已有 liveHandle');
  assert.equal(calls[0].dispatcher, wasm.deferredDispatcher);
  assert.equal(new TextDecoder().decode(calls[0].inputs[5]), '{"text":"原文"}');
  assert.equal(new TextDecoder().decode(calls[0].inputs[6]), 'null');
  assert.throws(() => language.assertOwner({}), /resource owner is not initialized/u);
  language.markDestroyed();
  await assert.rejects(language.transAsync(null, null), /resource is not initialized/u);
  assert.equal(calls.length, 1, '失效 owner 不得继续进入 runDeferred 边界');
});
