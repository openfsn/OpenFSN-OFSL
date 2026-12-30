#!/usr/bin/env node
// Linux C/C++ SDK 交付规则验收：锁住 CMake 产物到 SDK 唯一交付根的映射。
import assert from 'node:assert/strict';
import {
  nativeBinaryArtifactSpecs,
  nativeDemoArtifactSpec,
} from '../../scripts/native/native-artifact-specs.mjs';

const libraries = nativeBinaryArtifactSpecs({
  unit: 'fixture',
  platform: 'linux',
  arch: 'x64',
  cppSdkMode: 'separate',
  linkage: 'both',
});
assert.deepEqual(
  libraries.map(({ path, deliveryKind, deliveryDirectory, role }) => ({
    path,
    deliveryKind,
    deliveryDirectory,
    role,
  })),
  [
    {
      path: 'build/native/fixture/libofsl_fixture.so',
      deliveryKind: 'bin',
      deliveryDirectory: 'linux-x64',
      role: 'shared-library',
    },
    {
      path: 'build/native/fixture/libofsl_fixture_static.a',
      deliveryKind: 'lib',
      deliveryDirectory: 'linux-x64',
      role: 'static-library',
    },
    {
      path: 'build/native/runtime/libofsl_runtime.a',
      deliveryKind: 'lib',
      deliveryDirectory: 'linux-x64',
      role: 'runtime-static-library',
    },
    {
      path: 'build/native/fixture/libofsl_fixture_cpp_sdk_static.a',
      deliveryKind: 'lib',
      deliveryDirectory: 'linux-x64',
      role: 'cpp-sdk-static-library',
    },
  ],
);
assert.deepEqual(
  nativeDemoArtifactSpec({
    unit: 'fixture',
    platform: 'linux',
    arch: 'x64',
  }),
  {
    path: 'build/native/fixture/ofsl_fixture_demo',
    kind: 'native',
    module: 'fixture',
    platform: 'linux',
    arch: 'x64',
    role: 'demo-executable',
    deliveryKind: 'bin',
    deliveryDirectory: 'linux-x64',
  },
);

console.log('[sdk-linux-native-delivery-rules] PASS');
