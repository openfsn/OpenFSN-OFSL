// 原 CI 的生产身份采集；未知动态读、子工具及 include 不以诊断成功冒充闭包完整。
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { delimiter, dirname, isAbsolute, relative, resolve } from 'node:path';
import { captureCiFileIdentities, listCiOutputFiles } from './ofsl-ci-evidence.mjs';
import { caseIdsForFinalRerunScope, caseIdsForDevelopmentStage } from '../../tests/migration/v2/caseAllocationModel.mjs';

const sha = (value) => createHash('sha256').update(value).digest('hex');
const slash = (value) => value.replaceAll('\\', '/');
const stable = (value) => JSON.stringify(sort(value));
const sort = (value) => Array.isArray(value) ? value.map(sort) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, sort(value[key])])) : value;
const syntaxAnalysisCache = new Map();
const SYNTAX_ANALYSIS_CACHE_LIMIT = 2048;

export function createCiIdentityCapture({ sourceRoot, profile, stages, environment = process.env, layout } = {}) {
  const root = realpathSync(resolve(sourceRoot));
  if (!Array.isArray(stages)) throw new TypeError('CI 身份采集需要原 owner 的 stages');
  const definitions = new Map(stages.map((stage) => [typeof stage === 'string' ? stage : stage.name, stage]));
  const toolCache = new Map();
  const toolDigest = (file) => {
    const stat = lstatSync(file, { bigint: true });
    const key = [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':');
    const previous = toolCache.get(file);
    if (previous?.key === key) return previous.digest;
    const digest = sha(readFileSync(file));
    toolCache.set(file, { key, digest });
    return digest;
  };
  if (definitions.size !== stages.length) throw new Error('CI 身份 stage 名称重复');
  const captureIdentity = (stage, phase = 'before') => {
    if (!['before', 'after'].includes(phase)) throw new Error('CI 身份采集 phase 无效');
    if (!definitions.has(stage.name)) throw new Error(`CI 身份 stage 未归属原执行集合：${stage.name}`);
    const definition = definitions.get(stage.name);
    const facts = stageEntryFiles(root, definition);
    const graph = inspectGraph(root, facts.inputs);
    const owner = managedNodeOwner({ root, stage, definition, graph, toolDigest });
    const configPaths = ['package.json', 'package-lock.json', 'openfsn.package.json',
      'ofsl/registry/modules.json', 'ofsl/registry/sdk-targets.json', 'tsconfig.json']
      .filter((path) => existsSync(resolve(root, path)));
    const files = captureCiFileIdentities({ root, paths: [...new Set([...facts.inputs, ...graph.files, ...owner.paths])] });
    const actualEnvironment = stage.env ?? environment;
    const command = stage.command ?? process.execPath;
    const tools = toolFiles(command, actualEnvironment, stage.cwd ?? root);
    Object.assign(tools.files, owner.tools);
    const npmEnvironment = (name) => {
      const option = (key) => /^npm_config_/iu.test(key)
        ? key.slice('npm_config_'.length).replace(/(?!^)_/gu, '-').toLowerCase() : null;
      const values = Object.entries(actualEnvironment).filter(([key]) => option(key) === option(name))
        .map(([, value]) => value);
      if (new Set(values).size > 1) tools.complete = false;
      return values[0];
    };
    const environmentPrefix = npmEnvironment('npm_config_prefix');
    let prefixBound = false;
    const npmCli = stage.args?.find((arg) => /(?:^|[\\/])npm-cli\.js$/u.test(arg));
    if (npmCli) {
      const npmRoot = realpathSync(resolve(dirname(npmCli), '..'));
      for (const file of regularTree(npmRoot)) tools.files[slash(file)] = toolDigest(file);
      const childNode = toolFiles('node', actualEnvironment, root);
      Object.assign(tools.files, childNode.files);
      tools.complete &&= childNode.complete;
      if (process.platform === 'win32') {
        const shell = actualEnvironment.ComSpec ?? actualEnvironment.COMSPEC;
        if (shell && existsSync(shell)) tools.files[slash(realpathSync(shell))] = sha(readFileSync(shell));
        else tools.complete = false;
      } else tools.complete = false;
      let parseNpmConfig;
      let replaceNpmEnvironment;
      try {
        const npmRequire = createRequire(resolve(npmRoot, 'package.json'));
        const configRequire = createRequire(npmRequire.resolve('@npmcli/config'));
        const ini = configRequire('ini');
        replaceNpmEnvironment = configRequire('./env-replace.js');
        parseNpmConfig = (bytes) => Object.fromEntries(Object.entries(ini.parse(bytes.toString('utf8')))
          .map(([key, value]) => [replaceNpmEnvironment(key, actualEnvironment), value]));
      } catch { tools.complete = false; }
      // npm loadHome 使用 env.HOME || homedir()；缺省值必须在实际 stage 环境下取得。
      let userHome = actualEnvironment.HOME;
      if (!userHome && command === process.execPath && !actualEnvironment.NODE_OPTIONS && !actualEnvironment.NODE_PATH) {
        const home = spawnSync(command, ['--eval', 'process.stdout.write(require("node:os").homedir())'], {
          cwd: stage.cwd ?? root, env: actualEnvironment, encoding: 'utf8', shell: false, windowsHide: true,
          timeout: 2000, maxBuffer: 16384,
        });
        if (home.status === 0 && !home.error) userHome = home.stdout;
      }
      if (!userHome || !isAbsolute(userHome)) tools.complete = false;
      const builtin = resolve(npmRoot, 'npmrc');
      const configuredPrefix = existsSync(builtin) && parseNpmConfig ? parseNpmConfig(readFileSync(builtin)).prefix : null;
      const rawPrefix = String(environmentPrefix ?? configuredPrefix ?? dirname(process.execPath));
      const prefix = replaceNpmEnvironment ? replaceNpmEnvironment(rawPrefix, actualEnvironment).trim() : rawPrefix;
      if (!isAbsolute(prefix) || prefix.includes('${')) tools.complete = false;
      const npmConfigs = [resolve(npmRoot, 'npmrc'), resolve(root, '.npmrc'),
        npmEnvironment('npm_config_userconfig') ?? (userHome ? resolve(userHome, '.npmrc') : null),
        npmEnvironment('npm_config_globalconfig') ?? resolve(prefix, 'etc/npmrc')];
      for (const file of npmConfigs.filter(Boolean)) {
        if (!isAbsolute(file) || file.includes('${')) { tools.complete = false; continue; }
        if (!existsSync(file)) continue;
        const actual = realpathSync(file);
        const bytes = readFileSync(actual);
        tools.files[slash(actual)] = sha(bytes);
        const config = parseNpmConfig?.(bytes);
        if (!config || ['script-shell', 'node-options', 'globalconfig', 'userconfig'].some((key) => Object.hasOwn(config, key))) tools.complete = false;
        if (!environmentPrefix && file !== builtin && Object.hasOwn(config ?? {}, 'prefix')) tools.complete = false;
      }
      // 仅承认原 npm run 入口已采全的 prefix/config/tool 闭包，其他用法仍保守执行。
      prefixBound = tools.complete && isAbsolute(npmCli) && stage.args.length === 3
        && stage.args[0] === npmCli && stage.args[1] === 'run' && stage.args[2] === stage.name;
    }
    if (environmentPrefix && !prefixBound) tools.complete = false;
    if (['NODE_OPTIONS', 'NODE_PATH'].some((name) => actualEnvironment[name])
      || ['npm_config_node_options', 'npm_config_script_shell'].some((name) => npmEnvironment(name))) tools.complete = false;
    const args = stage.args ?? [];
    const commandBound = resolve(stage.cwd ?? root) === root && (typeof definition === 'string'
      ? stage.command === process.execPath && args.length === 3 && /(?:^|[\\/])npm-cli\.js$/u.test(args[0])
        && args[1] === 'run' && args[2] === definition
      : stage.command === definition.command && stable(args) === stable(definition.args ?? []));
    const complete = commandBound && ((facts.complete && graph.complete) || owner.complete);
    const outputRoot = resolve(layout?.paths?.outputBaseRoot ?? root);
    const relocationSafe = complete && (graph.relocationSafe || owner.relocationSafe === true);
    return {
      inputs: { complete, files, ...(complete ? {} : { reason: '原入口含未证明完整的动态输入或子执行',
        incompleteReasons: graph.unknown }) },
      dependencies: { complete, units: owner.units ?? facts.units, profile, relocationSafe,
        owner: owner.complete ? 'original-managed-node-contract' : 'static-import-graph',
        sourceRoot: slash(root), stage: stage.name },
      tools: { complete: complete && tools.complete, files: tools.files },
      config: { complete: true, files: captureCiFileIdentities({ root, paths: configPaths }) },
      // 未证明不影响行为的变量全部进入摘要；不保存名称或明文。
      environment: { digest: sha(stable(actualEnvironment)) },
      relocation: relocationIdentity({ root, outputRoot, stage, environment: actualEnvironment, layout,
        complete: relocationSafe && tools.complete }),
      outputs: complete ? { complete: true, root: outputRoot, files: {} }
        : { complete: false, root: outputRoot, files: {}, reason: '原动态stage产物闭包未证明完整，交由原artifact/consumer/readback owner验收' },
    };
  };
  const captureCases = (stage, result, { raw, evidenceRoot } = {}) => {
    const stageName = ownerStage(stage);
    const definition = definitions.get(stage.name);
    const scope = definition?.postCutoverScope;
    const ids = scope ? caseIdsForFinalRerunScope(scope) : caseIdsForDevelopmentStage(stageName);
    let skipped = result.skipped === true;
    for (const stream of ['stdout', 'stderr']) {
      const path = raw?.[stream]?.path;
      if (!path || !evidenceRoot) continue;
      const bytes = readFileSync(resolve(evidenceRoot, path));
      if (sha(bytes) !== raw[stream].sha256) throw new Error('case 采集 raw 身份漂移');
      skipped ||= /(?:^\s*#\s*skipped\s+[1-9]\d*|^.*\b#\s*SKIP\b|"skipped(?:VectorCount)?"\s*:\s*[1-9])/mu.test(bytes.toString('utf8'));
    }
    if (scope && result.status === 0 && !skipped) {
      const bytes = readFileSync(resolve(evidenceRoot, raw.stdout.path));
      let value;
      try { value = JSON.parse(bytes.toString('utf8')); } catch { throw new Error('post-cutover原owner未输出唯一结构化成功结果'); }
      const binding = value.currentBinding;
      const paths = layout?.paths;
      const references = Object.values(value.caseExecutionEvidence ?? {});
      const cases = references.flatMap((item) => Object.keys(item.caseTargetDigests ?? {})).sort();
      if (result.status !== 0 || skipped || value.schemaVersion !== 'ofsl-v2-post-cutover-cases-1'
        || value.status !== 'post-cutover-cases-passed' || value.scope !== scope
        || !paths || paths.mode !== 'release' || !paths.candidateId
        || resolve(binding?.sourceRoot ?? '.') !== root || resolve(binding?.outputRoot ?? '.') !== resolve(paths.outputBaseRoot)
        || binding?.candidateId !== paths.candidateId || binding?.mode !== 'release'
        || stable(cases) !== stable(ids)
        || references.some((item) => typeof item.reference?.path !== 'string'
          || !/^[a-f0-9]{64}$/u.test(item.reference?.sha256 ?? ''))) {
        throw new Error('post-cutover原owner当前绑定、case exact-set或成功原件引用不完整');
      }
    }
    const state = result.status !== 0 ? 'failed' : skipped ? 'skipped' : 'passed';
    return ids.map((id) => ({ id, state }));
  };
  return { captureIdentity, captureCases, requiredCasesForStage: (stage) => {
    const scope = definitions.get(stage.name)?.postCutoverScope;
    return scope ? caseIdsForFinalRerunScope(scope) : caseIdsForDevelopmentStage(ownerStage(stage));
  } };
}

// 在真实执行前正规化原 CI 包装环境；reader 使用同一结果，未知变量保持原值进入摘要。
export function normalizeCiBehaviorEnvironment({ sourceRoot, environment = process.env, npmCli } = {}) {
  if (!isAbsolute(npmCli ?? '') || !existsSync(npmCli) || !/(?:^|[\\/])npm-cli\.js$/u.test(npmCli)) {
    throw new Error('CI 包装环境必须绑定实际 npm CLI');
  }
  const names = ['npm_lifecycle_event', 'npm_lifecycle_script', 'npm_command', 'npm_execpath', 'npm_node_execpath',
    'npm_package_json', 'npm_package_name', 'npm_package_version', 'INIT_CWD'];
  const wrapperBinding = { digest: sha(stable(Object.fromEntries(names.map((name) => [name, environment[name] ?? null])))) };
  const actual = { ...environment };
  for (const name of names) delete actual[name];
  // 该变量只定位执行后的原始记录，不参与任何阶段的构建或测试行为。
  delete actual.OPENFSN_OFSL_CI_EXECUTION_REFERENCE;
  actual.npm_execpath = realpathSync(npmCli);
  actual.npm_node_execpath = realpathSync(process.execPath);
  actual.INIT_CWD = resolve(sourceRoot);
  // 与当前 npm run-script/set-path.js 同源：每级 .bin，再固定 npm node-gyp-bin。
  const injected = [];
  let current = resolve(sourceRoot);
  do {
    injected.push(resolve(current, 'node_modules/.bin'));
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  } while (true);
  injected.push(resolve(dirname(npmCli), '../node_modules/@npmcli/run-script/lib/node-gyp-bin'));
  const keyOf = (path) => process.platform === 'win32' ? slash(resolve(path)).toLowerCase() : resolve(path);
  const known = new Set(injected.map(keyOf));
  const pathNames = Object.keys(actual).filter((name) => /^path$/iu.test(name));
  const inherited = [...new Set(pathNames.flatMap((name) => String(actual[name]).split(delimiter)))];
  const pathValue = [...injected, ...inherited.filter((path) => !path || !known.has(keyOf(path)))].join(delimiter);
  for (const name of pathNames) delete actual[name];
  actual[process.platform === 'win32' ? 'Path' : 'PATH'] = pathValue;
  return { environment: actual, wrapperBinding };
}

// 只枚举原 output layout 的交付目录；构建缓存与证据目录不被当作交付产物。
export function captureManagedCiOutputs(layout, fallbackRoot = process.cwd()) {
  const root = resolve(layout?.paths?.outputBaseRoot ?? fallbackRoot);
  const paths = [...new Set(['generated', 'sdk', 'libraries', 'packages'].flatMap((key) => {
    const directory = layout?.paths?.[key];
    if (!directory || !existsSync(directory)) return [];
    const logical = relative(root, directory);
    if (logical.startsWith('..') || isAbsolute(logical)) throw new Error(`CI 交付输出越界：${directory}`);
    return listCiOutputFiles(directory).map((path) => slash(relative(root, resolve(directory, path))));
  }))];
  return { complete: Boolean(layout?.paths), root, files: captureCiFileIdentities({ root, paths }) };
}

function ownerStage(stage) {
  const argument = (stage.args ?? []).find((value) => value.startsWith('--stage='));
  if (argument) return argument.slice('--stage='.length);
  return stage.name;
}

function stageEntryFiles(root, definition) {
  const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
  const command = typeof definition === 'string' ? manifest.scripts?.[definition] : null;
  const args = command ? command.split(/\s+/u) : definition.args ?? [];
  const entries = args.filter((arg) => /\.(?:mjs|cjs|js|ts)$/u.test(arg));
  let complete = entries.length > 0 && (!command || /^node\s+\S+\.(?:mjs|js)(?:\s|$)/u.test(command));
  const inputs = ['package.json'];
  for (const entry of entries) {
    const file = resolve(root, entry);
    const logical = slash(relative(root, file));
    if (logical.startsWith('../') || isAbsolute(logical) || !existsSync(file) || entry.includes('*')) complete = false;
    else inputs.push(logical);
  }
  if (command && /[&|;]/u.test(command)) complete = false;
  return { complete, inputs, units: [] };
}

function inspectGraph(root, paths) {
  const ts = createRequire(import.meta.url)('typescript');
  const files = new Set();
  let complete = true;
  let dangerous = false;
  let relocationSafe = true;
  const packages = new Set();
  const unknown = new Set();
  const add = (path, observedStat) => {
    const logical = slash(relative(root, path));
    if (logical.startsWith('../') || isAbsolute(logical) || !existsSync(path)) { complete = false; return; }
    if (files.has(logical)) return;
    const stat = observedStat ?? lstatSync(path);
    if (stat.isSymbolicLink() || !stat.isFile()) { complete = false; return; }
    files.add(logical);
    if (!/\.(?:mjs|cjs|js|ts)$/u.test(path)) return;
    const bytes = readFileSync(path);
    const key = sha(bytes);
    const cachePath = `${root}\0${path}`;
    let analyzed = syntaxAnalysisCache.get(cachePath);
    if (!analyzed || analyzed.key !== key) {
      const source = ts.createSourceFile(path, bytes.toString('utf8'), ts.ScriptTarget.Latest, true);
      analyzed = { key, imports: [], references: [], complete: true, dangerous: false, unknown: [],
        relocationSafe: !/\b(?:__dirname|__filename)\b|import\.meta|process\.(?:cwd|env|chdir)|\b(?:resolve|realpathSync)\s*\(/u.test(source.text) };
      const visit = (node) => {
        if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) analyzed.imports.push(node.moduleSpecifier.text);
        if (ts.isCallExpression(node)) {
          if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
            if (node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0])) analyzed.imports.push(node.arguments[0].text);
            else { analyzed.complete = false; analyzed.dangerous = true; analyzed.unknown.push(`${logical}: 动态import目标不完整`); }
          }
          const expression = node.expression.getText(source);
          if (/\b(?:require|eval|fetch|readFile\w*|readdir\w*|spawn\w*|exec\w*|glob\w*)$/u.test(expression)) {
            analyzed.complete = false; analyzed.unknown.push(`${logical}: ${expression} 的实际输入未闭合`);
          }
          if (/\b(?:require|eval|fetch|spawn\w*|execFile\w*|execSync|Date\.now|Math\.random)$/u.test(expression)) analyzed.dangerous = true;
        }
        if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
          const value = node.text;
          const target = value.startsWith('.') ? resolve(dirname(path), value)
            : /^(?:scripts|tests|ofsl|cpp|packages|cmake)\//u.test(value) ? resolve(root, value) : null;
          if (target) analyzed.references.push(target);
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
      // 仅共享不可变语法结果；root/绝对路径/现场字节摘要共同决定命中，旧内容原位替换。
      for (const field of ['imports', 'references', 'unknown']) Object.freeze(analyzed[field]);
      Object.freeze(analyzed);
      if (!syntaxAnalysisCache.has(cachePath) && syntaxAnalysisCache.size >= SYNTAX_ANALYSIS_CACHE_LIMIT) {
        syntaxAnalysisCache.delete(syntaxAnalysisCache.keys().next().value);
      }
      syntaxAnalysisCache.set(cachePath, analyzed);
    }
    complete &&= analyzed.complete;
    dangerous ||= analyzed.dangerous;
    relocationSafe &&= analyzed.relocationSafe;
    analyzed.unknown.forEach((item) => unknown.add(item));
    const imported = (name) => {
      if (name.startsWith('node:')) {
        if (/^node:(?:fs|child_process|module|worker_threads|vm|http|https|net|dgram)/u.test(name)) {
          complete = false; unknown.add(`${logical}: ${name} 的动态读写或子执行需原owner事实`);
        }
        if (/^node:(?:child_process|module|worker_threads|vm|http|https|net|dgram|os)/u.test(name)) dangerous = true;
      } else if (name.startsWith('.')) add(resolve(dirname(path), name));
      else { complete = false; packages.add(name); unknown.add(`${logical}: 外部包 ${name} 需实际安装身份及消费输入`); }
    };
    analyzed.imports.forEach(imported);
    for (const target of analyzed.references) {
      // 仅传递紧邻的现场类型结果；add 仍重查存在性，跨 capture 不缓存文件系统状态。
      let stat;
      try { stat = lstatSync(target, { throwIfNoEntry: false }); }
      catch (error) { if (error?.code === 'ENAMETOOLONG') continue; throw error; }
      if (stat?.isFile()) add(target, stat);
    }
  };
  paths.forEach((path) => add(resolve(root, path)));
  return { complete: complete && !dangerous, dangerous, relocationSafe, unknown: [...unknown].sort(),
    packages: [...packages], files: [...files].sort() };
}

