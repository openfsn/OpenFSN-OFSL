import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

import { runNativeFixture } from '../../scripts/native/run-with-vcvars.mjs';

const root = resolve(import.meta.dirname, '../..');
const smokeSource = resolve(root, 'tests/platform/native/capability_list_windows_smoke.cpp');
const providerSource = resolve(root, 'cpp/pal/platform/windows/capability_list_windows.cpp');
const includeDirectory = resolve(root, 'cpp/pal/platform/windows');

test('P025 Windows CapabilityProvider 真实编译并运行', { skip: process.platform !== 'win32' }, () => {
  assert.equal(existsSync(smokeSource), true, '缺少 Windows P025 smoke fixture');
  assert.equal(existsSync(providerSource), true, '缺少 Windows P025 provider');
  const output = resolve(root, 'temp/platform-p025-windows/capability_list_windows_smoke.exe');
  const result = runNativeFixture({
    cwd: root,
    sources: [smokeSource, providerSource],
    includeDirectories: [includeDirectory],
    output,
    label: 'P025 Windows CapabilityProvider smoke',
  });
  assert.equal(result.compile.status, 0, result.compile.stderr || result.compile.stdout);
  assert.equal(result.run?.status, 0, result.run?.stderr || result.run?.stdout);
  assert.match(result.run?.stdout ?? '', /P025_CAPABILITY_WINDOWS_OK/u);
});
