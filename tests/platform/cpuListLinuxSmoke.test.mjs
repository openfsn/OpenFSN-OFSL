import assert from 'node:assert/strict';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

import { runTestProcess } from '../framework/run-test-process.mjs';

const root = resolve(import.meta.dirname, '../..');
const fixture = resolve(root, 'tests/platform/native/cpu_list_linux_smoke.cpp');
const provider = resolve(root, 'cpp/pal/hardware/linux/cpu_list_linux.cpp');
const explicitWsl = process.platform === 'win32' && process.env.OFSL_TEST_WSL_LINUX === '1';

test('P005 Linux CPUListProvider 真实编译并读取当前 Linux 宿主', {
  skip: process.platform !== 'linux' && !explicitWsl,
}, () => {
  assert.equal(existsSync(fixture), true, '缺少 Linux P005 smoke fixture');
  assert.equal(existsSync(provider), true, '缺少 Linux P005 provider');
  const outputDirectory = resolve(root, 'temp/platform-p005-linux');
  const output = resolve(outputDirectory, 'cpu_list_linux_smoke');
  mkdirSync(outputDirectory, { recursive: true });
  try {
    const compiler = explicitWsl ? 'wsl.exe' : 'c++';
    const prefix = explicitWsl ? ['-d', 'Ubuntu', '--'] : [];
    const nativePath = explicitWsl ? toWslPath : (value) => value;
    const compile = runTestProcess(compiler, [
      ...prefix,
      ...(explicitWsl ? ['c++'] : []),
      '-std=gnu++20',
      '-Wall',
      '-Wextra',
      '-Werror',
      `-I${nativePath(root)}`,
      nativePath(fixture),
      nativePath(provider),
      '-o',
      nativePath(output),
    ], { cwd: root, encoding: 'utf8' });
    assert.equal(compile.status, 0, [compile.error?.message, compile.stdout, compile.stderr].filter(Boolean).join('\n'));
    const run = runTestProcess(explicitWsl ? compiler : output, explicitWsl ? [...prefix, nativePath(output)] : [], {
      cwd: root,
      encoding: 'utf8',
    });
    assert.equal(run.status, 0, [run.error?.message, run.stdout, run.stderr].filter(Boolean).join('\n'));
    assert.match(run.stdout, /P005_CPU_LIST_LINUX_OK/u);
  } finally {
    rmSync(outputDirectory, { recursive: true, force: true });
  }
});

function toWslPath(value) {
  const match = /^([A-Za-z]):[\\/](.*)$/u.exec(value);
  if (!match) return value.replaceAll('\\', '/');
  return `/mnt/${match[1].toLowerCase()}/${match[2].replaceAll('\\', '/')}`;
}