// 原入口的只读合同：这些命令只消费受管仓内文件；扩大输入集合不改变原 stage/case。
function managedNodeOwner({ root, stage, definition, graph, toolDigest }) {
  const empty = { complete: false, paths: [], tools: {} };
  const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
  let expected;
  switch (stage.name) {
    case 'check:compiler': expected = 'node scripts/compiler/compile-dsl.mjs --check --all-modules --profile v2'; break;
    case 'check:primitive-schema-projection': expected = 'node scripts/compiler/sync-primitive-schema-projection.mjs --check'; break;
    case 'check:verify-ir-rules': expected = 'node scripts/quality/check-verify-ir-rules.mjs'; break;
    case 'check:error-registry': expected = 'node scripts/quality/check-error-registry.mjs'; break;
    case 'check:source-comments': expected = 'node scripts/quality/check-source-comments.mjs'; break;
    default: return empty;
  }
  if (definition !== stage.name || manifest.scripts?.[stage.name] !== expected || graph.dangerous
    || graph.packages.some((name) => name !== 'typescript')) return empty;
  const tools = {};
  for (const name of graph.packages) {
    const packageJson = createRequire(resolve(root, 'package.json')).resolve(`${name}/package.json`);
    const packageRoot = realpathSync(dirname(packageJson));
    for (const file of regularTree(packageRoot)) tools[slash(file)] = toolDigest(file);
  }
  const roots = ['ofsl', 'scripts', 'packages/package-config/src', 'tests/fixtures/verify-ir', 'config', 'cpp/core/ofstd'];
  if (stage.name === 'check:source-comments') roots.push(
    'cpp',
    'tests',
    'generator',
    'packages/ofsl-runtime/src',
    'packages/codegen-kit/src',
    'packages/ofsl-log-kit/src',
    'packages/ofsl-dsl-compiler/src',
    'packages/ofsl-generator/src',
    'packages/ofsl-consumer-kit/src',
    'packages/ofsl-delivery-kit/src',
    'packages/ofsl-matrix-kit/src',
    'packages/ofsl-network-gateway/src',
  );
  const paths = [...new Set(roots.filter((path) => existsSync(resolve(root, path)))
    .flatMap((path) => regularTree(resolve(root, path))).map((file) => slash(relative(root, file))))];
  const registry = existsSync(resolve(root, 'ofsl/registry/modules.json'))
    ? JSON.parse(readFileSync(resolve(root, 'ofsl/registry/modules.json'), 'utf8')) : null;
  return { complete: true, paths, tools, units: Object.keys(registry?.modules ?? {}).sort(),
    relocationSafe: ['check:error-registry', 'check:source-comments', 'check:primitive-schema-projection'].includes(stage.name) };
}

