import { assertSupportedReleaseModule } from '../module-profiles.mjs';
import { buildOfstdFormalProfile } from './ofstd-formal-profile.mjs';
import { readRepositoryVersion } from '../../lib/ofsl-contract-utils.mjs';
import { SCHEMA_VALIDATE_ARGS } from '../../lib/schema-validate-args.mjs';
import { RELEASE_ELIGIBLE_MODULES } from './release-eligible-modules.mjs';

export { RELEASE_ELIGIBLE_MODULES, SCHEMA_VALIDATE_ARGS };

const PRE_BASELINE_COMMAND_GATE_NAMES = Object.freeze(new Set(['schema', 'compiler', 'generator', 'registry']));
const NON_MODULE_FORMAL_GATE_NAMES = Object.freeze(new Set([
  ...PRE_BASELINE_COMMAND_GATE_NAMES,
  'baseline',
  'release-commit-binding',
]));

// 命令型 gate 定义与 package.json scripts 对齐，集中保留固定参数和阻断码。
export const COMMAND_GATES = [
  { name: 'schema', steps: [{ path: 'scripts/schema/validate-ofsl-schemas.mjs', args: [...SCHEMA_VALIDATE_ARGS] }], code: 'SCHEMA_INVALID' },
  { name: 'compiler', steps: [{ path: 'scripts/compiler/compile-dsl.mjs', args: ['--check', '--profile', 'v2'] }], code: 'COMPILER_CHECK_FAILED' },
  {
    name: 'generator',
    steps: [
      { path: 'scripts/generator/generate-from-idl.mjs', args: ['--check'] },
      { path: 'scripts/generator/check-template-contracts.mjs', args: [] },
    ],
    code: 'GENERATOR_CHECK_FAILED',
  },
  { name: 'registry', steps: [{ path: 'scripts/quality/check-sdk-target-registry.mjs', args: [] }], code: 'GENERATOR_CHECK_FAILED' },
];

