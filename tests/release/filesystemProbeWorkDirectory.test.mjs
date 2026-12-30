import assert from 'node:assert/strict';
import { lstatSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';
import { runNativeFixture } from '../../scripts/native/run-with-vcvars.mjs';

test('filesystem 探针原子认领独占目录并保留所有碰撞项', { timeout: 90_000 }, (t) => {
  const root = resolve(import.meta.dirname, '../..');
  const driver = readFileSync(resolve(root, 'tests/coverage/filesystem/cpp_main.cpp'), 'utf8');
  const start = driver.indexOf('std::filesystem::path createProbeWorkDirectory(');
  const end = driver.indexOf('\nvoid setProviderRoot(', start);
  assert.ok(start >= 0 && end > start, '必须测试 driver 自身的目录认领实现');
  assert.match(driver, /const auto repoTemp = createProbeWorkDirectory\(/u);
  const work = mkRepoTempDir(root, ['p42-filesystem-release-probe-fix-20261019'], 'owner-collision');
  try {
    const target = resolve(work, 'link-target');
    const link = resolve(work, 'claims/release-filesystem-coverage-cpp-collision-2');
    mkdirSync(target);
    mkdirSync(resolve(work, 'claims'));
    writeFileSync(resolve(target, 'sentinel'), 'preserve-link-target', 'utf8');
    let linked = false;
    try {
      symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir');
      linked = true;
    } catch (error) {
      if (!['EPERM', 'EACCES', 'ENOSYS', 'ENOTSUP'].includes(error.code)) throw error;
      t.diagnostic(`目录链接碰撞未验证：${error.code}`);
    }
    const source = resolve(work, 'owner.cpp');
    writeFileSync(source, `#include <cassert>
#include <filesystem>
#include <fstream>
#include <stdexcept>
#include <string>
${driver.slice(start, end)}
int main() {
  namespace fs = std::filesystem;
  const auto parent = fs::current_path() / "claims";
  fs::create_directories(parent / "release-filesystem-coverage-cpp-collision-0");
  std::ofstream(parent / "release-filesystem-coverage-cpp-collision-0" / "sentinel") << "preserve";
  std::ofstream(parent / "release-filesystem-coverage-cpp-collision-1") << "preserve-file";
  const auto first = createProbeWorkDirectory(parent, "collision");
  const auto second = createProbeWorkDirectory(parent, "collision");
  assert(first == parent / "release-filesystem-coverage-cpp-collision-${linked ? 3 : 2}");
  assert(second == parent / "release-filesystem-coverage-cpp-collision-${linked ? 4 : 3}");
  fs::remove_all(first);
  fs::remove_all(second);
  std::string value;
  std::ifstream(parent / "release-filesystem-coverage-cpp-collision-0" / "sentinel") >> value;
  assert(value == "preserve");
  std::ifstream(parent / "release-filesystem-coverage-cpp-collision-1") >> value;
  assert(value == "preserve-file");
  for (unsigned index = 0; index < 128; ++index) {
    fs::create_directory(parent / ("release-filesystem-coverage-cpp-exhausted-" + std::to_string(index)));
  }
  bool rejected = false;
  try { (void)createProbeWorkDirectory(parent, "exhausted"); }
  catch (const std::runtime_error&) { rejected = true; }
  assert(rejected);
  for (unsigned index = 0; index < 128; ++index) {
    assert(fs::is_directory(parent / ("release-filesystem-coverage-cpp-exhausted-" + std::to_string(index))));
  }
  assert(!fs::exists(parent / "release-filesystem-coverage-cpp-exhausted-128"));
}
`, 'utf8');
    const result = runNativeFixture({
      cwd: work,
      sources: [source],
      output: resolve(work, process.platform === 'win32' ? 'owner.exe' : 'owner'),
      label: 'filesystem 探针目录碰撞保护',
    });
    assert.equal(result.compile.status, 0, `${result.compile.stdout}\n${result.compile.stderr}`);
    assert.equal(result.run?.status, 0, `${result.run?.stdout}\n${result.run?.stderr}`);
    if (linked) {
      assert.ok(lstatSync(link).isSymbolicLink(), '碰撞链接必须保留');
      assert.equal(realpathSync(link), realpathSync(target));
      assert.equal(readFileSync(resolve(target, 'sentinel'), 'utf8'), 'preserve-link-target');
      t.diagnostic(`目录链接与目标均保留：${link}`);
    }
  } finally {
    cleanupRepoTempDir(root, work);
  }
});
