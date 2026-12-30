// 原 CI 的只读依赖投影；事实来自原 registry、包计划和 Native owner。
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadOfslPackageConfig } from '../lib/ofsl-package-config.mjs';
import { loadOfslPackagePlan } from '../lib/ofsl-package-plan-loader.mjs';
import { loadNativeLibraryFacts } from '../native/native-library-plan.mjs';
import { readNativeCompileInputs } from '../native/native-compile-inputs.mjs';
import { resolveOfslOutputLayoutBinding } from '../lib/ofsl-output-layout.mjs';
import { readCurrentBuildCaches, resolveCurrentBuildBinding } from '../cmake/current-build-cache.mjs';
import { resolveModuleSetCacheLayout } from '../cmake/module-set-build-plan.mjs';

const slash = (value) => value.replaceAll('\\', '/');
const sorted = (values) => [...new Set(values)].sort();

export function selectCiImpact({ facts, modifiedPaths }) {
  if (!facts?.units || !Array.isArray(facts.stages) || !Array.isArray(modifiedPaths)) {
    throw new TypeError('CI 影响计算需要完整事实及明确的变更集合');
  }
  const changed = sorted(modifiedPaths.map(slash));
  const units = new Set();
  const directStages = new Set();
  const reasons = [];
  let conservative = false;
  let globalConservative = false;
  for (const path of changed) {
    let known = false;
    if (facts.sourceFactsComplete === false) {
      conservative = true;
      const missing = facts.incompleteSourceUnits ?? Object.keys(facts.units);
      missing.forEach((unit) => units.add(unit));
      reasons.push(`源owner未闭合，仅扩大缺失unit：${missing.join(',')}`);
    }
    if (facts.packagePlanComplete === false) {
      conservative = true;
      globalConservative = true;
      reasons.push(`包依赖闭包不完整：${path}`);
    }
    if (facts.includeGraphComplete === false && /\.(?:h|hpp|hxx|inc)$/u.test(path)) {
      conservative = true;
      const missing = Object.entries(facts.units).filter(([, unit]) => unit.includesComplete !== true).map(([unit]) => unit);
      missing.forEach((unit) => units.add(unit));
      reasons.push(`include未闭合，仅扩大缺失unit：${missing.join(',')}`);
    }
    if ((facts.globalInputs ?? []).includes(path) || (facts.unknownInputs ?? []).includes(path)) {
      conservative = true;
      globalConservative = true;
      reasons.push(`全局或不完整依赖：${path}`);
    }
    for (const [unit, descriptor] of Object.entries(facts.units)) {
      if (descriptor.inputs.includes(path)) { units.add(unit); known = true; }
    }
    for (const stage of facts.stages) if ((stage.inputs ?? []).includes(path)) {
      directStages.add(stage.name); known = true;
    }
    if (!known && !(facts.nonBehaviorInputs ?? []).includes(path)) {
      conservative = true;
      globalConservative = true;
      reasons.push(`未证实 owner：${path}`);
    }
  }
  if (globalConservative) for (const unit of Object.keys(facts.units)) units.add(unit);
  let expanded;
  do {
    expanded = false;
    for (const [unit, descriptor] of Object.entries(facts.units)) {
      if (!units.has(unit) && (descriptor.dependencies ?? []).some((id) => units.has(id))) {
        units.add(unit); expanded = true;
      }
    }
  } while (expanded);
  const packages = Object.entries(facts.packages ?? {}).filter(([, value]) => (
    value.units?.some((unit) => units.has(unit))
  )).map(([id]) => id);
  const stages = facts.stages.filter((stage) => globalConservative || directStages.has(stage.name)
    || stage.units?.some((unit) => units.has(unit))).map((stage) => stage.name);
  return { modifiedPaths: changed, units: sorted(units), packages: sorted(packages), stages,
    requiredStages: facts.stages.map((stage) => stage.name),
    unprovenStages: facts.stages.filter((stage) => stage.complete !== true).map((stage) => stage.name),
    conservative, reasons: sorted(reasons) };
}