// 只投影已经核实不改变只读行为的绑定；未知变量、外部PATH和非根cwd原样比较。
function relocationIdentity({ root, outputRoot, stage, environment, layout, complete }) {
  const projected = { ...environment };
  if (projected.INIT_CWD && resolve(projected.INIT_CWD) === root) projected.INIT_CWD = '<source>';
  const raw = projected.OPENFSN_OFSL_OUTPUT_LAYOUT;
  if (raw !== undefined) {
    try {
      const binding = JSON.parse(raw);
      const expected = layout?.paths;
      const keys = expected?.historicalReadOnly ? 'candidateId,mode,outputBaseRoot,sourceRoot'
        : 'candidateId,mode,outputBaseRoot,outputTarget,sourceRoot';
      if (!expected || Object.keys(binding).sort().join(',') !== keys
        || resolve(binding.sourceRoot) !== root || resolve(binding.outputBaseRoot) !== outputRoot
        || binding.mode !== expected.mode || binding.candidateId !== expected.candidateId
        || (!expected.historicalReadOnly && binding.outputTarget !== expected.outputTarget)) complete = false;
      else projected.OPENFSN_OFSL_OUTPUT_LAYOUT = { sourceRoot: '<source>', outputBaseRoot: '<output>',
        mode: binding.mode, candidateId: '<candidate>',
        ...(expected.historicalReadOnly ? {} : { outputTarget: binding.outputTarget }) };
    } catch { complete = false; }
  }
  for (const key of Object.keys(projected).filter((name) => /^path$/iu.test(name))) {
    projected[key] = String(projected[key]).split(delimiter).map((entry) => (
      entry && resolve(entry) === resolve(root, 'node_modules/.bin') ? '<source>/node_modules/.bin' : entry
    )).join(delimiter);
  }
  const cwd = resolve(stage.cwd ?? root);
  return { complete: complete && cwd === root, contract: 'source-relative-readonly-v1',
    sourceRoot: slash(root), outputRoot: slash(outputRoot), cwd: slash(cwd),
    args: (stage.args ?? []).map((arg) => isAbsolute(arg) && resolve(arg).startsWith(`${root}/`)
      || isAbsolute(arg) && resolve(arg).startsWith(`${root}\\`) ? `<source>/${slash(relative(root, arg))}` : arg),
    environmentDigest: sha(stable(projected)) };
}

