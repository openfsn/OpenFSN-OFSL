import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

import { runNativeFixture } from '../../scripts/native/run-with-vcvars.mjs';

const root = resolve(import.meta.dirname, '../..');
const source = resolve(root, 'tests/platform/native/cpu_list_apple_helper_smoke.cpp');

test('P005 macOS/iOS CPU provider 以可控 sysctl fixture 编译并映射字段', { skip: process.platform !== 'win32' }, () => {
  const temp = resolve(root, 'temp/platform-p005-apple-helper');
  const fakeSysctlDirectory = resolve(temp, 'sys');
  mkdirSync(fakeSysctlDirectory, { recursive: true });
  writeFileSync(resolve(fakeSysctlDirectory, 'sysctl.h'), [
    '#ifndef OPENFSN_TEST_SYS_SYSCTL_H_',
    '#define OPENFSN_TEST_SYS_SYSCTL_H_',
    '#include <cstddef>',
    'extern "C" int sysctlbyname(const char*, void*, std::size_t*, void*, std::size_t);',
    '#endif',
    '',
  ].join('\n'), 'utf8');
  try {
    for (const host of [
      { name: 'macos', source: resolve(root, 'cpp/pal/hardware/macos/cpu_list_macos.cpp'), define: '' },
      { name: 'ios', source: resolve(root, 'cpp/pal/hardware/ios/cpu_list_ios.cpp'), define: '/DOFSL_TEST_IOS=1' },
    ]) {
      const result = runNativeFixture({
        cwd: root,
        sources: [source, host.source],
        includeDirectories: [temp, root],
        output: resolve(temp, `cpu_list_${host.name}_helper_smoke.exe`),
        label: `P005 ${host.name} CPU helper smoke`,
        env: { ...process.env, CL: [process.env.CL, host.define].filter(Boolean).join(' ') },
      });
      assert.equal(result.compile.status, 0, result.compile.stderr || result.compile.stdout);
      assert.equal(result.run?.status, 0, result.run?.stderr || result.run?.stdout);
      assert.match(result.run?.stdout ?? '', /P005_CPU_LIST_APPLE_HELPER_OK/u);
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
