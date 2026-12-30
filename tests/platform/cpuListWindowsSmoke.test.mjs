import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

import { runNativeFixture } from '../../scripts/native/run-with-vcvars.mjs';

const root = resolve(import.meta.dirname, '../..');
const smokeSource = resolve(root, 'tests/platform/native/cpu_list_windows_smoke.cpp');
const providerSource = resolve(root, 'cpp/pal/hardware/windows/cpu_list_windows.cpp');
const includeDirectory = resolve(root, 'cpp/pal/hardware/windows');

test('P005 Windows CPUListProvider 真实编译并运行', { skip: process.platform !== 'win32' }, () => {
  assert.equal(existsSync(smokeSource), true, '缺少 Windows P005 smoke fixture');
  assert.equal(existsSync(providerSource), true, '缺少 Windows P005 provider');
  const output = resolve(root, 'temp/platform-p005-windows/cpu_list_windows_smoke.exe');
  const result = runNativeFixture({
    cwd: root,
    sources: [smokeSource, providerSource],
    includeDirectories: [includeDirectory],
    output,
    linkLibraries: ['advapi32.lib'],
    label: 'P005 Windows CPUListProvider smoke',
  });
  assert.equal(result.compile.status, 0, result.compile.stderr || result.compile.stdout);
  assert.equal(result.run?.status, 0, result.run?.stderr || result.run?.stdout);
  assert.match(result.run?.stdout ?? '', /P005_CPU_LIST_WINDOWS_OK/u);
});
