import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join, resolve } from 'node:path';
import test from 'node:test';

import { hasPackageScriptClassMember, hasPackageScriptValue, loadPackageScriptBindings } from '../../scripts/sdk/package-api-script-exports.mjs';
import { repoRoot } from '../config/testSupport.mjs';

const taskRoot = resolve(repoRoot, 'temp/p42-internal-path-backend-testing-20261014');
fs.mkdirSync(taskRoot, { recursive: true });
try {
  fs.writeFileSync(join(taskRoot, 'README.md'), 'Plan0042 内部路径 backend 测试夹具与原始证据；只清理本任务夹具，不改旧 temp 或冻结证据。\n', { flag: 'wx' });
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
}

const binding = { id: 'js', language: 'javascript', entry: '中文Case/Widget.js', declaration: '中文Case/Widget.d.ts' };

test('script binding 中文目录和 Windows case 保留公开路径与成员', () => {
  const root = fs.mkdtempSync(join(taskRoot, 'script-unicode-'));
  try {
    fs.mkdirSync(join(root, '中文Case'));
    fs.writeFileSync(join(root, binding.entry), 'export class Widget { run() {} }\n');
    fs.writeFileSync(join(root, binding.declaration), 'export declare class Widget { run(): void; }\n');
    const before = { ...binding };
    for (const packageRoot of process.platform === 'win32' ? [root, root.toUpperCase(), root.toLowerCase()] : [root]) {
      const surface = loadPackageScriptBindings(packageRoot, [binding]).get('js');
      assert.equal(hasPackageScriptValue(surface, 'Widget'), true);
      assert.equal(hasPackageScriptClassMember(surface, 'Widget', 'run'), true);
      assert.equal(surface.javascript.get('Widget').getSourceFile().fileName, binding.entry);
      assert.equal(surface.declarations[0].get('Widget').getSourceFile().fileName, binding.declaration);
    }
    assert.deepEqual(binding, before);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('script binding 拒绝真实包内 Junction 且保留外部文件', () => {
  const sandbox = fs.mkdtempSync(join(taskRoot, 'script-link-'));
  const root = join(sandbox, 'package');
  const outside = join(sandbox, 'outside');
  const link = join(root, '中文Case');
  try {
    fs.mkdirSync(root);
    fs.mkdirSync(outside);
    fs.writeFileSync(join(outside, 'Widget.d.ts'), 'export declare class Widget {}\n');
    fs.symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
    assert.throws(() => loadPackageScriptBindings(root, [{ id: 'ts', language: 'typescript', entry: binding.declaration }]), /必须是包内普通文件/u);
    assert.equal(fs.readFileSync(join(outside, 'Widget.d.ts'), 'utf8'), 'export declare class Widget {}\n');
  } finally {
    if (fs.existsSync(link)) fs.unlinkSync(link);
    fs.rmSync(sandbox, { recursive: true, force: true });
  }
});

test('script binding 目录 lstat 后真实 Junction 替换仍拒绝越界', () => {
  const sandbox = fs.mkdtempSync(join(taskRoot, 'script-swap-'));
  const root = join(sandbox, 'package');
  const inspected = join(root, '中文Case');
  const backup = join(root, 'original');
  const outside = join(sandbox, 'outside');
  const original = fs.lstatSync;
  let replaced = false;
  try {
    fs.mkdirSync(inspected, { recursive: true });
    fs.mkdirSync(outside);
    fs.writeFileSync(join(inspected, 'Widget.d.ts'), 'export declare class Widget { internal(): void; }\n');
    fs.writeFileSync(join(outside, 'Widget.d.ts'), 'export declare class Widget { escaped(): void; }\n');
    assert.equal(hasPackageScriptClassMember(loadPackageScriptBindings(root, [{ id: 'ts', language: 'typescript', entry: binding.declaration }]).get('ts'), 'Widget', 'internal'), true);
    fs.lstatSync = function observeLstat(filename, ...args) {
      const metadata = original.call(this, filename, ...args);
      if (!replaced && resolve(String(filename)) === inspected) {
        replaced = true;
        fs.renameSync(inspected, backup);
        fs.symlinkSync(outside, inspected, process.platform === 'win32' ? 'junction' : 'dir');
      }
      return metadata;
    };
    syncBuiltinESMExports();
    assert.throws(() => loadPackageScriptBindings(root, [{ id: 'ts', language: 'typescript', entry: binding.declaration }]), /binding 越出包根/u);
    assert.equal(replaced, true, '必须实际发生目录交换');
    assert.equal(fs.readFileSync(join(outside, 'Widget.d.ts'), 'utf8'), 'export declare class Widget { escaped(): void; }\n');
  } finally {
    fs.lstatSync = original;
    syncBuiltinESMExports();
    if (replaced) fs.unlinkSync(inspected);
    fs.rmSync(sandbox, { recursive: true, force: true });
  }
});
