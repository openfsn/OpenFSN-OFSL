import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PackageCatalogError, readPackageCatalog } from '../../../examples/ofstd-v2/shared/packageCatalog.mjs';
import { resolveProjectNpmCacheEnvironment } from '../../sdk/sdk-packages.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const tempRoot = resolve(root, 'temp/examples/ofstd-v2');
const tscPath = resolve(root, 'node_modules/typescript/bin/tsc');

class ConsumerPrerequisiteError extends Error {}

function assertInside(base, target, label) {
  if (!existsSync(base) || !existsSync(target)) throw new ConsumerPrerequisiteError(`${label} 路径不存在`);
  const pathFromBase = relative(realpathSync(base), realpathSync(target));
  if (pathFromBase.startsWith('..') || pathFromBase.includes(':')) throw new ConsumerPrerequisiteError(`${label} 越过隔离目录`);
}

function run(command, args, cwd, environment = process.env) {
  return spawnSync(command, args, { cwd, env: environment, encoding: 'utf8', windowsHide: true, shell: false, maxBuffer: 8 * 1024 * 1024 });
}

function installArtifacts(rows, runRoot) {
  const artifacts = rows.map((row) => row.artifact);
  if (artifacts.some((artifact) => !existsSync(artifact))) throw new ConsumerPrerequisiteError('正式 TypeScript artifact 不完整');
  const invocation = process.platform === 'win32'
    ? { command: process.env.ComSpec ?? 'cmd.exe', args: ['/d', '/s', '/c', 'npm.cmd', 'install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', '--prefix', runRoot, ...artifacts] }
    : { command: 'npm', args: ['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', '--prefix', runRoot, ...artifacts] };
  const result = run(invocation.command, invocation.args, runRoot, resolveProjectNpmCacheEnvironment());
  if (result.error || result.status !== 0) throw new ConsumerPrerequisiteError(`正式 artifact 离线安装失败：${result.stderr || result.stdout || result.error?.message || ''}`);
}

function wasmFile(row) { return row.unit === 'foundation' ? 'foundation.wasm' : `${row.unit}.wasm`; }
function wasmGlue(row) { return row.unit === 'foundation' ? 'foundation.wasm.js' : `${row.unit}.wasm.js`; }

