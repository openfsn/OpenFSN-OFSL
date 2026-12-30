// materialize-delivery-scope 测试共享静态输入文件清单夹具。
import { nativeBinaryArtifactSpecs } from '../../scripts/native/native-artifact-specs.mjs';

export const foundationInputContents = {
  'dist/cpp_sdk/foundation/Foundation.hpp': '#pragma once\n#include "SecureRandom.hpp"\n',
  'dist/cpp_sdk/foundation/SecureRandom.hpp': '#pragma once\nnamespace openfsn::foundation { class SecureRandom final {}; }\n',
  'dist/ts/foundation/Foundation.ts': "export { SecureRandom } from './SecureRandom.js';\n",
  'dist/ts/foundation/Foundation.js': "export { SecureRandom } from './SecureRandom.js';\n",
  'dist/ts/foundation/Foundation.d.ts': "export { SecureRandom } from './SecureRandom.js';\n",
  'dist/ts/foundation/SecureRandom.ts': 'export class SecureRandom {}\n',
  'dist/ts/foundation/SecureRandom.js': 'export class SecureRandom {}\n',
  'dist/ts/foundation/SecureRandom.d.ts': 'export declare class SecureRandom {}\n',
};

export const runtimeHeaderInputs = [
  'cpp/runtime/ofsn_alloc.h',
  'cpp/runtime/ofsn_authority.h',
  'cpp/runtime/ofsn_context.h',
  'cpp/runtime/ofsn_runtime_debug.h',
  'cpp/runtime/ofsn_policy.h',
  'cpp/runtime/ofsn_runtime.h',
  'cpp/runtime/ofsn_random.h',
  'cpp/runtime/ofsn_security_limits.h',
  'cpp/runtime/ofsn_status.h',
];

export const foundationInputs = [
  ...runtimeHeaderInputs,
  'cpp/runtime/ofsn_abi.h',
  'dist/cpp_sdk/foundation/Foundation.hpp',
  'dist/cpp_sdk/foundation/SecureRandom.hpp',
  'dist/cpp_sdk/foundation/Foundation.cpp',
  'dist/cpp_sdk/foundation/Foundation.sources.json',
  'dist/wasm/foundation/foundation.wasm',
  'dist/wasm/foundation/foundation.js',
  'dist/wasm/foundation/exports.cmake',
  'dist/ts/foundation/Foundation.ts',
  'dist/ts/foundation/Foundation.js',
  'dist/ts/foundation/Foundation.d.ts',
  'dist/ts/foundation/SecureRandom.ts',
  'dist/ts/foundation/SecureRandom.js',
  'dist/ts/foundation/SecureRandom.d.ts',
  'dist/ts/foundation/package.json',
  'packages/ofsl-runtime/dist/index.js',
  'packages/ofsl-runtime/dist/index.d.ts',
  'packages/ofsl-runtime/dist/canonicalJson.js',
  'packages/ofsl-runtime/package.json',
];

export const numericInputs = [
  'cpp/c_api/ofsn_numeric.h',
  ...runtimeHeaderInputs,
  'dist/cpp_sdk/numeric/Numeric.hpp',
  'dist/cpp_sdk/numeric/NumericTypes.hpp',
  'dist/cpp_sdk/numeric/Numeric.cpp',
  'dist/cpp_sdk/numeric/Numeric.part-000.cpp',
  'dist/cpp_sdk/numeric/Numeric.support.hpp',
  'dist/cpp_sdk/numeric/Numeric.support.part-000.inc',
  'dist/cpp_sdk/numeric/Numeric.sources.json',
  'dist/wasm/numeric/numeric.wasm',
  'dist/wasm/numeric/numeric.js',
  'dist/wasm/numeric/exports.cmake',
  'dist/ts/numeric/Numeric.ts',
  'dist/ts/numeric/Numeric.js',
  'dist/ts/numeric/Numeric.d.ts',
  'dist/ts/numeric/NumericTypes.ts',
  'dist/ts/numeric/NumericTypes.js',
  'dist/ts/numeric/NumericTypes.d.ts',
  'dist/ts/numeric/package.json',
];

export function nativeInputs(unit, cppSdkMode) {
  return nativeBinaryArtifactSpecs({ unit, cppSdkMode }).map((spec) => spec.path);
}

export const cryptoInputs = [
  'cpp/c_api/ofsn_crypto_primitives.h',
  ...runtimeHeaderInputs,
  'dist/cpp_sdk/crypto_primitives/CryptoPrimitives.hpp',
  'dist/cpp_sdk/crypto_primitives/CryptoPrimitivesTypes.hpp',
  'dist/cpp_sdk/crypto_primitives/CryptoPrimitives.cpp',
  'dist/cpp_sdk/crypto_primitives/CryptoPrimitives.sources.json',
  'dist/wasm/crypto_primitives/crypto_primitives.wasm',
  'dist/wasm/crypto_primitives/crypto_primitives.js',
  'dist/wasm/crypto_primitives/exports.cmake',
  'dist/ts/crypto_primitives/CryptoPrimitives.ts',
  'dist/ts/crypto_primitives/CryptoPrimitives.js',
  'dist/ts/crypto_primitives/CryptoPrimitives.d.ts',
  'dist/ts/crypto_primitives/package.json',
  'packages/ofsl-runtime/dist/index.js',
  'packages/ofsl-runtime/package.json',
];
