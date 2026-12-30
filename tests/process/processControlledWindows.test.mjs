// @aiep ofsl-process-plan-0001-v2-19-ofsbt-system-layer-parity#feature/v219-process-module
// Process Windows 实机验收：异步结构化 SpawnRequest、零信任环境隔离、特殊参数往返、预算/未知字段/32767 上限拒绝、Job Object 收口、ownerCleanup 与 Web 负向 tsc。
import assert from 'node:assert/strict';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  rmdirSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { runMsvcCompile } from '../../scripts/native/run-with-vcvars.mjs';
import { compileTypeScriptProject, createTypeScriptCompilationBatch } from '../../scripts/sdk/typeScriptCompiler.mjs';
import { projectWebDeclarationTree } from '../../scripts/sdk/web-declaration-projection.mjs';
import { runCommandResult } from '../framework/run-command.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const tempBase = resolve(repoRoot, 'temp');

function writeText(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, 'utf8');
}

let compiledHarness = null;

function ensureNativeTestHarness() {
  if (compiledHarness) return compiledHarness;
  const testSource = resolve(repoRoot, 'tests/process/native/process_controlled_windows_test.cpp');
  assert.equal(existsSync(testSource), true, `缺少 Native 测试源码：${testSource}`);

  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputTarget: 'windows-x64' });
  const nativeProcessDir = resolve(layout.paths.libraries, 'native/process');
  const genSdkIncludeDir = resolve(layout.paths.generated, 'cpp_sdk/process');
  const processDll = resolve(nativeProcessDir, 'ofsl_process.dll');
  const processImportLib = resolve(nativeProcessDir, 'ofsl_process.lib');
  const processSdkStaticLib = resolve(nativeProcessDir, 'ofsl_process_cpp_sdk_static.lib');

  assert.equal(existsSync(processDll), true, `缺少已构建 ofsl_process.dll：${processDll}`);
  assert.equal(existsSync(processImportLib), true, `缺少已构建 ofsl_process.lib：${processImportLib}`);
  assert.equal(existsSync(processSdkStaticLib), true, `缺少已构建 ofsl_process_cpp_sdk_static.lib：${processSdkStaticLib}`);
  assert.equal(existsSync(resolve(genSdkIncludeDir, 'Process.hpp')), true, `缺少生成的 Process.hpp：${genSdkIncludeDir}`);

  mkdirSync(tempBase, { recursive: true });
  const workDir = mkdtempSync(join(tempBase, 'process-controlled-win-'));
  writeText(join(workDir, 'README.md'), '归属：Plan0001 P3.1 process Windows Native 实测临时目录，测试结束自动清理。\n');
  copyFileSync(processDll, join(workDir, 'ofsl_process.dll'));
  const exePath = join(workDir, 'process_controlled_windows_test.exe');
  const tools = resolveNativeTools();

  const compileResult = runMsvcCompile({
    vcvars: tools.vcvars,
    cwd: workDir,
    sources: [testSource],
    includeDirectories: [
      genSdkIncludeDir,
      resolve(repoRoot, 'cpp/c_api'),
      resolve(repoRoot, 'cpp/runtime'),
    ],
    output: exePath,
    linkLibraries: [processSdkStaticLib, processImportLib],
    label: 'Plan0001 P3.1 process Windows Native 实测编译',
    temporaryDirectory: workDir,
  });
  assert.equal(compileResult.status, 0, compileResult.stderr || compileResult.stdout);

  compiledHarness = { workDir, exePath };
  return compiledHarness;
}

function runNativeCase(caseName, extraArgs = []) {
  const { workDir, exePath } = ensureNativeTestHarness();
  const systemRoot = process.env.SystemRoot || 'C:\\Windows';
  const cmdExe = join(systemRoot, 'System32\\cmd.exe');
  const psExe = join(systemRoot, 'System32\\WindowsPowerShell\\v1.0\\powershell.exe');
  const res = runCommandResult(
    exePath,
    [process.execPath, repoRoot, cmdExe, psExe, caseName, ...extraArgs],
    {
      cwd: workDir,
      timeout: 60_000,
      windowsHide: true,
      env: { ...process.env, OFSL_PARENT_SECRET: 'topsecret_parent_do_not_leak' },
    },
  );
  assert.equal(res.error, undefined, res.error?.message);
  assert.equal(res.status, 0, `case=${caseName} 失败:\nstdout=${res.stdout}\nstderr=${res.stderr}`);
  assert.match(res.stdout, new RegExp(`PROCESS_CONTROLLED_WINDOWS_OK:${caseName}`, 'u'));
}

test.after(() => {
  if (compiledHarness?.workDir) {
    rmSync(compiledHarness.workDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 });
  }
});

