import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { closeSync, fstatSync, linkSync, lstatSync, openSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve } from 'node:path';
import { formatDeliverySlot, isDirectoryTarget } from '@openfsn/package-config/directory-roots';
import { isPlainObject, isStrictSemVer } from '@openfsn/package-config/internal';
import { jsonBytes, sha256, slash } from './versioned-delivery-candidate.mjs';
import {
  assertDisjointPaths, assertOwnedEntry, assertPlainDirectory, inspectComponentTree, readBoundFile,
  readOwnedFile, safeDeliveryPath, sameFileIdentity, uniqueCaseInsensitive,
} from './component-delivery-files.mjs';

const NAME = /^@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/u;
const order = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const names = (items) => items.map(({ name, version }) => ({ name, version })).sort((a, b) => order(a.name, b.name));
const identity = (row) => JSON.stringify([row.stage, row.version, row.candidateId]);

function json(data, label) {
  try { return JSON.parse(data.toString('utf8')); } catch { throw new Error(`${label}不是有效 JSON`); }
}

function packageIdentity(name, version) {
  assert.match(name ?? '', NAME, '组件名必须为小写 scoped 包名');
  assert.ok(isStrictSemVer(version), `组件版本必须精确：${name}`);
}

function dependencies(value) {
  assert.ok(isPlainObject(value), '组件 dependencies 必须是对象');
  for (const [name, version] of Object.entries(value)) packageIdentity(name, version);
}

function assertSdkPaths(sdks, fileSet) {
  assert.ok(isPlainObject(sdks), '组件 sdks 必须是对象');
  const check = (path) => {
    safeDeliveryPath(path);
    assert.ok(fileSet.has(path), `SDK 入口不属于组件文件集合：${path}`);
  };
  if (sdks.js !== undefined) { assert.ok(isPlainObject(sdks.js)); check(sdks.js.entry); }
  if (sdks.ts !== undefined) {
    assert.ok(isPlainObject(sdks.ts));
    if (sdks.ts.entry !== undefined) check(sdks.ts.entry);
    check(sdks.ts.declarations);
  }
  if (sdks.wasm !== undefined) {
    assert.ok(isPlainObject(sdks.wasm) && isPlainObject(sdks.wasm.units), 'WASM units 无效');
    for (const unit of Object.values(sdks.wasm.units)) {
      assert.ok(isPlainObject(unit), 'WASM unit 无效');
      check(unit.binary);
      check(unit.loader);
    }
  }
  for (const lang of ['c', 'cpp']) {
    if (sdks[lang] !== undefined) {
      assert.ok(isPlainObject(sdks[lang]) && Array.isArray(sdks[lang].headers), `${lang} headers 无效`);
      for (const path of sdks[lang].headers) check(path);
    }
  }
  if (sdks.cmake !== undefined) {
    assert.ok(isPlainObject(sdks.cmake) && Array.isArray(sdks.cmake.targets)
      && sdks.cmake.targets.every((value) => typeof value === 'string' && value.length > 0), 'CMake 信息无效');
    check(sdks.cmake.config);
  }
  if (sdks.native !== undefined) {
    assert.ok(isPlainObject(sdks.native) && Array.isArray(sdks.native.assets), 'Native 资产无效');
    for (const asset of sdks.native.assets) { assert.ok(isPlainObject(asset)); check(asset.path); }
  }
}

function validatePackageRow(row) {
  assert.ok(isPlainObject(row), '组件收据项无效');
  packageIdentity(row.name, row.version);
  const componentPath = safeDeliveryPath(row.root);
  assert.ok(componentPath.endsWith(`/${row.name.slice(1)}`), `组件根与名称不一致：${row.name}`);
  assert.equal(row.manifest?.path, `${componentPath}/openfsn.package.json`, '组件清单路径漂移');
}