// 具备正式 release 门禁资格的模块集合与对应 gate 编排的唯一 SSOT。
export const RELEASE_MODULE_GATE_SPECS = Object.freeze({
  crypto: ({ reuseValidatedBuild }) => [
    { name: 'native', steps: [{ path: 'tests/crypto/check-crypto-native.mjs', args: reuseValidatedBuild ? ['--run-only'] : [] }], code: 'TEST_MATRIX_FAILED' },
    { name: 'wasm', steps: [{ path: 'tests/crypto/check-crypto-wasm.mjs', args: reuseValidatedBuild ? ['--run-only'] : [] }], code: 'TEST_MATRIX_FAILED' },
    { name: 'crosslang', steps: [{ path: 'tests/framework/matrix-runner.mjs', args: ['crypto'] }], code: 'TEST_MATRIX_FAILED' },
  ],
  database: ({ version, reuseValidatedBuild, deliveryRoot }) => [
    {
      name: 'database-sdk',
      steps: [
        { path: 'scripts/tooling/pack-codegen-kit.mjs', args: ['--release-version', version] },
        { path: 'scripts/sdk/pack.mjs', args: ['--module', 'database', '--validation-snapshot', '--skip-clean', ...(reuseValidatedBuild ? ['--reuse-validated-build'] : []), '--release-version', version] },
        { path: 'scripts/sdk/materialize-delivery.mjs', args: ['--module', 'database', '--skip-build', '--release-version', version, '--delivery-root', deliveryRoot ?? `temp/delivery-candidates/${version}/database`] },
        { path: 'tests/build/check-independent-install.mjs', args: ['--version', version, '--module', 'database'] },
      ],
      code: 'TEST_MATRIX_FAILED',
    },
    { name: 'database-native', steps: [{ path: 'tests/framework/matrix-runner.mjs', args: ['database', '--adapter=cpp', '--adapter-deadline-ms=10000'] }], code: 'TEST_MATRIX_FAILED' },
    { name: 'database-web-opfs', steps: [{ path: 'tests/database/wasm/checkDatabaseWebOpfs.mjs', args: ['--delivery-root', deliveryRoot ?? `temp/delivery-candidates/${version}/database`] }], code: 'TEST_MATRIX_FAILED' },
  ],
  filesystem: ({ version, reuseValidatedBuild, deliveryRoot }) => [
    { name: 'filesystem-offline-repro', steps: [{ path: 'tests/sdk/runFilesystemOfflineReleaseSmoke.mjs', args: [] }], code: 'TEST_MATRIX_FAILED' },
    {
      name: 'filesystem-sdk',
      steps: [
        { path: 'scripts/tooling/pack-codegen-kit.mjs', args: ['--release-version', version] },
        { path: 'scripts/sdk/pack.mjs', args: ['--module', 'filesystem', '--validation-snapshot', '--skip-clean', ...(reuseValidatedBuild ? ['--reuse-validated-build'] : []), '--release-version', version] },
        { path: 'scripts/sdk/materialize-delivery.mjs', args: ['--module', 'filesystem', '--skip-build', '--release-version', version, '--delivery-root', deliveryRoot ?? `temp/delivery-candidates/${version}/filesystem`] },
        { path: 'tests/build/check-independent-install.mjs', args: ['--version', version, '--module', 'filesystem'] },
      ],
      code: 'TEST_MATRIX_FAILED',
    },
    { name: 'filesystem-native', steps: [{ path: 'tests/framework/matrix-runner.mjs', args: ['filesystem', '--adapter=cpp'] }], code: 'TEST_MATRIX_FAILED' },
    { name: 'filesystem-wasm', steps: [{ path: 'tests/framework/matrix-runner.mjs', args: ['filesystem', '--adapter=wasm'] }], code: 'TEST_MATRIX_FAILED' },
    { name: 'filesystem-cross-language', steps: [{ path: 'tests/modules/filesystem/check-matrix.mjs', args: [] }], code: 'TEST_MATRIX_FAILED' },
  ],
  foundation: ({ version, reuseValidatedBuild, deliveryRoot }) =>
    buildOfstdFormalProfile(version, { reuseValidatedBuild, deliveryRoot })
      .filter((gate) => !NON_MODULE_FORMAL_GATE_NAMES.has(gate.name)),
  logger: () => [
    { name: 'logger-matrix', steps: [{ path: 'tests/framework/matrix-runner.mjs', args: ['logger', '--build'] }], code: 'TEST_MATRIX_FAILED' },
  ],
});

const SPEC_KEYS = Object.keys(RELEASE_MODULE_GATE_SPECS).sort();
const ELIGIBLE_KEYS = [...RELEASE_ELIGIBLE_MODULES].sort();
if (JSON.stringify(SPEC_KEYS) !== JSON.stringify(ELIGIBLE_KEYS)) {
  throw new Error(`RELEASE_MODULE_GATE_SPECS 与 RELEASE_ELIGIBLE_MODULES 不一致：specs=[${SPEC_KEYS.join(', ')}] eligible=[${ELIGIBLE_KEYS.join(', ')}]`);
}

export function listReleaseEligibleModules() {
  return [...RELEASE_ELIGIBLE_MODULES];
}

export function commandGatesForModule(moduleName, version = readRepositoryVersion(), { deliveryRoot = null } = {}) {
  const canonicalModuleName = assertSupportedReleaseModule(moduleName);
  if (canonicalModuleName !== 'foundation') return COMMAND_GATES;
  return buildOfstdFormalProfile(version, { deliveryRoot })
    .filter((gate) => PRE_BASELINE_COMMAND_GATE_NAMES.has(gate.name));
}

export function moduleCommandGates(moduleName, version, { reuseValidatedBuild = false, deliveryRoot = null } = {}) {
  moduleName = assertSupportedReleaseModule(moduleName);
  const buildGates = RELEASE_MODULE_GATE_SPECS[moduleName];
  if (!buildGates) {
    throw new Error(`release audit gates are not defined for module: ${moduleName}`);
  }
  return buildGates({ version, reuseValidatedBuild, deliveryRoot });
}
