import assert from 'node:assert/strict';
import { closeSync, fstatSync, lstatSync, mkdirSync, openSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPackageConfig, resolveComponentPackagePaths, resolveInstalledModules } from '@openfsn/package-config';
import { isPlainObject, isStrictSemVer, pathsOverlap } from '@openfsn/package-config/internal';
import { readDeliveryComponent, readIndexedDelivery, readPlatformIndex } from './component-delivery-index.mjs';
import {
  assertOwnedEntry, assertPlainDirectory, inspectComponentTree, readBoundFile, readOwnedFile, safeDeliveryPath, sameFileIdentity,
} from './component-delivery-files.mjs';
import { jsonBytes, slash } from './versioned-delivery-candidate.mjs';

const NAME = /^@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/u;
const order = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const sortedMap = (value) => Object.fromEntries(Object.entries(value).sort(([a], [b]) => order(a, b)));
const rel = (root, path) => slash(relative(root, path));

function statOrNull(path) {
  try { return lstatSync(path); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

function selectPackages(delivery, rootDependencies) {
  assert.ok(isPlainObject(rootDependencies), '消费项目 dependencies 必须是对象');
  const available = new Map(delivery.receipt.packages.map((row) => [row.name, row]));
  const selected = new Map();
  const queue = Object.entries(rootDependencies);
  for (let i = 0; i < queue.length; i += 1) {
    const [name, version] = queue[i];
    assert.match(name, NAME, '消费依赖必须使用 scoped 包名');
    assert.ok(isStrictSemVer(version), `消费依赖必须指定精确版本：${name}`);
    const row = available.get(name);
    assert.ok(row?.version === version, `固定槽缺少精确依赖：${name}@${version}`);
    if (selected.has(name)) {
      assert.equal(selected.get(name).manifest.version, version, `依赖版本冲突：${name}`);
      continue;
    }
    const item = readDeliveryComponent(delivery, row);
    selected.set(name, item);
    queue.push(...Object.entries(item.manifest.dependencies));
  }
  return [...selected.values()].sort((a, b) => order(a.manifest.name, b.manifest.name));
}

function selectExport(value, conditions) {
  if (value === null || typeof value === 'string') return value;
  if (Array.isArray(value)) {
    for (const item of value) {
      const selected = selectExport(item, conditions);
      if (selected !== undefined) return selected;
    }
    return undefined;
  }
  assert.ok(isPlainObject(value), 'npm exports 条件必须是对象、路径、数组或 null');
  for (const [condition, branch] of Object.entries(value)) {
    assert.ok(!condition.startsWith('.'), 'npm exports 条件对象不能包含子路径');
    if (condition !== 'default' && !conditions.has(condition)) continue;
    const selected = selectExport(branch, conditions);
    if (selected !== undefined) return selected;
  }
  return undefined;
}

function readPackageExports(component) {
  const { manifest } = component;
  const packageFile = manifest.files.find((entry) => entry.path === 'package.json');
  if (!packageFile) return null;
  let metadata;
  try { metadata = JSON.parse(readBoundFile(component.root, packageFile, 'npm 包元数据').toString('utf8')); } catch (error) {
    throw new Error(`无法读取组件 npm 包元数据：${manifest.name}：${error.message}`, { cause: error });
  }
  assert.ok(isPlainObject(metadata), 'npm 包元数据必须是对象');
  assert.equal(metadata.name, manifest.name, 'npm 包名与组件清单不一致');
  assert.equal(metadata.version, manifest.version, 'npm 包版本与组件清单不一致');
  const hosts = metadata.openfsn?.supportedHosts;
  if (hosts !== undefined) assert.ok(Array.isArray(hosts) && hosts.every((host) => typeof host === 'string'), 'npm 包支持宿主无效');
  if (hosts && !hosts.includes('browser') && !hosts.includes('web')) return [];
  if (!Object.hasOwn(metadata, 'exports')) return null;
  const value = metadata.exports;
  const keys = isPlainObject(value) ? Object.keys(value) : [];
  const subpaths = keys.some((key) => key.startsWith('.'));
  if (subpaths) assert.ok(keys.every((key) => key === '.' || key.startsWith('./')), 'npm exports 不得混合条件与子路径');
  const entries = subpaths ? Object.entries(value) : [['.', value]];
  const result = [];
  for (const [key, branch] of entries) {
    if (key !== '.') safeDeliveryPath(key.slice(2));
    const resolveTarget = (conditions) => {
      const selected = selectExport(branch, conditions);
      if (selected === undefined || selected === null) return null;
      assert.ok(selected.startsWith('./'), `npm exports 目标必须为包内相对路径：${selected}`);
      const path = safeDeliveryPath(selected.slice(2));
      const file = manifest.files.find((entry) => entry.path === path);
      assert.ok(file, `npm exports 目标未列入组件清单：${selected}`);
      readBoundFile(component.root, file, 'npm exports 目标');
      return path;
    };
    const js = resolveTarget(new Set(['ofsl-web', 'browser', 'import']));
    const types = resolveTarget(new Set(['types', 'ofsl-web', 'browser', 'import']));
    result.push({ key, js: js && !/\.d\.[cm]?ts$/u.test(js) ? js : null,
      types: types && /\.d\.[cm]?ts$/u.test(types) ? types : null });
  }
  return result;
}

function references(projectRoot, items) {
  const imports = {};
  const typescript = {};
  const cmake = [];
  const packages = items.map(({ component, paths }) => {
    const { manifest } = component;
    const root = rel(projectRoot, paths.root);
    const filePath = (path) => `./${root}/${path}`;
    const urlPath = (path) => filePath(path).split('/').map((part) => encodeURIComponent(part)).join('/');
    const exports = readPackageExports(component);
    if (exports === null) {
      if (manifest.sdks.js) imports[manifest.name] = urlPath(manifest.sdks.js.entry);
      if (manifest.sdks.ts) typescript[manifest.name] = [filePath(manifest.sdks.ts.declarations)];
    } else for (const entry of exports) {
      const name = entry.key === '.' ? manifest.name : `${manifest.name}/${entry.key.slice(2)}`;
      if (entry.js) imports[name] = urlPath(entry.js);
      if (entry.types) typescript[name] = [filePath(entry.types)];
    }
    if (manifest.sdks.cmake) cmake.push({ name: manifest.name, config: filePath(manifest.sdks.cmake.config), targets: manifest.sdks.cmake.targets });
    return { name: manifest.name, version: manifest.version, root: `./${root}`, dependencies: sortedMap(manifest.dependencies), sdks: manifest.sdks };
  });
  return { packages, references: { importMap: { imports }, typescript: { paths: typescript }, cmake } };
}

function mkdirOwned(projectRoot, path, created) {
  const parts = relative(projectRoot, path).split(sep).filter(Boolean);
  let current = projectRoot;
  for (const part of parts) {
    current = resolve(current, part);
    assertOwnedEntry(projectRoot, current, { allowMissing: true });
    const stat = statOrNull(current);
    if (stat) assert.ok(stat.isDirectory() && !stat.isSymbolicLink(), `安装路径不是普通目录：${current}`);
    else {
      mkdirSync(current);
      created.push({ path: current, stat: lstatSync(current, { bigint: true }), directory: true });
    }
  }
}

function writeOwned(projectRoot, path, data, created) {
  mkdirOwned(projectRoot, dirname(path), created);
  assertOwnedEntry(projectRoot, path, { allowMissing: true });
  const fd = openSync(path, 'wx');
  try {
    created.push({ path, stat: fstatSync(fd, { bigint: true }), directory: false });
    writeFileSync(fd, data);
  } finally { closeSync(fd); }
}

function rollback(projectRoot, created) {
  const retained = [];
  for (const item of [...created].reverse()) {
    try {
      assertOwnedEntry(projectRoot, item.path);
      if (!sameFileIdentity(item.path, item.stat)) { retained.push(item.path); continue; }
      if (item.directory) rmdirSync(item.path);
      else unlinkSync(item.path);
    } catch { retained.push(item.path); }
  }
  return retained;
}

function verifyInstalled(item, projectRoot) {
  const { component, paths } = item;
  assertOwnedEntry(projectRoot, paths.root);
  assert.deepEqual(readOwnedFile(projectRoot, paths.manifest), component.manifestBytes, '已安装组件清单漂移');
  const expected = [...component.manifest.files.map((file) => file.path), 'openfsn.package.json'].sort(order);
  assert.deepEqual(inspectComponentTree(paths.root, projectRoot).sort(order), expected, '已安装组件文件集合漂移');
  for (const file of component.manifest.files) readBoundFile(paths.root, file, '已安装组件');
}

export function installComponents({ projectRoot, indexPath, version, candidateId } = {}) {
  const root = assertPlainDirectory(projectRoot, '消费项目根');
  assert.ok(isAbsolute(indexPath ?? ''), '平台索引路径必须为绝对路径');
  assert.ok(isStrictSemVer(version), '必须指定精确产品版本');
  const { config } = loadPackageConfig({ sourceRoot: root });
  const index = readPlatformIndex({ indexPath });
  const stage = candidateId === undefined ? 'release' : 'candidate';
  const desiredCandidate = candidateId === undefined ? null : candidateId;
  const selectedSlots = index.index.slots.filter((slot) => slot.stage === stage && slot.version === version && slot.candidateId === desiredCandidate);
  assert.equal(selectedSlots.length, 1, '索引中不存在指定固定槽；开发槽不能安装');
  const slot = selectedSlots[0];
  const source = readIndexedDelivery({ platformRoot: index.platformRoot, slot });
  const modulesRoot = resolveInstalledModules(config, { projectRoot: root, outputTarget: index.index.target });
  assert.ok(!pathsOverlap(modulesRoot, index.platformRoot), '安装目录与交付平台目录不得重叠');
  const selected = selectPackages(source, config.dependencies ?? {});
  const items = selected.map((component) => ({ component,
    paths: resolveComponentPackagePaths(config, { modulesRoot, packageName: component.manifest.name }) }));
  const output = references(root, items);
  const lock = { schemaVersion: 1, kind: 'openfsn-lock', target: index.index.target,
    slot: { stage, version, candidateId: desiredCandidate, receipt: slot.receipt },
    dependencies: sortedMap(config.dependencies ?? {}),
    packages: items.map(({ component, paths }) => ({ name: component.manifest.name, version: component.manifest.version,
      root: rel(root, paths.root), dependencies: sortedMap(component.manifest.dependencies),
      manifest: component.row.manifest, archive: component.row.archive })) };
  const lockBytes = jsonBytes(lock);
  const lockPath = resolve(root, 'openfsn.lock.json');
  assertOwnedEntry(root, lockPath, { allowMissing: true });
  if (statOrNull(lockPath)) {
    assert.deepEqual(readOwnedFile(root, lockPath), lockBytes, '已有锁与请求的固定身份不一致');
    for (const item of items) verifyInstalled(item, root);
    return { ...output, target: index.index.target, stage, version, candidateId: desiredCandidate, alreadyInstalled: true };
  }
  for (const { paths } of items) {
    assertOwnedEntry(root, paths.root, { allowMissing: true });
    assert.equal(statOrNull(paths.root), null, `组件目标已存在，不得覆盖：${paths.root}`);
  }
  const created = [];
  try {
    for (const { component, paths } of items) {
      mkdirOwned(root, dirname(paths.root), created);
      assertOwnedEntry(root, paths.root, { allowMissing: true });
      mkdirSync(paths.root);
      created.push({ path: paths.root, stat: lstatSync(paths.root, { bigint: true }), directory: true });
      for (const file of component.manifest.files) {
        const data = readBoundFile(component.root, file, '待安装组件');
        writeOwned(root, resolve(paths.root, ...file.path.split('/')), data, created);
      }
      writeOwned(root, paths.manifest, component.manifestBytes, created);
      verifyInstalled({ component, paths }, root);
    }
    writeOwned(root, lockPath, lockBytes, created);
  } catch (error) {
    const retained = rollback(root, created);
    if (retained.length) throw new Error(`${error.message}；部分条目因身份变化或非空而保留：${retained.join('、')}`, { cause: error });
    throw error;
  }
  return { ...output, target: index.index.target, stage, version, candidateId: desiredCandidate, alreadyInstalled: false };
}

function parseArgs(args) {
  const fields = new Map([['--project-root', 'projectRoot'], ['--index', 'indexPath'], ['--version', 'version'], ['--candidate-id', 'candidateId']]);
  const result = {};
  for (let i = 0; i < args.length; i += 1) {
    const name = fields.get(args[i]);
    assert.ok(name && !Object.hasOwn(result, name), `未知或重复参数：${args[i]}`);
    const value = args[++i];
    assert.ok(value && !value.startsWith('--'), `参数缺少值：${args[i - 1]}`);
    result[name] = value;
  }
  assert.ok(result.projectRoot && result.indexPath && result.version, '必须提供 --project-root、--index 和 --version');
  return result;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.stdout.write(jsonBytes(installComponents(parseArgs(process.argv.slice(2)))));
  } catch (error) {
    process.stderr.write(`组件安装失败：${error.message}\n`);
    process.exitCode = 1;
  }
}