test('process：C ABI 符号与头文件去重核验（ofsn_managed_process_info 与零信任边界）', () => {
  const header = readFileSync(join(repoRoot, 'cpp/c_api/ofsn_process.h'), 'utf8');
  assert.match(header, /\bofsn_managed_process_info\b/u, '必须使用 ofsn_managed_process_info 消除与 platform 的符号冲突');
  assert.doesNotMatch(header, /\bofsn_process_info\b/u, '不得再存在冲突符号 ofsn_process_info');
  assert.doesNotMatch(header, /\bofsn_signal_watch_/u, '不得再存在重复的 SignalWatch C API');
  assert.doesNotMatch(header, /\bofsn_private_path_verify\b/u, '不得再存在越界私有路径核验 C API');
  assert.match(header, /\bofsn_process_create_operation_t\b/u, 'spawn 必须为异步 operation C ABI');
});

test('process：受控异步 SpawnRequest、显式环境与默认禁止继承父环境变量', { skip: process.platform !== 'win32' }, () => {
  runNativeCase('spawn_env_isolation');
});

test('process：参数含空格、引号、反斜杠、换行（\\n/\\r/\\t）与环境变量原样往返', { skip: process.platform !== 'win32' }, () => {
  runNativeCase('special_args_roundtrip');
});

test('process：拒绝 shell/脚本宿主/非法路径/危险环境变量/NUL与控制字符/未授权调用', { skip: process.platform !== 'win32' }, () => {
  runNativeCase('reject_invalid_and_unauthorized');
});

test('process：拒绝 SpawnRequest 未知字段、超 canonical_input_max_bytes (524288) 与超 Windows 32767 命令行上限', { skip: process.platform !== 'win32' }, () => {
  runNativeCase('reject_unknown_fields_and_budgets');
});

test('process：Job Object 进程树清理（stop/kill/dispose 均彻底终止子进程与孙子进程）', { skip: process.platform !== 'win32' }, () => {
  runNativeCase('job_object_tree_cleanup');
});

test('process：输出上限截断、probe 不存在 PID 与 ownerCleanup 全量清理', { skip: process.platform !== 'win32' }, () => {
  runNativeCase('output_limit_probe_and_owner_cleanup');
});

test('process：并发 wait(5000) 与 ownerCleanup 竞态下无 UAF 且快速退出', { skip: process.platform !== 'win32' }, () => {
  runNativeCase('concurrent_wait_and_owner_cleanup');
});

test('process：拒绝经目录 Junction 与文件符号链接的重解析点可执行路径', { skip: process.platform !== 'win32' }, (context) => {
  const { workDir, exePath } = ensureNativeTestHarness();
  const realDir = join(workDir, 'reparse-real');
  const junctionDir = join(workDir, 'reparse-junction');
  const realBin = join(realDir, 'probe_bin.exe');
  const fileLink = join(workDir, 'probe_symlink.exe');
  mkdirSync(realDir, { recursive: true });
  copyFileSync(exePath, realBin);
  symlinkSync(realDir, junctionDir, 'junction');
  context.after(() => {
    try { unlinkSync(fileLink); } catch {}
    try { rmdirSync(junctionDir); } catch {}
  });
  runNativeCase('reject_reparse_point', [join(junctionDir, 'probe_bin.exe')]);

  let fileSymlinkCreated = false;
  try {
    symlinkSync(realBin, fileLink, 'file');
    fileSymlinkCreated = true;
  } catch (err) {
    if (err?.code !== 'EPERM') throw err;
  }
  if (fileSymlinkCreated) {
    runNativeCase('reject_reparse_point', [fileLink]);
  } else {
    context.diagnostic('当前 Windows 账户未启用文件符号链接权限（EPERM），已通过目录 Junction 实测 FILE_ATTRIBUTE_REPARSE_POINT 拦截。');
  }
});

