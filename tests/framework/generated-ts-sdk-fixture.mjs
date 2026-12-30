// 复用 Generator 直接把内存中的 IDL 渲染为 test-only TS SDK，并在仓内临时目录中转为可 import 的 ESM。
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import { mkRepoTempDir } from './temp-root.mjs';

/**
 * @param {string} repoRoot
 * @param {{ idl: Record<string, unknown>, moduleName: string, sdkSurface?: string, className?: string, coreBinding?: string }} options
 */
export async function importGeneratedTsSdkFromIdl(repoRoot, options) {
  const failures = [];
  const sdkSurface = options.sdkSurface ?? capitalize(options.moduleName);
  const className = options.className ?? sdkSurface;
  const emitContext = buildEmitContext(
    {
      idl: options.idl,
      requestedModuleName: options.moduleName,
      sdkSurface,
      sdkTargetIds: ['ts'],
      deliveryProfile: 'test_fixture',
      coreBinding: options.coreBinding ?? 'generated_core_anchor',
    },
    failures,
  );
  if (failures.length > 0) {
    throw new Error(`生成 TS SDK emitContext 失败:\n${failures.join('\n')}`);
  }

  const source = renderTemplate('generator/templates/ts_sdk/sdk.ejs', emitContext, failures);
  if (failures.length > 0) {
    throw new Error(`渲染 TS SDK 模板失败:\n${failures.join('\n')}`);
  }

  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'ts-sdk-fixture'], `ofsl-${options.moduleName}-fixture-sdk`);
  try {
    writeFileSync(resolve(tempDir, 'package.json'), '{"type":"module"}\n', 'utf8');
    const transpiled = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.ES2022,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText;
    for (const ownerPart of emitContext.tsSdkOwnerParts ?? []) {
      const ownerFailures = [];
      const ownerSource = renderTemplate(
        'generator/templates/ts_sdk/sdk-owner.ejs',
        { ...emitContext, tsSdkOwnerPart: ownerPart },
        ownerFailures,
      );
      if (ownerFailures.length > 0) {
        throw new Error(`生成 TS SDK owner shard 失败:\n${ownerFailures.join('\n')}`);
      }
      const ownerModulePath = resolve(tempDir, ownerPart.relativePath);
      mkdirSync(dirname(ownerModulePath), { recursive: true });
      writeFileSync(ownerModulePath.replace(/\.ts$/u, '.js'), ts.transpileModule(ownerSource, {
        compilerOptions: {
          module: ts.ModuleKind.ES2022,
          target: ts.ScriptTarget.ES2022,
        },
      }).outputText, 'utf8');
    }
    const modulePath = resolve(tempDir, `${className}.mjs`);
    writeFileSync(modulePath, transpiled, 'utf8');
    const imported = await import(pathToFileURL(modulePath).href);
    const SdkClass = imported[className];
    if (typeof SdkClass !== 'function') {
      throw new Error(`生成 SDK 未导出类: ${className}`);
    }
    return SdkClass;
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function capitalize(value) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
