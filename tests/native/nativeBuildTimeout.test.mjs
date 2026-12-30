import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS,
  resolveNativeCmakeBuildTimeout,
} from '../../scripts/native/native-build-timeout.mjs';

test('Native CMake 冷构建默认预算覆盖大型第三方源码编译', () => {
  assert.equal(DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS, 700_000);
  assert.equal(resolveNativeCmakeBuildTimeout({}), 700_000);
});

test('Native CMake 构建预算允许由受控环境变量覆盖', () => {
  assert.equal(resolveNativeCmakeBuildTimeout({
    OPENFSN_NATIVE_CMAKE_BUILD_TIMEOUT_MS: '600000',
  }), 600_000);
});

test('Native CMake 构建预算对无效输入快速失败', () => {
  for (const value of ['0', '-1', '1.5', 'abc', '9007199254740992']) {
    assert.throws(
      () => resolveNativeCmakeBuildTimeout({ OPENFSN_NATIVE_CMAKE_BUILD_TIMEOUT_MS: value }),
      /必须是正整数毫秒值|超出安全整数范围/,
    );
  }
});