function regularTree(directory) {
  const result = [];
  const walk = (path) => {
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) throw new Error(`CI owner 输入不能穿过链接：${path}`);
    if (stat.isFile()) { result.push(path); return; }
    if (!stat.isDirectory()) throw new Error(`CI owner 输入不是普通文件或目录：${path}`);
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name === '.git') continue;
      walk(resolve(path, entry.name));
    }
  };
  walk(directory);
  return result.sort();
}

function toolFiles(command, environment, cwd) {
  const candidates = isAbsolute(command) ? [command] : command.includes('/') || command.includes('\\')
    ? [resolve(cwd, command)] : String(environment.PATH ?? environment.Path ?? '').split(process.platform === 'win32' ? ';' : ':')
      .flatMap((directory) => [command, ...(process.platform === 'win32' ? ['.exe', '.cmd', '.bat'].map((extension) => `${command}${extension}`) : [])]
        .map((name) => resolve(directory, name)));
  const found = candidates.find((path) => existsSync(path) && lstatSync(path).isFile());
  const paths = new Set([realpathSync(process.execPath), ...(found ? [realpathSync(found)] : [])]);
  return { complete: Boolean(found) && realpathSync(found) === realpathSync(process.execPath),
    files: Object.fromEntries([...paths].sort().map((path) => [slash(path), sha(readFileSync(path))])) };
}
