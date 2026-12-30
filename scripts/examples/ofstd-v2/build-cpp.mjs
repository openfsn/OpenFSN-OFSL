import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertProfileManifestSelection, resolveProfiles } from '../../build/build-active-profiles.mjs';
import { findOfslPackage, loadOfslPackagePlan } from '../../lib/ofsl-package-plan-loader.mjs';
import { resolveOfslOutputLayoutBinding } from '../../lib/ofsl-output-layout.mjs';
import { buildNativeLibraryConsumerPlan, nativeConsumerArtifactPath } from '../../native/native-library-consumer-plan.mjs';
import { assertNativeClosureFile } from '../../native/native-static-link-closure.mjs';

const root = path.resolve(import.meta.dirname, '../../..');
const tempRoot = path.join(root, 'temp', 'examples', 'ofstd-v2');
const knownVcvars = [
  'C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\VC\\Auxiliary\\Build\\vcvars64.bat',
  'C:\\Program Files\\Microsoft Visual Studio\\2022\\Professional\\VC\\Auxiliary\\Build\\vcvars64.bat',
];
const knownVswhere = [
  'C:\\Program Files (x86)\\Microsoft Visual Studio\\Installer\\vswhere.exe',
  'C:\\Program Files\\Microsoft Visual Studio\\Installer\\vswhere.exe',
];

class ConsumerPrerequisiteError extends Error {}

function runId() {
  try { return execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], { cwd: root, encoding: 'utf8', windowsHide: true }).trim(); }
  catch { return 'unknown'; }
}

function run(command, args, cwd = root, options = {}) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', windowsHide: true, shell: false, windowsVerbatimArguments: options.windowsVerbatimArguments ?? false, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 12 * 1024 * 1024 });
  return { status: result.status, stdout: result.stdout || '', stderr: result.stderr || '', error: result.error ? String(result.error.message) : null };
}

function quote(value) { return `"${String(value)}"`; }

function discoverVcvars() {
  for (const candidate of knownVcvars) if (existsSync(candidate)) return candidate;
  for (const candidate of knownVswhere) {
    if (!existsSync(candidate)) continue;
    const result = run(candidate, ['-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath']);
    const installation = result.stdout.trim().split(/\r?\n/).find(Boolean);
    if (!installation) continue;
    const vcvars = path.join(installation, 'VC', 'Auxiliary', 'Build', 'vcvars64.bat');
    if (existsSync(vcvars)) return vcvars;
  }
  return null;
}

function runWithVcvars(vcvars, command, args, cwd) {
  const line = ['call', quote(vcvars), '&&', quote(command), ...args.map(quote)].join(' ');
  return run('cmd.exe', ['/d', '/c', line], cwd, { windowsVerbatimArguments: true });
}

export function copySdk(row, sdkRoot, { sourceRoot = root, deliveryRoot, packagePlan, staticLinkClosure } = {}) {
  const source = path.join(deliveryRoot ?? resolveDefaultSdkRoot(sourceRoot), 'modules', row.unit, 'cpp');
  const consumer = buildNativeLibraryConsumerPlan({ unit: row.unit, rootDir: sourceRoot, packagePlan, platform: 'win32', arch: 'x64',
    scopeRoot: source, staticLinkClosure });
  const target = path.join(sdkRoot, 'modules', row.unit, 'cpp');
  const includeSource = path.join(source, 'include');
  if (!existsSync(includeSource)) throw new ConsumerPrerequisiteError(`缺少 ${row.unit} 的 public headers`);
  cpSync(includeSource, path.join(target, 'include'), { recursive: true });
  for (const artifact of consumer.artifacts) {
    const sourcePath = nativeConsumerArtifactPath(source, artifact);
    if (!existsSync(sourcePath) || !lstatSync(sourcePath).isFile()) throw new ConsumerPrerequisiteError(`缺少预编译库：${sourcePath}`);
    const destination = nativeConsumerArtifactPath(target, artifact);
    mkdirSync(path.dirname(destination), { recursive: true });
    cpSync(sourcePath, destination);
  }
  return { library: consumer.library, linkage: consumer.linkage,
    linkLibrary: nativeConsumerArtifactPath(target, consumer.linkArtifact),
    dependencies: [...consumer.dependencyArtifacts.map((artifact) => nativeConsumerArtifactPath(target, artifact)), ...consumer.systemLibraries],
    runtimeLibrary: consumer.runtimeArtifact ? nativeConsumerArtifactPath(target, consumer.runtimeArtifact) : null };
}

