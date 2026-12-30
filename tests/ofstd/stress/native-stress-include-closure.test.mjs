import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { resolveOfslOutputLayout } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../../framework/temp-root.mjs';
import * as nativeStress from './native-stress-runner.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

test('两组 Native stress 的 SDK include 必须解析到唯一 canonical JSON 头', async (t) => {
  const fixtureRoot = mkRepoTempDir(repoRoot, ['tests', 'ofstd', 'stress'], 'native-include-closure');
  t.after(() => cleanupRepoTempDir(repoRoot, fixtureRoot));
  writeFileSync(resolve(fixtureRoot, 'README.md'), '# Native stress include 闭包夹具\n\n本回归独占，结束时由原临时目录 owner 清理。\n', 'utf8');
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: fixtureRoot, mode: 'development' });
  for (const [moduleName, surface] of Object.entries({ memory_buffer: 'MemoryBuffer', collections: 'Collections', synchronization: 'Synchronization', execution: 'Execution' })) {
    const directory = resolve(layout.paths.generated, 'cpp_sdk', moduleName);
    mkdirSync(directory, { recursive: true });
    writeFileSync(resolve(directory, `${surface}.cpp`), '#include "ofstd_canonical_json.h"\n', 'utf8');
    writeFileSync(resolve(directory, `${surface}.sources.json`), `${JSON.stringify({
      format: 'ofsl.cpp-sdk-sources.v1', module: moduleName, surface,
      sources: [`${surface}.cpp`], privateSupport: [],
    })}\n`, 'utf8');
  }

  const groups = nativeStress.resolveNativeStressGroups(repoRoot, layout);
  assert.deepEqual(groups.map(({ id }) => id), ['resources', 'execution']);
  const canonicalHeader = realpathSync(resolve(repoRoot, 'cpp/core/ofstd/ofstd_canonical_json.h'));
  for (const group of groups) {
    await t.test(group.id, () => {
      const resolvedHeaders = group.includePaths
        .map((directory) => resolve(directory, 'ofstd_canonical_json.h'))
        .filter(existsSync)
        .map((path) => realpathSync(path));
      assert.deepEqual(resolvedHeaders, [canonicalHeader], `${group.id} 必须从真实 include 搜索路径解析到源码 owner 的唯一头文件`);
    });
  }
});

test('同次 Native 构建只编译一次公共输入，并分别链接两支独立 EXE', (t) => {
  const fixture = createBuildFixture(t);
  const deadline = Date.now() + 90_000;
  let buildRoot;
  const result = nativeStress.withNativeStressBuild(repoRoot, fixture.groups, deadline, (builtGroups) => {
    assert.deepEqual(builtGroups.map(({ id }) => id), ['resources', 'execution']);
    assert.equal(new Set(builtGroups.map(({ executable }) => executable)).size, 2);
    buildRoot = builtGroups[0].cwd;
    assert.ok(builtGroups.every(({ executable, cwd }) => cwd === buildRoot && existsSync(executable)));
    return '原两支 driver';
  }, fixture.dependencies);

  assert.equal(result, '原两支 driver');
  assert.equal(existsSync(buildRoot), false, '消费完成后只回收本次构建目录');
  assert.ok(fixture.commands.every((command) => command.deadline === deadline), '编译与链接不得重置 deadline');
  const compiles = fixture.commands.filter(({ args }) => args.includes('/c'));
  const links = fixture.commands.filter(({ args }) => args.includes('/link'));
  assert.equal(links.length, 2);
  for (const source of new Set(fixture.groups.flatMap(({ sources }) => sources))) {
    assert.equal(compiles.filter(({ args }) => args.includes(source)).length, 1, `${source} 每次 run 只编一次`);
  }
  for (const command of compiles) {
    assert.equal(command.executable, 'cl.exe');
    assert.deepEqual(command.args.slice(0, 8), ['/nologo', '/std:c++20', '/EHsc', '/utf-8', '/W4', '/WX', '/MP4', '/c'],
      '全部对象保持同一编译器 flags、默认 CRT 与 /MP4');
  }
  for (const group of fixture.groups) {
    const link = links.find(({ args }) => args.some((arg) => arg.endsWith(`ofstd_stress_${group.id}.exe`)));
    const objects = link.args.filter((arg) => arg.endsWith('.obj'));
    assert.equal(objects.length, group.sources.length, '每支 EXE 只链接该组完整闭包，每个公共对象恰好一次');
    assert.equal(new Set(objects).size, objects.length);
    for (const source of group.sources) {
      assert.equal(objects.filter((object) => basename(object) === `${basename(source, '.cpp')}.obj`).length, 1);
    }
  }
  const commonObject = links[0].args.find((arg) => arg.endsWith('common.obj'));
  assert.ok(links[1].args.includes(commonObject), '两支 EXE 链接本次同一公共对象');
});

