// @aiep ofsl-runtime-authorization-system-development-plan#feature/host
import { lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runNativeFixture } from '../../../scripts/native/run-with-vcvars.mjs';
import { runCommandResult } from '../../framework/run-command.mjs';
import { resolveEmscriptenToolchain } from '../../../scripts/cmake/resolve-cmake-tools.mjs';
import { mkRepoTempDirIn } from '../../framework/temp-root.mjs';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
export function filesystemTestRoot() {
  return resolve(root, process.env.OFSL_FILESYSTEM_TEST_DIRECTORY ?? 'temp/tests/filesystem');
}
export function filesystemTestDataRoot(name, evidence) {
const configuredData = process.env.OFSL_FILESYSTEM_TEST_DATA_DIRECTORY;
let dataRoot = resolve(evidence, 'root');
if (configuredData) {
  const parent = resolve(configuredData);
  const temp = realpathSync(resolve(root, 'temp'));
  const actual = realpathSync(parent);
  const child = relative(temp, actual);
  if (!child || child === '..' || child.startsWith('..' + sep) || isAbsolute(child) || lstatSync(parent).isSymbolicLink()) {
    throw new Error('真实测试数据根必须位于本仓 temp 内且不能是链接');
  }
  dataRoot = resolve(actual, name);
}
return dataRoot;
}
export function fixtureRunnerIdentity() {
let identity;
if (process.platform === 'win32') {
const identityResult = runCommandResult('powershell.exe', ['-NoProfile', '-Command',
  `$item = Get-Process -Id ${process.pid}; @{ ProcessId = $item.Id; ParentProcessId = ${process.ppid}; CreationDate = $item.StartTime.ToUniversalTime().ToString('o') } | ConvertTo-Json -Compress`],
{ cwd: root, timeout: 30000, windowsHide: true });
identity = identityResult.status === 0 && identityResult.stdout.trim() ? JSON.parse(identityResult.stdout)
  : {ProcessId:process.pid,ParentProcessId:process.ppid,CreationDate:null,error:identityResult.stderr};
} else if (process.platform === 'linux') {
  const stat = readFileSync('/proc/self/stat', 'utf8');
  const fields = stat.slice(stat.lastIndexOf(')') + 2).trim().split(/\s+/u);
  if (!/^\d+$/u.test(fields[19] ?? '')) throw new Error('无法确认Linux测试进程身份');
  identity = { ProcessId: process.pid, ParentProcessId: process.ppid, StartTicks: fields[19] };
} else throw new Error('该Native测试平台尚未准入');
return identity;
}
export function inspectFixtureChildren(known) {
let remaining, remainingCheckStatus;
if (process.platform === 'win32') {
const query = runCommandResult('powershell.exe', ['-NoProfile','-Command',
  `@(Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and ($_.ParentProcessId -eq ${process.pid}${known.map(pid => ` -or $_.ParentProcessId -eq ${pid} -or $_.ProcessId -eq ${pid}`).join('')}) } | Select-Object ProcessId,ParentProcessId,CreationDate) | ConvertTo-Json -Compress`],
{cwd:root,timeout:30000,windowsHide:true});
remaining = query.status === 0 ? (query.stdout.trim() ? [].concat(JSON.parse(query.stdout)) : []) : null;
remainingCheckStatus = query.status;
} else {
  const groups = known.filter((pid) => Number.isSafeInteger(pid) && pid > 1);
  if (groups.length !== known.length || groups.length === 0) {
    remaining = null;
    remainingCheckStatus = 1;
  } else {
    const query = runCommandResult('ps', ['-e', '-o', 'pid=,ppid=,pgid=,stat='],
      { cwd: root, timeout: 30000, windowsHide: true });
    remainingCheckStatus = query.status;
    remaining = query.status === 0 ? query.stdout.trim().split('\n').filter(Boolean).map((line) => {
      const [pid, ppid, pgid, state] = line.trim().split(/\s+/u);
      return { ProcessId: Number(pid), ParentProcessId: Number(ppid), ProcessGroupId: Number(pgid), State: state };
    }).filter((item) => item.ProcessId !== query.pid && !item.State.startsWith('Z')
      && (item.ParentProcessId === process.pid || groups.includes(item.ParentProcessId)
        || groups.includes(item.ProcessId) || groups.includes(item.ProcessGroupId))) : null;
  }
}
return { remaining, remainingCheckStatus };
}
export function runTrustedProvider(target = 'native', phase = 'verification', options = {}) {
if (!['native','wasm'].includes(target)) throw new Error('未知Provider测试target');
if (!/^[a-z0-9_-]+$/u.test(phase)) throw new Error('非法测试阶段名');
const parent = resolve(options.temporaryRoot ?? filesystemTestRoot(), `${target}-${phase}`);
const evidence = mkRepoTempDirIn(root, parent, 'run');
writeFileSync(resolve(evidence, 'README.md'), '本轮真实Provider定向测试；保留日志，构建与合成文件由本测试所有。不是隔离、浏览器公开消费或release验收。\n');
const runtimeSources = ['ofsn_runtime.cpp','ofsn_context.cpp','ofsn_authority.cpp',
  'ofsn_authority_tokens.cpp','ofsn_authority_operations.cpp','ofsn_authority_database.cpp',
  ...(options.omitDefaultPolicySource ? [] : ['ofsn_policy.cpp']),
  'ofsn_policy_database.cpp','ofsn_policy_model.cpp','ofsn_platform_policy.cpp']
  .map(name => `cpp/runtime/${name}`);
const sources = [...new Set([options.fixtureSource ?? 'tests/filesystem/native/trustedProvider.cpp', 'cpp/pal/filesystem/filesystem_provider.cpp',
  'cpp/pal/filesystem/filesystem_provider_linux.cpp','cpp/pal/filesystem/filesystem_provider_macos.cpp','cpp/pal/filesystem/filesystem_provider_windows.cpp','cpp/pal/filesystem/filesystem_provider_wasm.cpp',
  'cpp/runtime/ofsn_runtime.cpp','cpp/runtime/ofsn_policy_host.cpp','cpp/runtime/ofsn_policy_json.cpp',
  'cpp/runtime/ofsn_platform_policy.cpp', ...runtimeSources,
  ...(options.extraSources ?? [])].map(path => resolve(root, path)))];
const includes = [...(options.includeDirectories ?? []), root, resolve(root,'cpp/runtime'),resolve(root,'cpp/c_api')];
const identity = fixtureRunnerIdentity();
let result;
const dataRoot = filesystemTestDataRoot(target + '-' + phase, evidence);
const unsupportedRoot = process.platform === 'linux' && !options.fixtureSource
  ? process.env.OFSL_FILESYSTEM_TEST_UNSUPPORTED_ROOT : null;
const fixtureArgs = unsupportedRoot ? [resolve(unsupportedRoot)] : (options.runArguments ?? []);
if (target === 'native') result = runNativeFixture({ cwd: evidence, sources, includeDirectories: includes,
  systemIncludeDirectories: options.systemIncludeDirectories ?? [],
  output: resolve(evidence, 'provider.exe'), runArguments: [dataRoot, ...fixtureArgs],
  linkLibraries: options.linkLibraries ?? [], compileTimeout: options.compileTimeout ?? 60000, label: '真实Provider Native' });
else {
  const tools = resolveEmscriptenToolchain();
  const output = resolve(evidence, 'provider.cjs');
  const args = ['-std=c++20','-Wall','-Wextra','-Werror','-fexceptions',...sources,...includes.flatMap(path => ['-I',path]),
    '-sENVIRONMENT=node','-sEXIT_RUNTIME=1','-sALLOW_MEMORY_GROWTH=1','-sWASM_ASYNC_COMPILATION=0','-o',output];
  const batch = resolve(evidence, 'compile.cmd');
  writeFileSync(batch, ['@echo off',`call "${tools.emxx}" ${args.map(value => `"${value.replaceAll('"','""')}"`).join(' ')}`,'exit /b %errorlevel%',''].join('\r\n'));
  const compile = runCommandResult('cmd.exe', ['/d','/s','/c',batch], { cwd: evidence,
    env: {...tools.env,TEMP:evidence,TMP:evidence,EMCC_TEMP_DIR:evidence},timeout:120000,windowsHide:true,managedTree:true });
  result = { compile, run: compile.status === 0 ? runCommandResult(process.execPath,[output], {cwd:evidence,timeout:30000,windowsHide:true}) : null };
}
const known = [result.compile.pid, result.run?.pid].filter(Number.isInteger);
const { remaining, remainingCheckStatus } = inspectFixtureChildren(known);
const record = { target, phase, identity, evidence, finishedAt:new Date().toISOString(), remaining,
  remainingCheckStatus, ...result };
writeFileSync(resolve(evidence,'result.json'),`${JSON.stringify(record,null,2)}\n`);
return record;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const record = runTrustedProvider(process.argv[2],process.argv[3]);
  process.stdout.write(`${JSON.stringify(record)}\n`);
  process.exitCode = record.compile.status === 0 ? (record.run?.status ?? 2) : 2;
  if (record.remainingCheckStatus !== 0 || record.remaining?.length !== 0) process.exitCode = 2;
}