export function readDeliveryComponent({ slotRoot, receipt }, row) {
  assert.ok(receipt.packages.includes(row), '组件不属于已验证收据');
  const root = resolve(slotRoot, ...row.root.split('/'));
  const manifestBytes = readBoundFile(slotRoot, row.manifest, '组件清单');
  const manifest = json(manifestBytes, '组件清单');
  assert.ok(isPlainObject(manifest) && manifest.schemaVersion === 1 && manifest.kind === 'component-package', '组件清单类型无效');
  assert.equal(manifest.name, row.name, '组件清单名称漂移');
  assert.equal(manifest.version, row.version, '组件清单版本漂移');
  assert.equal(manifest.target, receipt.target, '组件清单目标漂移');
  dependencies(manifest.dependencies);
  assert.ok(Array.isArray(manifest.files), '组件 files 必须是数组');
  const paths = manifest.files.map((entry) => {
    assert.ok(isPlainObject(entry), '组件文件描述无效');
    return safeDeliveryPath(entry.path);
  });
  uniqueCaseInsensitive([...paths, 'openfsn.package.json'], '组件文件集合');
  const tree = inspectComponentTree(root, slotRoot);
  assert.deepEqual(tree.sort(order), [...paths, 'openfsn.package.json'].sort(order), `组件文件精确集合漂移：${row.name}`);
  for (const entry of manifest.files) readBoundFile(root, entry, `组件 ${row.name}`);
  assertSdkPaths(manifest.sdks, new Set(paths));
  readBoundFile(slotRoot, row.archive, '组件归档');
  return { row, manifest, manifestBytes, root };
}

export function readDeliveryReceipt({ receiptPath, verifyPackages = true } = {}) {
  assert.ok(isAbsolute(receiptPath ?? ''), '收据路径必须为绝对路径');
  assert.equal(basename(receiptPath), 'delivery-receipt.json', '收据文件名无效');
  const slotRoot = assertPlainDirectory(dirname(receiptPath), '交付槽');
  const platformRoot = assertPlainDirectory(dirname(slotRoot), '平台根');
  const receiptBytes = readOwnedFile(slotRoot, receiptPath);
  const receipt = json(receiptBytes, '交付收据');
  assert.ok(isPlainObject(receipt) && receipt.schemaVersion === 1 && receipt.kind === 'openfsn-delivery', '交付收据类型无效');
  assert.ok(isDirectoryTarget(receipt.target) && basename(platformRoot) === receipt.target, '交付目标与平台路径不一致');
  assert.equal(basename(slotRoot), formatDeliverySlot(receipt), '交付槽路径与身份不一致');
  if (receipt.sourceReceipt !== undefined) {
    readBoundFile(slotRoot, receipt.sourceReceipt, '固定槽源候选收据');
  }
  if (receipt.installEvidence !== undefined) {
    readBoundFile(slotRoot, receipt.installEvidence, '固定槽隔离安装证据');
  }
  assert.ok(Array.isArray(receipt.packages) && receipt.packages.length > 0, '交付收据缺少组件');
  for (const row of receipt.packages) validatePackageRow(row);
  uniqueCaseInsensitive(receipt.packages.map((row) => row.name), '组件身份');
  assertDisjointPaths([...receipt.packages.map((row) => row.root),
    ...receipt.packages.map((row) => row.archive?.path), 'delivery-receipt.json'], '交付收据');
  const delivery = { receipt, receiptBytes, receiptPath, slotRoot, platformRoot };
  return verifyPackages ? { ...delivery, packages: receipt.packages.map((row) => readDeliveryComponent(delivery, row)) } : delivery;
}

function validateIndexMetadata(index, platformRoot) {
  assert.ok(isPlainObject(index) && index.schemaVersion === 1 && isDirectoryTarget(index.target), '平台索引无效');
  assert.equal(basename(platformRoot), index.target, '平台索引目标与目录不一致');
  assert.ok(Array.isArray(index.slots), '平台索引 slots 无效');
  assert.equal(new Set(index.slots.map(identity)).size, index.slots.length, '平台索引存在重复槽身份');
  uniqueCaseInsensitive(index.slots.map((row) => row.receipt?.path ?? ''), '收据路径');
  for (const slot of index.slots) {
    assert.ok(isPlainObject(slot), '平台索引槽无效');
    const expected = `${formatDeliverySlot(slot)}/delivery-receipt.json`;
    assert.equal(slot.receipt?.path, expected, '平台索引收据路径漂移');
    assert.ok(Array.isArray(slot.packages) && slot.packages.length > 0, '平台索引缺少组件');
    for (const pkg of slot.packages) packageIdentity(pkg.name, pkg.version);
    uniqueCaseInsensitive(slot.packages.map((row) => row.name), '平台索引组件身份');
  }
}

export function readIndexedDelivery({ platformRoot, slot }) {
  const bytes = readBoundFile(platformRoot, slot.receipt, '索引收据');
  const receiptPath = resolve(platformRoot, ...slot.receipt.path.split('/'));
  const value = readDeliveryReceipt({ receiptPath, verifyPackages: false });
  assert.ok(value.receiptBytes.equals(bytes), '索引收据在读回期间发生变化');
  assert.equal(value.receipt.stage, slot.stage, '索引槽阶段漂移');
  assert.equal(value.receipt.version, slot.version, '索引槽版本漂移');
  assert.equal(value.receipt.candidateId, slot.candidateId, '索引候选身份漂移');
  assert.deepEqual(names(value.receipt.packages), names(slot.packages), '索引组件集合漂移');
  return value;
}

