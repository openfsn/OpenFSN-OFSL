#!/usr/bin/env node
// DSL 编译器入口：仅做参数解析、文件 I/O 与错误收口，核心能力下沉到 scripts/compiler/lib/*.mjs 模块。
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  assertNoFailures,
  repoRoot,
  toRepoPath,
} from '../lib/ofsl-contract-utils.mjs';
import { listModuleNames, loadModulesRegistry } from '../generator/load-sdk-targets.mjs';
import { canonicalizeIr } from './lib/canonicalize-ir.mjs';
import { canonicalizeTextEol } from './lib/canonicalize-text-eol.mjs';
import { emitIdl } from './lib/emit-idl.mjs';
import { emitIr } from './lib/emit-ir.mjs';
import { parseSource } from './lib/parse-source.mjs';
import { buildSemanticModel } from './lib/build-semantic-model.mjs';
import { resolveTypes } from './lib/resolve-types.mjs';
import { verifyIr } from './lib/verify-ir.mjs';
import { projectFoundationGlobalErrors } from './lib/foundation-error-registry.mjs';
import { publishCompiledArtifacts } from './lib/publish-compiled-artifacts.mjs';

const compilerUsage = `用法：
  node scripts/compiler/compile-dsl.mjs [源文件] [选项]

位置参数：
  源文件                单个 .ofsl.ts 契约源（默认使用 crypto_primitives）

选项：
  --profile <v1|v2>     必须显式指定单元编译 profile；生产链路使用 v2
  --module <name>       显式选择一个 registry 模块；可重复指定
  --all-modules         编译 registry 中的全部模块
  --check               只校验现有 IR/IDL，不写盘
  --out-dir <目录>      将 IR/IDL 输出到指定目录
  --help                打印此帮助并退出
`;