export function collectCiModifiedPaths({ sourceRoot }) {
  const run = (args) => {
    const result = spawnSync('git', args, { cwd: sourceRoot, encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
    if (result.error || result.status !== 0) throw new Error(`CI 变更集合读取失败：${result.error?.message ?? result.stderr}`);
    return result.stdout.split('\0').filter(Boolean);
  };
  return sorted([...run(['diff', 'HEAD', '--name-only', '--no-renames', '-z']),
    ...run(['ls-files', '--others', '--exclude-standard', '-z'])]);
}

export function collectCiImpactFacts({ sourceRoot, stages, nativeFacts, packagePlan, layout, compileFacts } = {}) {
  const root = resolve(sourceRoot);
  const { config } = loadOfslPackageConfig({ sourceRoot: root });
  const registry = JSON.parse(readFileSync(resolve(root, config.extensions['openfsn.ofsl'].options.moduleRegistry), 'utf8'));
  layout ??= resolveOfslOutputLayoutBinding({ sourceRoot: root });
  if (!compileFacts) {
    compileFacts = [];
    for (const lane of ['native', 'wasm']) {
      try {
        const actualTarget = lane === 'wasm' ? 'web' : layout.paths.outputTarget;
        if (!existsSync(resolveModuleSetCacheLayout(layout, actualTarget).directory)) continue;
        const binding = resolveCurrentBuildBinding({ layout, lane });
        const builds = readCurrentBuildCaches({ layout, lane, binding });
        compileFacts.push(...builds.map(({ buildDir }) => readNativeCompileInputs({ sourceRoot: root, buildDir, ninja: binding.ninja })));
      } catch { /* 当前身份或工具无法证明时保留原有保守选择。 */ }
    }
  }
  const unknown = [];
  try {
    nativeFacts ??= loadNativeLibraryFacts({ rootDir: root, config, modulesRegistry: registry,
      moduleNames: Object.keys(registry.modules) });
    packagePlan ??= loadOfslPackagePlan({ rootDir: root, config, modulesRegistry: registry, nativeFacts });
  } catch (error) {
    unknown.push(`Native/包计划事实不完整：${error.message}`);
    nativeFacts ??= { units: {} };
  }
  const units = {};
  const unknownInputs = new Set();
  const globalInputs = new Set(['openfsn.package.json', 'package.json', 'package-lock.json',
    'ofsl/registry/modules.json', 'ofsl/registry/sdk-targets.json']);
  for (const [unit, descriptor] of Object.entries(registry.modules)) {
    const fact = nativeFacts.units?.[unit];
    const inputs = new Set([descriptor.idl, `ofsl/dsl/modules/${unit}/${unit}.ofsl.ts`, `ofsl/ir/${unit}/${unit}.ir.json`]);
    const dependencies = new Set();
    const walkInclude = (input) => {
      const path = isAbsolute(input) ? slash(relative(root, input)) : slash(input);
      if (path.startsWith('../') || isAbsolute(path)) { unknown.push(`${unit} 外部源：${input}`); return; }
      if (inputs.has(path)) return;
      inputs.add(path);
      const absolute = resolve(root, path);
      if (!existsSync(absolute)) { unknownInputs.add(path); return; }
    };
    const sources = [...(fact?.sourceOwners ?? []), ...(fact?.sharedCore ?? [])].map((item) => item.source.startsWith('generated/')
      ? resolve(layout.paths.generated, item.source.slice('generated/'.length)) : resolve(root, item.source));
    for (const source of sources) walkInclude(source);
    const compilations = compileFacts.flatMap((record) => record.compilations ?? [])
      .filter((item) => sources.some((source) => samePath(source, item.source)));
    for (const item of compilations) for (const input of item.inputs) {
      const path = slash(relative(root, input));
      if (!path.startsWith('../') && !isAbsolute(path)) inputs.add(path);
    }
    // Native与WASM条件include不同；只证明一条lane不能把另一条lane当作完整。
    const includeLanes = ['native', 'wasm'].map((lane) => ({ lane, complete: sources.length > 0 && compileFacts.some((record) => (
      record.lane === lane && sources.every((source) => record.compilations?.some((item) => samePath(item.source, source) && item.complete))
    )) }));
    for (const edge of fact?.dependencies ?? []) if (edge.id?.startsWith('unit:')) dependencies.add(edge.id.slice(5));
    for (const record of fact?.sharedCore ?? []) if (registry.modules[record.owner] && record.owner !== unit) dependencies.add(record.owner);
    for (const [id] of Object.entries(packagePlan?.packages?.[`unit:${unit}`]?.dependencies ?? {})) {
      if (id.startsWith('unit:')) dependencies.add(id.slice(5));
      else for (const member of packagePlan.packages[id]?.units ?? []) dependencies.add(member);
    }
    if (!fact) unknown.push(`${unit} 缺少 Native 源事实`);
    units[unit] = { inputs: sorted(inputs), dependencies: sorted(dependencies), includesComplete: includeLanes.every((item) => item.complete),
      includeLanes, build: descriptor.build ?? {}, compileReasons: compilations.flatMap((item) => item.reasons) };
  }
  for (const binding of registry.familyValueBindings ?? []) {
    if (binding.exposure === 'sdk_only' && binding.ownerUnit !== binding.consumerUnit) {
      units[binding.consumerUnit]?.dependencies.push(binding.ownerUnit);
    }
  }
  const stageFacts = collectStageInputs({ sourceRoot: root, stages, units, registry });
  for (const stage of stageFacts) for (const path of stage.inputs) {
    // runner、模板和配置的共享依赖失效不能收窄到某个 DSL unit。
    if (/^(?:scripts\/|cmake\/|packages\/(?:codegen-kit|ofsl-runtime|package-config)\/)/u.test(path)) globalInputs.add(path);
  }
  return { units, packages: packagePlan?.packages ?? {}, stages: stageFacts,
    globalInputs: sorted(globalInputs), unknownInputs: sorted(unknownInputs), unknown,
    dependencyComplete: unknown.length === 0, includeGraphComplete: Object.values(units).every((unit) => unit.includesComplete),
    packagePlanComplete: packagePlan?.valid === true,
    sourceFactsComplete: Object.keys(registry.modules).every((unit) => nativeFacts.units?.[unit]),
    incompleteSourceUnits: Object.keys(registry.modules).filter((unit) => !nativeFacts.units?.[unit]), nativeFacts };
}

// 沿既有 npm script 与静态 JS import/字面量文件引用取依赖；动态路径保持不完整。
export function collectStageInputs({ sourceRoot, stages, units = {}, registry = {} }) {
  const root = resolve(sourceRoot);
  const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
  const ts = createRequire(resolve(root, 'package.json'))('typescript');
  const fileFacts = new Map();
  return stages.map((stage) => {
    const name = typeof stage === 'string' ? stage : stage.name;
    const inputs = new Set(['package.json']);
    const visitedScripts = new Set();
    const referencedUnits = new Set();
    const entryUnits = new Set();
    let complete = true;
    const addFile = (file, ownerDepth = 2) => {
      const path = slash(relative(root, file));
      if (path.startsWith('../') || isAbsolute(path)) { complete = false; return; }
      if (inputs.has(path)) return;
      if (!existsSync(file)) { complete = false; return; }
      const stat = lstatSync(file);
      if (!stat.isFile() || stat.isSymbolicLink()) { complete = false; return; }
      inputs.add(path);
      if (!/\.(?:mjs|js|cjs|ts)$/u.test(file)) return;
      let record = fileFacts.get(file);
      if (!record) {
        const ast = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
        record = { complete: !/\b(?:readFile|readdir|spawn|exec|glob|resolve|join)\w*\s*\(/u.test(ast.text), values: [], targets: [] };
        const visit = (node) => {
          if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
            && (!node.arguments[0] || !ts.isStringLiteral(node.arguments[0]))) record.complete = false;
          if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
            const value = node.text;
            record.values.push(value);
            const target = value.startsWith('.') ? resolve(dirname(file), value)
              : /^(?:scripts|tests|ofsl|cpp|packages|cmake)\//u.test(value) ? resolve(root, value) : null;
            if (target && existsSync(target) && lstatSync(target).isFile()) record.targets.push(target);
          }
          ts.forEachChild(node, visit);
        };
        visit(ast);
        fileFacts.set(file, record);
      }
      complete &&= record.complete;
      // 通用基础设施列举的全部模块不是该调用的实际选择；该投影只用于开发partial。
      if (ownerDepth <= 1) for (const value of record.values) {
        const selectedUnits = ownerDepth === 0 ? entryUnits : referencedUnits;
        if (Object.hasOwn(units, value)) selectedUnits.add(value);
        for (const unit of registry.sdkCompositions?.[value]?.contractUnits ?? []) selectedUnits.add(unit);
      }
      record.targets.forEach((target) => addFile(target, ownerDepth + 1));
    };
    const addScript = (id) => {
      if (visitedScripts.has(id)) return;
      visitedScripts.add(id);
      const command = manifest.scripts?.[id];
      if (!command) { complete = false; return; }
      for (const match of command.matchAll(/(?:^|\s)(?:node\s+)?([^\s"']+\.(?:mjs|js|cjs|ts))(?=\s|$)/gu)) addFile(resolve(root, match[1]), 0);
      for (const match of command.matchAll(/npm\s+run\s+([\w:-]+)/gu)) addScript(match[1]);
      if (!/^node\s+\S+\.(?:mjs|js)(?:\s|$)/u.test(command)) complete = false;
    };
    if (typeof stage === 'string') addScript(stage);
    else for (const arg of stage.args ?? []) {
      if (/\.(?:mjs|js|cjs|ts)$/u.test(arg)) addFile(resolve(root, arg), 0);
      if (Object.hasOwn(units, arg)) entryUnits.add(arg);
    }
    return { name, inputs: sorted(inputs), units: sorted([...(entryUnits.size ? entryUnits : referencedUnits)]), complete,
      incompleteReasons: complete ? [] : ['原入口存在尚未证明完整的动态读写/子进程；开发partial不代替该stage正式覆盖'] };
  });
}

function samePath(left, right) {
  return process.platform === 'win32' ? slash(resolve(left)).toLowerCase() === slash(resolve(right)).toLowerCase()
    : resolve(left) === resolve(right);
}