test('process：Web web=unsupported 负向 tsc 编译期显式报错', (context) => {
  assert.match(ts.version, /^5\.9\./u, `必须锁定受管 TypeScript 5.9.x（实际：${ts.version}）`);

  mkdirSync(tempBase, { recursive: true });
  const workspace = mkdtempSync(join(tempBase, 'process-controlled-web-tsc-'));
  writeText(join(workspace, 'README.md'), '归属：Plan0001 P3.1 process Web 负向 tsc 校验临时目录，测试结束自动清理。\n');
  context.after(() => rmSync(workspace, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 }));

  const genOut = join(workspace, 'gen-out');
  const genRoot = join(genOut, 'gen');
  const genResult = runGenerator({
    moduleName: 'process',
    outputRoot: genOut,
    generatedRoot: genRoot,
    outputTarget: 'web',
  });
  assert.deepEqual(genResult.failures, [], `process web 生成失败: ${genResult.failures.join('; ')}`);

  const nodeModules = join(workspace, 'node_modules');
  const runtimeDst = join(nodeModules, '@openfsn/ofsl-runtime');
  mkdirSync(runtimeDst, { recursive: true });
  cpSync(join(repoRoot, 'packages/ofsl-runtime/package.json'), join(runtimeDst, 'package.json'));
  cpSync(join(repoRoot, 'packages/ofsl-runtime/dist'), join(runtimeDst, 'dist'), { recursive: true });

  const pkgRoot = join(nodeModules, '@openfsn/ofsl-process');
  const tsDir = join(pkgRoot, 'ts');
  const jsDir = join(pkgRoot, 'js');
  const defaultTypesDir = join(pkgRoot, 'types/default');
  const webTypesDir = join(pkgRoot, 'types/web');
  mkdirSync(tsDir, { recursive: true });
  mkdirSync(jsDir, { recursive: true });
  mkdirSync(defaultTypesDir, { recursive: true });
  cpSync(join(genRoot, 'ts/process'), tsDir, { recursive: true });

  const batch = createTypeScriptCompilationBatch({ typescriptApi: ts });
  compileTypeScriptProject({
    tsconfigPath: join(tsDir, 'tsconfig.json'),
    typescriptApi: ts,
    compilationBatch: batch,
    compilerOptions: { rootDir: tsDir, outDir: jsDir, declarationDir: defaultTypesDir },
  });

  const processIdl = JSON.parse(readFileSync(join(repoRoot, 'ofsl/idl/process/process.json'), 'utf8'));
  const projection = projectWebDeclarationTree({
    defaultTypesDir,
    webTypesDir,
    unitIdls: [processIdl],
    rootUnit: 'process',
  });
  assert.ok(projection.transformedFiles >= 2, `process web 投影文件数不足: ${projection.transformedFiles}`);

  const makeEntry = (stem) => ({
    'ofsl-web': { types: `./types/web/${stem}.d.ts`, default: `./js/${stem}.js` },
    browser: { types: `./types/web/${stem}.d.ts`, default: `./js/${stem}.js` },
    'openfsn-src': `./ts/${stem}.ts`,
    default: { types: `./types/default/${stem}.d.ts`, default: `./js/${stem}.js` },
  });
  writeText(
    join(pkgRoot, 'package.json'),
    JSON.stringify({
      name: '@openfsn/ofsl-process',
      version: processIdl.idlVersion ?? '2.15.0',
      type: 'module',
      exports: {
        '.': makeEntry('Process'),
        './ProcessTypes': makeEntry('ProcessTypes'),
        './package.json': './package.json',
      },
    }, null, 2) + '\n',
  );

  const consumerFile = join(workspace, 'consumer-web.ts');
  writeText(consumerFile, [
    "import type { OfslContext } from '@openfsn/ofsl-runtime';",
    "import { ProcessHandle, ProcessProbe } from '@openfsn/ofsl-process';",
    '',
    'export async function badWeb(ctx: OfslContext) {',
    '  await ProcessHandle.spawn(ctx, {',
    "    executable: '/bin/echo',",
    "    args: ['hello'],",
    '    env: {},',
    '    workingDirectory: null,',
    '    outputLimitBytes: 1024,',
    '  });',
    '  await ProcessProbe.probe(ctx, 1);',
    '}',
    '',
  ].join('\n'));

  const runTsc = (customConditions) => {
    const options = {
      target: ts.ScriptTarget.ES2022,
      lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts'],
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      types: [],
      customConditions,
    };
    const host = ts.createCompilerHost(options);
    const program = ts.createProgram([consumerFile], options, host);
    return ts.getPreEmitDiagnostics(program);
  };

  for (const condition of ['ofsl-web', 'browser']) {
    const diagnostics = runTsc([condition]);
    const ts2684 = diagnostics.filter((d) => d.code === 2684);
    const formatted = diagnostics.map((d) => `TS${d.code}: ${ts.flattenDiagnosticMessageText(d.messageText, '\n')}`).join('\n');
    assert.equal(ts2684.length, 2, `${condition} 下 2 处 Process unsupported 调用必须触发 TS2684:\n${formatted}`);
    assert.equal(diagnostics.length, 2, `${condition} 下不得出现 TS2684 之外的类型错误:\n${formatted}`);
    for (const d of ts2684) {
      const msg = ts.flattenDiagnosticMessageText(d.messageText, '\n');
      assert.ok(msg.includes('浏览器无法创建本地子进程'), `负向诊断缺少 webReason: ${msg}`);
    }
  }

  for (const conditions of [[], ['openfsn-src']]) {
    const label = conditions.length === 0 ? 'default' : conditions[0];
    const diagnostics = runTsc(conditions);
    assert.equal(diagnostics.length, 0, `${label} 条件下必须 0 错误编译通过`);
  }
});