if (isDirectExecution()) {
  let cli;
  try {
    cli = parseCli(process.argv.slice(2));
  } catch (error) {
    console.error(`编译器参数错误：${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }

  if (cli?.help === true) {
    process.stdout.write(compilerUsage);
  } else if (cli) {
    compile(cli);
  }
}

export function compileSourceUnitsInMemory(sourcePaths, { profile = 'v2' } = {}) {
  if (!Array.isArray(sourcePaths) || sourcePaths.length === 0) {
    throw new TypeError('内存编译必须提供非空 Source DSL 路径');
  }
  if (sourcePaths.some((sourcePath) => !/^ofsl\/dsl\/modules\/[a-z][a-z0-9_]*\/[a-z][a-z0-9_]*\.ofsl\.ts$/u.test(sourcePath))) {
    throw new TypeError('内存编译只接受当前仓库 canonical DSL 相对路径');
  }
  const failures = [];
  const compiledUnits = compileSourceUnits(sourcePaths, profile, failures);
  if (failures.length > 0) throw new Error(`内存编译失败：\n${failures.join('\n')}`);
  return compiledUnits.map(({ sourcePath, module, ir, idl }) => ({ sourcePath, module, ir, idl }));
}

function isDirectExecution() {
  const entryPath = process.argv[1];
  return typeof entryPath === 'string'
    && import.meta.url === pathToFileURL(resolve(entryPath)).href;
}

function compile(cliOptions) {
const { check, allModules, moduleNames, outputRoot } = cliOptions;
const failures = [];
// IDL 是编译输出；不得反向读取它来选择本次 DSL 的语义版本。
const profile = resolveCompileProfile(cliOptions);
if (profile === null) {
  failures.push('生产编译必须显式指定 --profile v2；synthetic/test fixture 如需 v1 也必须显式指定');
  assertNoFailures(failures, 'compiler profile validation failed');
  return;
}
if (profile === 'v1' && (allModules || moduleNames.length > 0)) {
  failures.push('--profile v1 仅允许显式单源 fixture 编译，不支持 --all-modules 或 --module');
  assertNoFailures(failures, 'compiler profile validation failed');
  return;
}

const selectedModules = moduleNames.length > 0
  ? sortModuleNames(moduleNames)
  : allModules
    ? sortModuleNames(listModuleNames())
    : null;
if (moduleNames.length > 0) {
  const registry = loadModulesRegistry();
  for (const moduleName of selectedModules) {
    if (!Object.hasOwn(registry.modules ?? {}, moduleName)) {
      failures.push(`--module 未知 registry module：${moduleName}`);
    }
  }
  assertNoFailures(failures, '已核对所选编译单元');
}
const sourcePaths = selectedModules
  ? selectedModules.map((moduleName) => `ofsl/dsl/modules/${moduleName}/${moduleName}.ofsl.ts`)
  : [toRepoPath(cliOptions.sourceArg ?? 'ofsl/dsl/modules/crypto_primitives/crypto_primitives.ofsl.ts')];

if (profile === 'v1') {
  // V1 只允许 synthetic/test fixture；正式源身份由唯一 modules registry 决定。
  const registrySourcePaths = new Set(listModuleNames().map(
    (moduleName) => `ofsl/dsl/modules/${moduleName}/${moduleName}.ofsl.ts`,
  ));
  const productionSourcePath = sourcePaths
    .map((sourcePath) => resolveCompilerSourceIdentity(sourcePath, profile))
    .find((sourcePath) => registrySourcePaths.has(sourcePath));
  if (productionSourcePath) {
    failures.push(`${productionSourcePath}: registry DSL 编译仅允许 --profile v2；v1 仅允许 synthetic/test fixture`);
    assertNoFailures(failures, 'compiler profile validation failed');
    return;
  }
}

const compiledUnits = compileSourceUnits(sourcePaths, profile, failures);

// 所有单元先完成 Parse→Verify→Emit；任一单元失败时整批不比较、不写盘。
publishCompiledArtifacts(compiledUnits, {
  failures,
  check,
  compareExisting: (path, expectedText, failureList) => (
    compareExisting(path, expectedText, failureList, outputRoot)
  ),
  writeText: (path, text) => writeText(path, text, outputRoot),
});

assertNoFailures(
  failures,
  check
  ? `DSL compiler check matched ${sourcePaths.length} module artifact pair(s)`
    : `compiled ${sourcePaths.length} DSL source(s)`,
);
}

function compileSourceUnits(sourcePaths, profile, failures) {
  const compiledUnits = [];
  const verificationContext = { cSymbols: new Map() };
  for (const sourcePath of sourcePaths) {
    const compiledUnit = compileOne(sourcePath, failures, verificationContext, profile);
    if (compiledUnit) compiledUnits.push(compiledUnit);
  }
  return compiledUnits;
}

function compileOne(sourcePath, failureList, verificationContext, profile) {
  const initialFailureCount = failureList.length;
  const sourceAbs = resolve(repoRoot, sourcePath);
  if (!existsSync(sourceAbs)) {
    failureList.push(`${sourcePath}: DSL source does not exist`);
    return;
  }

  let source;
  try { source = canonicalizeTextEol(new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(sourceAbs))); }
  catch { failureList.push(`${sourcePath}: DSL 源含非法 UTF-8`); return; }
  const parsedSource = parseSource(source, resolveCompilerSourceIdentity(sourcePath, profile), failureList);
  parsedSource.sourceAbs = sourceAbs;
  const { _importedTypeFiles: importedTypeFiles, ...semanticModel } = buildSemanticModel(parsedSource, failureList);
  const resolvedSemantic = resolveTypes(semanticModel, failureList, profile);
  const hashBuilder = createHash('sha256').update(source);
  for (const item of importedTypeFiles ?? []) {
    hashBuilder.update(`\n${item.path}:${item.sha256}`);
  }
  const dslHash = hashBuilder.digest('hex');
  const ir = canonicalizeIr({
    ...emitIr({
      ...resolvedSemantic,
      _provenance: {
        _source: sourcePath,
        _dslHash: dslHash,
      },
    }, profile),
  });

  verifyIr(ir, resolvedSemantic, failureList, profile, verificationContext);
  const idl = emitIdl(ir, failureList, profile);

  // 任一 Pass 失败时不得比较或覆盖该契约单元的既有制品。
  if (failureList.length > initialFailureCount) {
    return;
  }

  const artifacts = [
    {
      path: `ofsl/ir/${resolvedSemantic.module}/${resolvedSemantic.module}.ir.json`,
      text: serializeArtifact(ir, profile),
    },
    {
      path: `ofsl/idl/${resolvedSemantic.module}/${resolvedSemantic.module}.json`,
      text: serializeArtifact(idl, profile),
    },
  ];

  if (resolvedSemantic.module === 'foundation' && profile === 'v1') {
    const registryArtifact = projectErrorRegistry(idl.contract?.globalErrors, failureList);
    if (registryArtifact) artifacts.push(registryArtifact);
  }
  return { sourcePath, module: resolvedSemantic.module, ir, idl, artifacts };
}

function serializeArtifact(document, profile) {
  return `${JSON.stringify(document, null, profile === 'v2' ? undefined : 2)}\n`;
}

function projectErrorRegistry(globalErrors, failureList) {
  const registryPath = 'ofsl/registry/errors.json';
  const registryAbs = resolve(repoRoot, registryPath);
  if (!existsSync(registryAbs)) {
    failureList.push(`${registryPath}: missing governance registry`);
    return undefined;
  }
  let projected;
  try {
    const registry = JSON.parse(readFileSync(registryAbs, 'utf8'));
    projected = projectFoundationGlobalErrors(registry, globalErrors);
  } catch (error) {
    failureList.push(`${registryPath}: ${error.message}`);
    return undefined;
  }
  return {
    path: registryPath,
    text: `${JSON.stringify(projected, null, 2)}\n`,
  };
}

function compareExisting(path, expectedText, failureList, outputRoot) {
  const absolutePath = resolve(outputRoot, path);
  if (!existsSync(absolutePath)) {
    failureList.push(`${path}: missing generated artifact`);
    return;
  }
  const actualText = canonicalizeTextEol(readFileSync(absolutePath, 'utf8'));
  if (actualText !== canonicalizeTextEol(expectedText)) {
    failureList.push(`${path}: generated artifact is stale`);
  }
}

function writeText(path, text, outputRoot) {
  const absolutePath = resolve(outputRoot, path);
  if (existsSync(absolutePath) && readFileSync(absolutePath).equals(Buffer.from(text, 'utf8'))) return;
  mkdirSync(dirname(absolutePath), { recursive: true });
  writeFileSync(absolutePath, text, 'utf8');
}

function parseCli(argv) {
  const cli = {
    check: false,
    allModules: false,
    moduleNames: [],
    help: false,
    outputRoot: repoRoot,
    sourceArg: null,
    profile: null,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--check') {
      cli.check = true;
    } else if (arg === '--all-modules') {
      cli.allModules = true;
    } else if (arg === '--module') {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new Error('--module 需要模块名称');
      }
      if (value.trim().length === 0) {
        throw new Error('--module 名称不能为空');
      }
      if (cli.moduleNames.includes(value)) {
        throw new Error(`--module 模块重复：${value}`);
      }
      cli.moduleNames.push(value);
      index += 1;
    } else if (arg === '--help') {
      cli.help = true;
    } else if (arg === '--profile') {
      const value = argv[index + 1];
      if (value !== 'v1' && value !== 'v2') {
        throw new Error('--profile 必须指定 v1 或 v2');
      }
      cli.profile = value;
      index += 1;
    } else if (arg === '--out-dir') {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) {
        throw new Error('--out-dir 必须指定目录路径');
      }
      cli.outputRoot = resolve(repoRoot, value);
      index += 1;
    } else if (arg.startsWith('--')) {
      throw new Error(`未知选项：${arg}`);
    } else if (cli.sourceArg === null) {
      cli.sourceArg = arg;
    } else {
      throw new Error(`位置参数最多一个，收到多余参数：${arg}`);
    }
  }

  if (cli.moduleNames.length > 0 && cli.allModules) {
    throw new Error('--module 与 --all-modules 不能同时使用');
  }
  if (cli.moduleNames.length > 0 && cli.sourceArg !== null) {
    throw new Error('--module 与源文件参数不能同时使用');
  }
  if (cli.moduleNames.length > 0 && cli.profile === 'v1') {
    throw new Error('--profile v1 不支持 --module 列表');
  }

  return cli;
}

function sortModuleNames(moduleNames) {
  return [...moduleNames].sort((left, right) => (
    Number(right === 'foundation') - Number(left === 'foundation')
      || (left < right ? -1 : left > right ? 1 : 0)
  ));
}

function resolveCompileProfile(cli) {
  return cli.profile;
}

function resolveCompilerSourceIdentity(sourcePath, profile) {
  if (profile !== 'v1' || !sourcePath.startsWith('temp/')) return sourcePath;
  // 元数据校验绑定 canonical DSL 路径；fixture 以文件名作身份，来源记录仍保留实际 temp 路径。
  const filename = sourcePath.split('/').at(-1);
  const fixtureMatch = /^([a-z][a-z0-9_]*)\.ofsl\.ts$/u.exec(filename ?? '');
  if (!fixtureMatch) return sourcePath;
  const moduleName = fixtureMatch[1];
  return `ofsl/dsl/modules/${moduleName}/${filename}`;
}