export function readPlatformIndex({ indexPath } = {}) {
  assert.ok(isAbsolute(indexPath ?? ''), '索引路径必须为绝对路径');
  assert.equal(basename(indexPath), 'openfsn.index.json', '索引文件名无效');
  const platformRoot = assertPlainDirectory(dirname(indexPath), '平台根');
  const indexBytes = readOwnedFile(platformRoot, indexPath);
  const index = json(indexBytes, '平台索引');
  validateIndexMetadata(index, platformRoot);
  return { indexPath, indexBytes, index, platformRoot };
}

function existingFile(path) {
  try { return lstatSync(path, { bigint: true }); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

export function updatePlatformIndex({ platformRoot, receiptPath } = {}) {
  const root = assertPlainDirectory(platformRoot, '平台根');
  const candidate = readDeliveryReceipt({ receiptPath });
  assert.equal(candidate.platformRoot, root, '收据不属于指定平台根');
  const receiptRel = slash(relative(root, receiptPath));
  const row = { stage: candidate.receipt.stage, version: candidate.receipt.version,
    candidateId: candidate.receipt.candidateId, receipt: { path: receiptRel, bytes: candidate.receiptBytes.length,
      sha256: sha256(candidate.receiptBytes) }, packages: names(candidate.receipt.packages) };
  const indexPath = resolve(root, 'openfsn.index.json');
  const lockPath = resolve(root, '.openfsn.index.lock');
  assertOwnedEntry(root, lockPath, { allowMissing: true });
  const lockFd = openSync(lockPath, 'wx');
  const lockIdentity = fstatSync(lockFd, { bigint: true });
  let temporary;
  let temporaryIdentity;
  try {
    writeFileSync(lockFd, `${process.pid}\n`);
    assertOwnedEntry(root, indexPath, { allowMissing: true });
    const oldStat = existingFile(indexPath);
    let original = null;
    let index = { schemaVersion: 1, target: candidate.receipt.target, slots: [] };
    if (oldStat) {
      original = readOwnedFile(root, indexPath);
      index = json(original, '平台索引');
      validateIndexMetadata(index, root);
      assert.equal(index.target, candidate.receipt.target, '索引目标漂移');
      for (const previous of index.slots) {
        const same = identity(previous) === identity(row);
        if (same) {
          assert.equal(previous.receipt.path, row.receipt.path, '槽身份的收据路径漂移');
          if (row.stage !== 'development') {
            assert.deepEqual(previous, row, '固定槽内容不可变');
            readIndexedDelivery({ platformRoot: root, slot: previous });
          }
        } else {
          assert.notEqual(previous.receipt.path.toLowerCase(), row.receipt.path.toLowerCase(), '不同槽不可共用路径');
          readIndexedDelivery({ platformRoot: root, slot: previous });
        }
      }
    }
    index.slots = [...index.slots.filter((slot) => identity(slot) !== identity(row)), row]
      .sort((a, b) => order(identity(a), identity(b)));
    validateIndexMetadata(index, root);
    const next = jsonBytes(index);
    if (original?.equals(next)) return { indexPath, index, slot: row };
    temporary = resolve(root, `.openfsn-index-${randomBytes(12).toString('hex')}.tmp`);
    assertOwnedEntry(root, temporary, { allowMissing: true });
    const fd = openSync(temporary, 'wx');
    try { temporaryIdentity = fstatSync(fd, { bigint: true }); writeFileSync(fd, next); } finally { closeSync(fd); }
    if (original) {
      assert.ok(sameFileIdentity(indexPath, oldStat), '索引文件在更新期间被替换');
      assert.deepEqual(readOwnedFile(root, indexPath), original, '索引在更新期间被修改');
      renameSync(temporary, indexPath);
    } else {
      assertOwnedEntry(root, indexPath, { allowMissing: true });
      linkSync(temporary, indexPath);
    }
    return { indexPath, index, slot: row };
  } finally {
    if (temporary && temporaryIdentity && sameFileIdentity(temporary, temporaryIdentity)) unlinkSync(temporary);
    closeSync(lockFd);
    if (sameFileIdentity(lockPath, lockIdentity)) unlinkSync(lockPath);
  }
}
