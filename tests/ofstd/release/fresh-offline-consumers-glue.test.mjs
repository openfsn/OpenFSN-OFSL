import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { repoRoot } from '../../../scripts/release/lib/release-utils.mjs';
import { scanFreshTree } from './fresh-offline-consumers-io.mjs';

const environment = `var getEnvStrings = () => {
  if (!getEnvStrings.strings) {
    // Default values.
    var lang = (globalThis.navigator?.language ?? 'C').replace('-', '_') + '.UTF-8';
    var env = {
      'USER': 'web_user',
      'LOGNAME': 'web_user',
      'PATH': '/',
      'PWD': '/',
      'HOME': '/home/web_user',
      'LANG': lang,
      '_': getExecutableName()
    };
  }
};`;
const directories = `createDefaultDirectories() {
  FS.mkdir('/tmp');
  FS.mkdir('/home');
  FS.mkdir('/home/web_user');
}`;
const generatedHome = `${environment}\n${directories}\n`;

function withGlueFixture(action) {
  const root = mkdtempSync(resolve(repoRoot, 'temp', 'fresh-consumer-glue-'));
  writeFileSync(resolve(root, 'README.md'), '本目录由 glue 路径扫描回归创建，测试后清理。\n', 'utf8');
  try {
    action(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function withSample(root, path, text, action) {
  const file = resolve(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text, 'utf8');
  try {
    action();
  } finally {
    rmSync(file);
  }
}

test('scanner 在正式同名物化路径及 tgz glue 路径接受精确虚拟 HOME 片段', () => {
  withGlueFixture((root) => {
    for (const path of [
      'modules/atomic/wasm/atomic.js',
      'package/modules/deterministic_random/wasm/deterministic_random.js',
      'package/atomic.wasm.js',
      'package/units/atomic/atomic.wasm.js',
    ]) {
      for (const text of [environment, directories, generatedHome]) {
        withSample(root, path, text, () => {
          assert.deepEqual(scanFreshTree(root, path, repoRoot).violations, []);
        });
      }
    }
  });
});

test('scanner 的物化 glue 识别不得放开其他 JS、目录或不匹配的单元名', () => {
  withGlueFixture((root) => {
    for (const path of [
      'ordinary.js',
      'package/wasm/atomic.js',
      'modules/atomic/wasm/ordinary.js',
      'modules/atomic/js/atomic.js',
      'other/atomic/wasm/atomic.js',
      'modules/atomic/wasm/binary.js',
    ]) {
      withSample(root, path, generatedHome, () => {
        assert.throws(() => scanFreshTree(root, path, repoRoot), /absolute path/);
      });
    }
  });
});

test('scanner 在正式物化 glue 内仍拒绝真实路径和额外虚拟 HOME', () => {
  withGlueFixture((root) => {
    const leaks = [
      `${generatedHome}const leaked = '/home/web_user';`,
      `${generatedHome}const leaked = '/home/developer/build';`,
      `${generatedHome}const leaked = 'D:/developer/build';`,
      `${generatedHome}${String.raw`const leaked = '\\server\share';`}`,
      `${generatedHome}const leaked = '${repoRoot.replaceAll('\\', '/')}';`,
      environment.replace("'/home/web_user'", "'/home/developer/build'"),
      directories.replace("'/home/web_user'", "'/home/developer/build'"),
      environment.replace('getEnvStrings.strings', 'unrelated.strings'),
      directories.replace('createDefaultDirectories', 'unrelatedDirectories'),
      directories.replace('createDefaultDirectories', 'prefixcreateDefaultDirectories'),
    ];
    for (const text of leaks) {
      withSample(root, 'modules/atomic/wasm/atomic.js', text, () => {
        assert.throws(() => scanFreshTree(root, 'materialized-leak', repoRoot), /absolute path|workspace path/);
      });
    }
    for (const text of [
      '{"home":"/home/web_user"}\n',
      '{"dependencies":{"bad":"workspace:*"}}\n',
      '{"dependencies":{"bad":"file:../sibling"}}\n',
      '{"sources":["../../../../../../sibling/source.ts"]}\n',
    ]) {
      withSample(root, 'modules/atomic/wasm/package.json', text, () => {
        assert.throws(() => scanFreshTree(root, 'metadata-leak', repoRoot), /absolute path|path dependency|sibling source path/);
      });
    }
  });
});