function recordReceipt(row, runRoot) {
  const packageRoot = resolve(runRoot, 'node_modules', ...row.packageName.split('/'));
  const entry = createRequire(resolve(runRoot, 'package.json')).resolve(row.packageName);
  const glue = resolve(packageRoot, wasmGlue(row));
  const binary = resolve(packageRoot, wasmFile(row));
  for (const [path, label] of [[entry, 'public entry'], [glue, 'WASM glue'], [binary, 'WASM binary']]) assertInside(runRoot, path, `${row.packageName} ${label}`);
  const receipt = { schemaVersion: 2, package: { name: row.packageName, unit: row.unit, artifact: row.artifact }, moduleResolution: { entry }, wasm: { glue, binary, sha256: createHash('sha256').update(readFileSync(binary)).digest('hex') } };
  writeFileSync(resolve(runRoot, 'consumer-receipt.json'), `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
  return receipt;
}

function createRunRoot(row) {
  const headResult = run('git', ['rev-parse', '--short', 'HEAD'], root);
  const head = (headResult.stdout ?? '').trim().replace(/[^0-9A-Za-z._-]/gu, '') || 'unknown';
  const runRoot = resolve(tempRoot, `run-${head}-${Date.now()}-${process.pid}`, 'typescript', row.shortName);
  mkdirSync(runRoot, { recursive: true });
  cpSync(resolve(row.packageDirectory, 'typescript'), resolve(runRoot, 'typescript'), { recursive: true });
  return runRoot;
}

function buildOne(catalog, row, shouldRun) {
  const runRoot = createRunRoot(row);
  installArtifacts([catalog.runtime, row], runRoot);
  const typecheck = run(process.execPath, [tscPath, '-p', resolve(runRoot, 'typescript/tsconfig.json')], runRoot);
  if (typecheck.error || typecheck.status !== 0) throw new Error(`${row.packageName} TypeScript 构建失败：${typecheck.stderr || typecheck.stdout || typecheck.error?.message || ''}`);
  const packageRoot = resolve(runRoot, 'node_modules', ...row.packageName.split('/'));
  const wasmPath = resolve(packageRoot, wasmGlue(row));
  const launcher = resolve(runRoot, 'run-case.mjs');
  writeFileSync(launcher, `import { pathToFileURL } from 'node:url';\nconst module = await import('./typescript/build/case.js');\nconst result = await module.runCase(pathToFileURL(process.argv[2]));\nconsole.log(JSON.stringify(result));\n`, 'utf8');
  const receipt = recordReceipt(row, runRoot);
  const result = shouldRun ? run(process.execPath, [launcher, wasmPath], runRoot) : { status: 0, stdout: '', stderr: '' };
  if (result.error || result.status !== 0) throw new Error(`${row.packageName} 示例运行失败：${result.stderr || result.stdout || result.error?.message || ''}`);
  return { package: row.packageName, unit: row.unit, runRoot, receipt, result: result.stdout.trim() ? JSON.parse(result.stdout.trim().split(/\r?\n/).at(-1)) : null };
}

function selectRows(catalog, args) {
  if (args.includes('--all')) return catalog.units;
  const index = args.indexOf('--package');
  if (index >= 0 && args[index + 1]) {
    const requested = args[index + 1];
    const row = catalog.units.find((candidate) => candidate.packageName === requested || candidate.shortName === requested || candidate.unit === requested);
    if (!row) throw new ConsumerPrerequisiteError(`未知 package：${requested}`);
    return [row];
  }
  return catalog.units;
}

function readCaseDefinition(row) {
  const source = readFileSync(resolve(row.packageDirectory, 'typescript/src/case.ts'), 'utf8');
  const caseId = source.match(/const CASE_ID\s*=\s*'([^']+)'/u)?.[1];
  const title = source.match(/const SUMMARY\s*=\s*'([^']+)'/u)?.[1]
    ?? source.match(/summary:\s*'([^']+)'/u)?.[1]
    ?? row.surface
    ?? row.unit;
  if (!caseId) throw new ConsumerPrerequisiteError(`缺少 ${row.unit} case 定义`);
  return { caseId, unit: row.unit, title };
}

export function prepareConsumer(args = process.argv.slice(2)) {
  if (!existsSync(tscPath)) throw new ConsumerPrerequisiteError(`缺少根 TypeScript compiler：${tscPath}`);
  let catalog;
  try { catalog = readPackageCatalog(root); } catch (error) { throw error instanceof PackageCatalogError ? new ConsumerPrerequisiteError(error.message) : error; }
  return { catalog, rows: selectRows(catalog, args) };
}

export function buildConsumers(args = process.argv.slice(2), shouldRun = args.includes('--run')) {
  const prepared = prepareConsumer(args);
  const results = prepared.rows.map((row) => buildOne(prepared.catalog, row, shouldRun));
  return { ...prepared, results };
}

export function main(args = process.argv.slice(2)) {
  if (args.includes('--list-json')) {
    try { process.stdout.write(`${JSON.stringify({ cases: prepareConsumer(args).rows.map(readCaseDefinition) })}\n`); return 0; }
    catch (error) { process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`); return 3; }
  }
  try {
    const output = buildConsumers(args, args.includes('--run'));
    process.stdout.write(`${JSON.stringify({ packages: output.results.map(({ package: name, unit, runRoot, result }) => ({ name, unit, runRoot, result })) })}\n`);
    return 0;
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return error instanceof ConsumerPrerequisiteError ? 3 : 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main();