function sourceHits(trace) {
  return trace.split(/\r?\n/).filter((line) => /[\\/]cpp[\\/](?:core|c_api)[\\/]|[\\/]dist[\\/].*[\\/]cpp[\\/]src[\\/]/i.test(line));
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
  const source = path.join(row.packageDirectory, 'cpp', 'src', 'main.cpp');
  const text = existsSync(source) ? readFileSync(source, 'utf8') : '';
  const match = text.match(/printCaseList\("([^"]+)",\s*"([^"]+)",\s*"([^"]+)"\)/u);
  if (!match) throw new ConsumerPrerequisiteError(`缺少 ${row.unit} C++ case 定义`);
  return { caseId: match[1], unit: match[2], title: match[3] };
}

export function listCaseDefinitions(args = process.argv.slice(2)) {
  return selectRows(readNativeCatalog(loadOfslPackagePlan({ rootDir: root })), args).map(readCaseDefinition);
}

function buildOne(row, vcvars, packagePlan, options = {}) {
  const runDirectory = path.join(options.runRoot ?? tempRoot, `run-${runId()}-${Date.now()}-${process.pid}`, 'cpp', row.shortName);
  const sdkRoot = path.join(runDirectory, 'sdk');
  const buildRoot = path.join(runDirectory, 'build');
  const outputRoot = path.join(runDirectory, 'out');
  const tracePath = path.join(runDirectory, 'compile-link.trace.txt');
  const dependencyTracePath = path.join(runDirectory, 'dependency-trace.json');
  const executable = path.join(outputRoot, `OFSTD.CPP.${row.unit}.Example.exe`);
  mkdirSync(buildRoot, { recursive: true }); mkdirSync(outputRoot, { recursive: true });
  const evidence = { runDirectory, sdkRoot, buildRoot, outputRoot, executable, package: row.packageName, unit: row.unit, sourceInputs: [path.join(row.packageDirectory, 'cpp', 'src', 'main.cpp')], implementationSourceHits: [] };
  try {
    if (!vcvars) { evidence.reason = '未发现可用的 VS x64 vcvars64.bat 或 vswhere 安装实例'; writeFileSync(dependencyTracePath, `${JSON.stringify(evidence, null, 2)}\n`); return { ...evidence, dependencyTracePath, tracePath, ok: false }; }
    const native = copySdk(row, sdkRoot, { packagePlan, deliveryRoot: options.deliveryRoot });
    const configure = runWithVcvars(vcvars, 'cmake', ['-S', path.join(row.packageDirectory, 'cpp'), '-B', buildRoot, '-G', 'Ninja', '-DCMAKE_BUILD_TYPE=Release', '-DCMAKE_EXPORT_COMPILE_COMMANDS=ON', `-DOFSTD_SDK_ROOT=${sdkRoot}`,
      `-DSDK_LIBRARY=${native.linkLibrary}`, `-DSDK_NATIVE_DEPENDENCIES=${native.dependencies.join(';')}`], root);
    const build = configure.status === 0 ? runWithVcvars(vcvars, 'cmake', ['--build', buildRoot, '--config', 'Release', '--verbose'], root) : { status: configure.status, stdout: '', stderr: '未执行构建：CMake 配置失败' };
    const trace = `=== CMake configure ===\n${configure.stdout}\n${configure.stderr}\n=== CMake build --verbose ===\n${build.stdout}\n${build.stderr}\n`;
    writeFileSync(tracePath, trace, 'utf8');
    evidence.implementationSourceHits = sourceHits(trace);
    if (configure.status === 0 && build.status === 0) {
      evidence.compileInputs = JSON.parse(readFileSync(path.join(buildRoot, 'compile_commands.json'), 'utf8')).map((entry) => path.resolve(entry.directory, entry.file));
      if (evidence.compileInputs.length !== 1 || evidence.compileInputs[0] !== evidence.sourceInputs[0]) {
        throw new ConsumerPrerequisiteError('消费者编译输入必须只有原示例 main.cpp');
      }
    }
    if (evidence.implementationSourceHits.length > 0) evidence.reason = 'compile/link trace 命中 OFSL 实现源码';
    else if (configure.status !== 0 || build.status !== 0) evidence.reason = 'CMake 配置或链接失败；未加入 OFSL 源码';
    else if (!existsSync(path.join(buildRoot, `OFSTD.CPP.${row.unit}.Example.exe`))) evidence.reason = '构建成功但未找到逐包 EXE';
    else { cpSync(path.join(buildRoot, `OFSTD.CPP.${row.unit}.Example.exe`), executable); if (native.runtimeLibrary) cpSync(native.runtimeLibrary, path.join(outputRoot, path.basename(native.runtimeLibrary))); evidence.ok = true; }
  } catch (error) { evidence.reason = error instanceof Error ? error.message : String(error); }
  writeFileSync(dependencyTracePath, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
  return { ...evidence, dependencyTracePath, tracePath, ok: evidence.ok === true };
}

function resolveDefaultSdkRoot(sourceRoot, args = []) {
  const layout = resolveOfslOutputLayoutBinding({ sourceRoot, args, defaultOutputTarget: 'windows-x64' });
  if (layout.paths.outputTarget !== 'windows-x64') throw new ConsumerPrerequisiteError('C++ 示例必须绑定 windows-x64 SDK');
  return path.join(layout.paths.sdk, 'modules', 'ofstd');
}

function resolveBuildOptions(options = {}, args = []) {
  const runRoot = path.resolve(options.runRoot ?? tempRoot);
  const defaultRoot = options.deliveryRoot === undefined ? resolveDefaultSdkRoot(root, args) : null;
  const deliveryRoot = path.resolve(options.deliveryRoot ?? defaultRoot);
  const historicalRoot = path.join(root, 'dist', 'sdk');
  const within = (parent, target) => { const relative = path.relative(parent, target); return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative)); };
  if (!within(path.join(root, 'temp'), runRoot)) throw new ConsumerPrerequisiteError('runRoot 必须位于本仓 temp/**');
  if (!within(root, deliveryRoot) || (deliveryRoot !== defaultRoot && deliveryRoot !== historicalRoot && !within(path.join(root, 'temp'), deliveryRoot))) {
    throw new ConsumerPrerequisiteError('deliveryRoot 必须是默认 SDK 根或本仓 temp/**');
  }
  for (const directory of [runRoot, deliveryRoot]) {
    for (let current = directory; current !== path.dirname(current); current = path.dirname(current)) {
      if (existsSync(current) && lstatSync(current).isSymbolicLink()) throw new ConsumerPrerequisiteError(`消费者路径不能经过 Junction 或符号链接：${current}`);
    }
  }
  const packagePlan = options.packagePlan ?? loadOfslPackagePlan({ rootDir: root });
  const suiteVersion = JSON.parse(readFileSync(path.join(root, 'openfsn.package.json'), 'utf8')).version;
  if (packagePlan?.suiteVersion !== suiteVersion) throw new ConsumerPrerequisiteError('包计划套件版本与当前 Source 配置不一致');
  findOfslPackage(packagePlan, 'support:runtime');
  return { runRoot, deliveryRoot, packagePlan, requireNativeOnly: options.deliveryRoot !== undefined };
}

