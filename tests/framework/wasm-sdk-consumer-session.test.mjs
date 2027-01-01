import assert from 'node:assert/strict';
import test from 'node:test';

import { runReleaseProcess } from '../../scripts/release/lib/release-utils.mjs';

const consumers = [
  ['../collections/checkRuntimeMatrix.mjs', 'runCollectionsRuntimeMatrix'],
  ['../execution/wasm/runtimeSmoke.mjs', 'runExecutionWasmSmoke'],
  ['../execution/checkRuntime.mjs', 'runExecutionRuntime'],
];

for (const [path, entry] of consumers) {
  test(`${entry} 导入无执行副作用且拒绝伪 session 与已过期 deadline`, () => {
    const source = `
      import assert from 'node:assert/strict';
      import { mock } from 'node:test';
      const unexpected = () => { throw new Error('导入或拒绝阶段不得创建临时目录'); };
      mock.module(${JSON.stringify(new URL('./temp-root.mjs', import.meta.url).href)}, {
        namedExports: { mkRepoTempDir: unexpected, mkRepoTempDirIn: unexpected,
          cleanupRepoTempDir: unexpected },
      });
      const consumer = await import(${JSON.stringify(new URL(path, import.meta.url).href)});
      assert.equal(typeof consumer.${entry}, 'function');
      const options = { outputLayout: { paths: {} }, wasmSdkBuildSession: {} };
      await assert.rejects(consumer.${entry}(options), /缺少本次正式 producer 成功来源/u);
      await assert.rejects(consumer.${entry}({ deadline: 0 }), /deadline/u);
    `;
    const child = runReleaseProcess(process.execPath, ['--experimental-test-module-mocks', '--input-type=module', '-e', source], {
      cwd: new URL('../..', import.meta.url), timeout: 30_000,
    });
    assert.equal(child.error, undefined);
    assert.equal(child.status, 0, `${child.stdout}\n${child.stderr}`);
    assert.equal(child.stdout, '', '导入与前置拒绝不得污染 parity JSON stdout');
  });
}

test('Execution 同进程 Native 失败保留 stdout/stderr，独立入口保持 inherit', () => {
  const source = `
    import assert from 'node:assert/strict';
    import * as fs from 'node:fs';
    import { mock } from 'node:test';
    mock.module('node:fs', { namedExports: { ...fs, existsSync: () => true } });
    const calls = [];
    // 为 run-with-vcvars 的静态命名导入提供隔离占位，仅覆写受测同步接口。
    mock.module('node:child_process', { namedExports: {
      spawn: () => { throw new Error('测试夹具禁止调用未受测异步进程接口'); },
      spawnSync(command, args, options) {
        calls.push(options);
        return options.stdio === 'inherit' ? { status: 0 } :
          { status: 3, stdout: 'native stdout detail', stderr: 'native stderr detail' };
      },
    } });
    const sessionUrl = ${JSON.stringify(new URL('./wasm-sdk-build-session.mjs', import.meta.url).href)};
    const sessionOwner = await import(sessionUrl);
    mock.module(sessionUrl, {
      namedExports: { ...sessionOwner, assertWasmSdkBuildSession() {} },
    });
    const { runExecutionRuntime } = await import(${JSON.stringify(new URL('../execution/checkRuntime.mjs', import.meta.url).href)});
    const options = { skipBuild: true, adapters: ['cpp'],
      outputLayout: { paths: { libraries: 'unused' } } };
    await assert.rejects(runExecutionRuntime({ ...options, wasmSdkBuildSession: {} }),
      (error) => /native stdout detail/u.test(error.message) && /native stderr detail/u.test(error.message));
    assert.equal(calls[0].stdio, 'pipe');
    assert.equal(calls[0].maxBuffer, 16 * 1024 * 1024);
    assert.ok(calls[0].timeout > 0);
    assert.equal(await runExecutionRuntime(options), 1);
    assert.equal(calls[1].stdio, 'inherit');
  `;
  const child = runReleaseProcess(process.execPath, ['--experimental-test-module-mocks', '--input-type=module', '-e', source], {
    cwd: new URL('../..', import.meta.url), timeout: 30_000,
  });
  assert.equal(child.error, undefined);
  assert.equal(child.status, 0, `${child.stdout}\n${child.stderr}`);
  assert.equal(child.stdout, '');
});