test('Native 源 basename 相同也必须生成独立对象且不交叉链接私有 driver', (t) => {
  const fixture = createBuildFixture(t, { sameBasename: true });
  const secondCommon = resolve(fixture.root, 'other', 'common.cpp');
  for (const group of fixture.groups) group.sources.push(secondCommon);
  nativeStress.withNativeStressBuild(repoRoot, fixture.groups, Date.now() + 90_000, () => {}, fixture.dependencies);
  const compiles = fixture.commands.filter(({ args }) => args.includes('/c'));
  const links = fixture.commands.filter(({ args }) => args.includes('/link'));
  const privateObjects = links.map(({ args }) => args.find((arg) => arg.endsWith('driver.obj')));
  assert.equal(new Set(privateObjects).size, 2, '同名私有源必须隔离对象路径');
  assert.ok(compiles.length >= 2, 'MSVC 同批 /Fo 目录不得让同名源覆盖对象');
  assert.ok(links.every(({ args }, index) => !args.includes(privateObjects[1 - index])));
  for (const { args } of links) {
    const commonObjects = args.filter((arg) => arg.endsWith('common.obj'));
    assert.equal(new Set(commonObjects).size, 2, '公共源同 basename 也必须隔离且每支链接两个对象');
  }
});

test('Native 公共编译在总 deadline 过期时不得启动编译器，且仍回收本次目录', (t) => {
  const fixture = createBuildFixture(t);
  let consumed = false;
  const tempParent = resolve(repoRoot, 'temp/tests/ofstd/stress');
  const before = readdirSync(tempParent).filter((name) => name.startsWith('native-stress-build-'));
  assert.throws(() => nativeStress.withNativeStressBuild(repoRoot, fixture.groups, Date.now() - 1, () => {
    consumed = true;
  }, fixture.dependencies), /Native stress 环境初始化在总 deadline 前未开始/u);
  assert.equal(consumed, false);
  assert.equal(fixture.captures.length, 0, '过期前不得启动 vcvars');
  assert.equal(fixture.commands.length, 0, '过期前不得启动编译器');
  assert.deepEqual(readdirSync(tempParent).filter((name) => name.startsWith('native-stress-build-')), before);
});

test('Native 公共编译只使用共有 include 闭包，私有源保留各自原搜索序列', (t) => {
  const fixture = createBuildFixture(t);
  for (const group of fixture.groups) {
    const privateInclude = resolve(fixture.root, `${group.id}-include`);
    mkdirSync(privateInclude);
    writeFileSync(resolve(privateInclude, 'private.h'), '// 分组私有头\n', 'utf8');
    group.includePaths.unshift(privateInclude);
  }
  nativeStress.withNativeStressBuild(repoRoot, fixture.groups, Date.now() + 90_000, () => {}, fixture.dependencies);
  for (const command of fixture.commands.filter(({ args }) => args.includes('/c'))) {
    const includes = command.args.filter((arg) => arg.startsWith('/I')).map((arg) => arg.slice(2));
    const privateGroup = fixture.groups.find(({ sources }) => command.args.includes(sources[1]));
    assert.deepEqual(includes, privateGroup ? privateGroup.includePaths : [resolve(fixture.root, 'include')],
      '公共对象不扩大 include 可见面，私有对象不合并两组 include 语义');
  }
});

test('Native 只捕获一次环境，初始化消费原 deadline 余量且仅向结构化 cl 传递环境', (t) => {
  const fixture = createBuildFixture(t);
  let now = 1_000;
  t.mock.method(Date, 'now', () => now);
  const output = [];
  const writeMock = t.mock.method(process.stdout, 'write', (text) => { output.push(text); return true; });
  nativeStress.withNativeStressBuild(repoRoot, fixture.groups, 90_000, (groups) => {
    assert.ok(readdirSync(groups[0].cwd).every((name) => !name.endsWith('.cmd') && !name.endsWith('.json')),
      '不得落盘完整环境或逐命令 vcvars 脚本');
  }, {
    ...fixture.dependencies,
    captureEnvironment: (options) => {
      assert.equal(options.timeout, 89_000, '初始化 timeout 必须来自已消耗的原 deadline 余量');
      assert.equal(options.temporaryDirectory, options.cwd);
      assert.strictEqual(options.env, process.env);
      now += 250;
      return fixture.dependencies.captureEnvironment(options);
    },
  });
  writeMock.mock.restore();
  assert.equal(fixture.captures.length, 1);
  assert.ok(fixture.commands.every(({ executable, args, env, deadline }) => executable === 'cl.exe'
    && Array.isArray(args) && env === fixture.nativeEnv && deadline === 90_000));
  assert.ok(!output.join('').includes(fixture.nativeEnv.OFSL_TEST_ENV_MARKER), '不输出完整环境或其中值');
});