function readNativeCatalog(packagePlan) {
  const registry = JSON.parse(readFileSync(path.join(root, 'ofsl/registry/modules.json'), 'utf8'));
  const units = registry.sdkCompositions?.ofstd?.contractUnits;
  if (!Array.isArray(units) || !units.length) throw new ConsumerPrerequisiteError('registry 缺少 OFSTD contractUnits');
  return { root, units: units.map((unit) => {
    const descriptor = findOfslPackage(packagePlan, unit === 'foundation' ? 'composition:ofstd' : `unit:${unit}`);
    const shortName = descriptor.name.split('/').at(-1);
    return { unit, packageName: descriptor.name, shortName, version: descriptor.version,
      packageDirectory: path.join(root, 'examples/ofstd-v2/packages/@openfsn', shortName) };
  }) };
}

function readNativeRow(unit, options) {
  const { deliveryRoot, packagePlan, requireNativeOnly } = options;
  const registry = JSON.parse(readFileSync(path.join(root, 'ofsl/registry/modules.json'), 'utf8'));
  if (!registry.sdkCompositions.ofstd.contractUnits.includes(unit)) throw new ConsumerPrerequisiteError(`不是 OFSTD 契约单元：${unit}`);
  const descriptor = findOfslPackage(packagePlan, unit === 'foundation' ? 'composition:ofstd' : `unit:${unit}`);
  if (!existsSync(path.join(deliveryRoot, 'manifest.json'))) throw new ConsumerPrerequisiteError(`缺少 Native 交付 manifest：${deliveryRoot}`);
  assertNativeClosureFile(deliveryRoot, 'manifest.json');
  const manifest = JSON.parse(readFileSync(path.join(deliveryRoot, 'manifest.json'), 'utf8'));
  const surface = manifest.deliverySurface ?? 'full';
  if (!['full', 'native-cpp'].includes(surface) || (requireNativeOnly && surface !== 'native-cpp')
      || (surface === 'native-cpp' && manifest.releaseVersion !== packagePlan.suiteVersion)
      || (surface === 'full' && manifest.releaseVersion != null && manifest.releaseVersion !== packagePlan.suiteVersion)
      || !manifest.modules?.includes(unit) || !manifest.selection?.modules?.includes(unit) || !Array.isArray(manifest.files)) {
    throw new ConsumerPrerequisiteError(`Native-only 交付 manifest 身份不匹配：${unit}`);
  }
  if (!requireNativeOnly) {
    const [profile] = resolveProfiles(['ofstd'], registry);
    try { assertProfileManifestSelection(manifest, profile); }
    catch (error) { throw new ConsumerPrerequisiteError(error instanceof Error ? error.message : String(error)); }
    try { assertProfileManifestSelection({ selection: { ...manifest.selection, modules: manifest.modules } }, profile); }
    catch { throw new ConsumerPrerequisiteError(`SDK manifest.modules 与 profile 精确集合不一致：${profile.name}`); }
  }
  const scopeRoot = path.join(deliveryRoot, 'modules', unit, 'cpp');
  let native;
  try { native = buildNativeLibraryConsumerPlan({ unit, packagePlan, scopeRoot, platform: 'win32', arch: 'x64' }); }
  catch (error) {
    if (error.code === 'ENOENT') throw new ConsumerPrerequisiteError(`缺少 Native 静态依赖：${unit}`);
    throw error;
  }
  const headers = (directory) => readdirSync(directory).flatMap((name) => {
    const file = path.join(directory, name);
    if (lstatSync(file).isSymbolicLink()) throw new ConsumerPrerequisiteError(`Native-only 头文件拒绝链接：${file}`);
    return lstatSync(file).isDirectory() ? headers(file) : [file];
  });
  if (!existsSync(path.join(scopeRoot, 'include'))) throw new ConsumerPrerequisiteError(`缺少 ${unit} 的 public headers`);
  const required = [...headers(path.join(scopeRoot, 'include')),
    ...native.artifacts.map((artifact) => nativeConsumerArtifactPath(scopeRoot, artifact))];
  if (!required.includes(path.join(scopeRoot, 'include', `${registry.modules[unit].sdkSurface}.hpp`))) throw new ConsumerPrerequisiteError(`Native-only 缺少公开头：${unit}`);
  for (const file of required) {
    const relative = path.relative(deliveryRoot, file).replaceAll('\\', '/');
    if (!existsSync(file)) throw new ConsumerPrerequisiteError(`缺少 Native 交付文件：${relative}`);
    assertNativeClosureFile(deliveryRoot, relative);
    const records = manifest.files.filter((record) => record.path === relative);
    const bytes = readFileSync(file);
    if (records.length !== 1 || records[0].bytes !== bytes.length || records[0].sha256 !== createHash('sha256').update(bytes).digest('hex')) {
      throw new ConsumerPrerequisiteError(`Native-only 交付文件与 manifest 不一致：${relative}`);
    }
  }
  const shortName = descriptor.name.split('/').at(-1);
  return { unit, packageName: descriptor.name, shortName, version: descriptor.version,
    packageDirectory: path.join(root, 'examples/ofstd-v2/packages/@openfsn', shortName) };
}

