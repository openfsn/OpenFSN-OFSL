// storage V2 Core focused 验收入口：链接仓内原版 Botan 3 与 storage 完整源码，验证锚点与加密边界。
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, openSync, readSync, closeSync, readdirSync, rmSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';

import { runNativeFixture } from '../../../scripts/native/run-with-vcvars.mjs';
import { resolveOfslOutputLayout } from '../../../scripts/lib/ofsl-output-layout.mjs';

const repoRoot = resolve(import.meta.dirname, '..', '..', '..');
const tempRoot = resolve(repoRoot, 'temp');
mkdirSync(tempRoot, { recursive: true });
const tempDirectory = mkdtempSync(resolve(tempRoot, 'storage-core-v2-'));
const relativeTempDirectory = relative(tempRoot, tempDirectory);
const executableName = process.platform === 'win32' ? 'storage-core-v2.exe' : 'storage-core-v2';

function isValidArchive(filePath) {
  const st = statSync(filePath);
  // 完整含 AES-GCM/PBKDF2 的 Botan 3 静态库远大于 5MB，且以 COFF/ar magic "!<arch>\n" 开头。
  if (st.size < 5 * 1024 * 1024) return false;
  const fd = openSync(filePath, 'r');
  try {
    const header = Buffer.alloc(8);
    const n = readSync(fd, header, 0, 8, 0);
    return n === 8 && header.toString('ascii') === '!<arch>\n';
  } finally {
    closeSync(fd);
  }
}

function findFullBotanBuild(layout) {
  const buildDir = resolve(layout.paths.runRoot, 'build');
  if (!existsSync(buildDir)) return null;
  const libFileName = process.platform === 'win32' ? 'botan.lib' : 'libbotan.a';
  const candidates = [];
  for (const entry of readdirSync(buildDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const botanRoot = resolve(buildDir, entry.name, 'third_party', 'botan');
    const includeDir = resolve(botanRoot, 'build', 'include', 'public');
    const aeadHeader = resolve(includeDir, 'botan', 'aead.h');
    const pwdhashHeader = resolve(includeDir, 'botan', 'pwdhash.h');
    const libPath = resolve(botanRoot, libFileName);
    if (existsSync(aeadHeader) && existsSync(pwdhashHeader) && existsSync(libPath) && isValidArchive(libPath)) {
      candidates.push({ includeDir, libPath, mtimeMs: statSync(libPath).mtimeMs });
    }
  }
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return candidates[0] ?? null;
}

const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot });
const botan = findFullBotanBuild(layout);
assert.ok(
  botan,
  '未找到含 AES-GCM/PBKDF2 的原版 Botan 3 构建产物；请先执行 node scripts/native/build-module-native.mjs --module storage',
);

const sources = [
  'tests/storage/native/storage_core_test.cpp',
  'cpp/core/storage/storage_core.cpp',
  'cpp/core/storage/storage_persistence.cpp',
  'cpp/core/storage/storage_generated_core_anchor.cpp',
  'cpp/core/binary/binary_core.cpp',
].map((path) => resolve(repoRoot, path));

try {
  assert.ok(
    relativeTempDirectory !== ''
      && relativeTempDirectory !== '..'
      && !relativeTempDirectory.startsWith(`..${sep}`)
      && !isAbsolute(relativeTempDirectory),
    'Storage Core fixture output must stay inside temp/',
  );
  const result = runNativeFixture({
    cwd: repoRoot,
    sources,
    includeDirectories: [
      resolve(repoRoot, 'cpp/core/storage'),
      resolve(repoRoot, 'cpp/core/crypto'),
      resolve(repoRoot, 'cpp/core/binary'),
      resolve(repoRoot, 'cpp/core/ofstd'),
      resolve(repoRoot, 'cpp/c_api'),
      resolve(repoRoot, 'cpp/runtime'),
    ],
    systemIncludeDirectories: [botan.includeDir],
    linkLibraries: process.platform === 'win32'
      ? [botan.libPath, 'bcrypt.lib', 'crypt32.lib', 'user32.lib', 'ws2_32.lib']
      : [botan.libPath],
    output: resolve(tempDirectory, executableName),
    label: 'Storage V2 Core focused test',
    compileTimeout: 60_000,
    runTimeout: 30_000,
  });
  assert.equal(result.compile.status, 0,
    [result.compile.error?.message, result.compile.stdout, result.compile.stderr].filter(Boolean).join('\n'));
  assert.ok(result.run, 'Storage Core 编译成功后必须返回运行结果');
  assert.equal(result.run.status, 0,
    [result.run.error?.message, result.run.stdout, result.run.stderr].filter(Boolean).join('\n'));
  if (result.run.stdout) process.stdout.write(result.run.stdout);
  if (result.run.stderr) process.stderr.write(result.run.stderr);
} finally {
  rmSync(tempDirectory, { recursive: true, force: true });
}