test('Native 环境初始化耗尽原 deadline 后不得开始编译', (t) => {
  const fixture = createBuildFixture(t);
  let now = 1_000;
  t.mock.method(Date, 'now', () => now);
  assert.throws(() => nativeStress.withNativeStressBuild(repoRoot, fixture.groups, 90_000, () => {}, {
    ...fixture.dependencies,
    captureEnvironment: (options) => {
      now = 90_001;
      return fixture.dependencies.captureEnvironment(options);
    },
  }), /Native stress 环境初始化耗尽总 deadline/u);
  assert.equal(fixture.commands.length, 0);
  assert.equal(existsSync(fixture.captures[0].cwd), false);
});

for (const failureStage of ['environment', 'compile', 'link', 'consume']) {
  test(`Native ${failureStage} 失败保留原错误并回收本次公共对象与两支 EXE`, (t) => {
    const fixture = createBuildFixture(t);
    const failure = new Error(`${failureStage} 原错误`);
    let buildRoot;
    assert.throws(() => nativeStress.withNativeStressBuild(repoRoot, fixture.groups, Date.now() + 90_000, () => {
      throw failure;
    }, {
      ...fixture.dependencies,
      captureEnvironment: (options) => {
        buildRoot = options.cwd;
        if (failureStage === 'environment') throw failure;
        return fixture.dependencies.captureEnvironment(options);
      },
      run: (command) => {
        buildRoot = command.cwd;
        if ((failureStage === 'compile' && command.args.includes('/c')) || (failureStage === 'link' && command.args.includes('/link'))) throw failure;
        return fixture.run(command);
      },
    }), (error) => error === failure);
    assert.ok(buildRoot);
    assert.equal(existsSync(buildRoot), false);
  });
}

function createBuildFixture(t, { sameBasename = false } = {}) {
  const root = mkRepoTempDir(repoRoot, ['tests', 'ofstd', 'stress'], 'compile-fixture');
  t.after(() => cleanupRepoTempDir(repoRoot, root));
  writeFileSync(resolve(root, 'README.md'), '# Native 编译去重回归夹具\n\n本测试独占，结束后按原临时目录机制清理。\n', 'utf8');
  const include = resolve(root, 'include');
  mkdirSync(include);
  writeFileSync(resolve(include, 'shared.h'), '// 同一个头 owner\n', 'utf8');
  const common = resolve(root, 'common.cpp');
  const groups = ['resources', 'execution'].map((id) => ({
    id,
    sources: [common, resolve(root, `${id} source`, sameBasename ? 'driver.cpp' : `${id}.cpp`)],
    includePaths: [include],
  }));
  const commands = [];
  const captures = [];
  const nativeEnv = { PATH: 'fixture-msvc-path', OFSL_TEST_ENV_MARKER: '测试环境值不得输出' };
  const fixture = {
    root, groups, commands, captures, nativeEnv,
    run: (command) => {
      assert.equal(command.executable, 'cl.exe', '编译与链接应直接启动结构化 cl，不能重复调用 vcvars');
      commands.push(command);
      if (command.args.includes('/c')) {
        const directory = command.args.find((arg) => arg.startsWith('/Fo:')).slice(4);
        for (const source of command.args.filter((arg) => arg.endsWith('.cpp'))) {
          writeFileSync(resolve(directory, `${basename(source, '.cpp')}.obj`), 'fixture-object');
        }
      } else {
        writeFileSync(command.args.find((arg) => arg.startsWith('/Fe:')).slice(4), 'fixture-exe');
      }
      return { stdout: '', stderr: '' };
    },
  };
  fixture.dependencies = {
    vcvars: 'fixture-vcvars.cmd', run: fixture.run,
    captureEnvironment: (options) => { captures.push(options); return nativeEnv; },
  };
  return fixture;
}