export function buildNativeConsumer(unit, options = {}) {
  const resolved = resolveBuildOptions(options);
  const row = readNativeRow(unit, resolved);
  return buildOne(row, discoverVcvars(), resolved.packagePlan, resolved);
}

export function buildConsumers(args = process.argv.slice(2), options = {}) {
  const resolved = resolveBuildOptions(options, args);
  const catalog = readNativeCatalog(resolved.packagePlan);
  const selected = selectRows(catalog, args);
  const rows = selected.map((row) => readNativeRow(row.unit, resolved));
  const packagePlan = resolved.packagePlan;
  const vcvars = discoverVcvars();
  if (vcvars) {
    for (const tool of ['cmake', 'ninja']) {
      const preflight = runWithVcvars(vcvars, tool, ['--version'], root);
      if (preflight.status !== 0) throw new ConsumerPrerequisiteError(`找不到可用工具 ${tool}`);
    }
  }
  const results = rows.map((row) => buildOne(row, vcvars, packagePlan, resolved));
  return { catalog, rows, results };
}

export function main(args = process.argv.slice(2)) {
  try {
    const output = buildConsumers(args);
    process.stdout.write(`OFSTD_CPP_BUILD_RESULT=${JSON.stringify({ packages: output.results })}\n`);
    return output.results.every((result) => result.ok) ? 0 : 3;
  } catch (error) { process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`); return error instanceof ConsumerPrerequisiteError ? 3 : 1; }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main();
