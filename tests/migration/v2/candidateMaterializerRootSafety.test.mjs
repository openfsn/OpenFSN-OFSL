import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { materializeMigrationCandidate } from './candidateMaterializer.mjs';
import { repoRoot } from './inventoryModel.mjs';

test('candidate materializer 拒绝越界与 Junction 输入根', (t) => {
  const testRoot = resolve(repoRoot, 'temp', 'tests');
  mkdirSync(testRoot, { recursive: true });
  const root = mkdtempSync(resolve(testRoot, 'candidate-root-safety-'));
  const target = resolve(root, 'junction-target');
  const sourceTarget = resolve(root, 'source-junction-target');
  const outputLink = resolve(root, 'output-root-link');
  const sourceLink = resolve(root, 'source-root-link');
  mkdirSync(target);
  mkdirSync(sourceTarget);
  writeFileSync(resolve(root, 'README.md'), '中文说明：这是 candidate root 边界 focused fixture，测试退出时清理。\n', 'utf8');
  const links = [];
  try {
    const outside = resolve(repoRoot, '..', 'OFSL-candidate-materializer-outside');
    assert.throws(() => materializeMigrationCandidate({ root, sourceRoot: outside }), /sourceRoot/);
    assert.throws(() => materializeMigrationCandidate({ root: outside, sourceRoot: repoRoot }), /root/);
    assert.equal(existsSync(outside), false, '越界 root 检查不得创建输出目录');
    try {
      symlinkSync(target, outputLink, 'junction');
      links.push(outputLink);
      symlinkSync(sourceTarget, sourceLink, 'junction');
      links.push(sourceLink);
    } catch (error) {
      if (['EPERM', 'EACCES', 'UNKNOWN'].includes(error?.code)) {
        t.diagnostic(`当前 Windows 环境不允许创建测试 Junction：${error.code}`);
        return;
      }
      throw error;
    }
    assert.equal(lstatSync(outputLink).isSymbolicLink(), true);
    assert.equal(lstatSync(sourceLink).isSymbolicLink(), true);
    assert.throws(() => materializeMigrationCandidate({ root: outputLink, sourceRoot: repoRoot }), /Junction/);
    assert.throws(() => materializeMigrationCandidate({ root, sourceRoot: sourceLink }), /Junction/);
    assert.equal(existsSync(resolve(target, 'reports/migrations/v2')), false, '拒绝输出 Junction 前不得写链接目标');
  } finally {
    for (const link of links) rmSync(link, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});
