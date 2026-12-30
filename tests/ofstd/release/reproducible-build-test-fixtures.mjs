// 集中导出可复用测试夹具，防止验收测试复制生产入口的判定逻辑。
import { readFileSync } from 'node:fs';
import {
  buildNpmInvocation,
  main,
  RELEASE_VERSION,
  runReproducibleBuild,
  validateAcceptancePreflight,
  validateCleanCheckoutStatus,
} from './check-reproducible-build.mjs';
import {
  compileTypeScriptProject,
  loadManagedTypeScript,
  resolveLocalTypeScriptCompiler,
} from '../../../scripts/sdk/build-sdk.mjs';
export { compileTypeScriptProject, loadManagedTypeScript, resolveLocalTypeScriptCompiler };
export * as buildSdk from '../../../scripts/sdk/build-sdk.mjs';
import {
  REQUIRED_SNAPSHOT_SCOPE,
  compareLaneSnapshots,
  compareReleaseUnitSets,
  createRunId,
  EXTERNAL_MANAGED_EMSDK_VERSION,
  normalizeSnapshotPath,
  requiredReproducibleBuildCommands as requiredReproducibleBuildCommandsModel,
  validateEmscriptenToolchain,
  validateRunLayout as validateRunLayoutModel,
  validateReproducibleBuild,
} from './reproducible-build-model.mjs';
export {
  buildNpmInvocation,
  main,
  RELEASE_VERSION,
  runReproducibleBuild,
  validateAcceptancePreflight,
  validateCleanCheckoutStatus,
  REQUIRED_SNAPSHOT_SCOPE,
  compareLaneSnapshots,
  compareReleaseUnitSets,
  createRunId,
  EXTERNAL_MANAGED_EMSDK_VERSION,
  normalizeSnapshotPath,
  validateEmscriptenToolchain,
  validateReproducibleBuild,
};

export const REPO_ROOT = 'D:/repo';
export const FIXTURE_RELEASE_VERSION = '1.0.0';
export const REPRO_ROOT = `D:/repo/temp/ofstd-release/${FIXTURE_RELEASE_VERSION}/repro`;
export const RUN_ROOT = `${REPRO_ROOT}/run-${'a'.repeat(12)}-1700000000000`;
export const SANDBOX_ROOT = RUN_ROOT;
export const CANDIDATE_ID = 'repro-fixture';
export const HASH_A = 'a'.repeat(64);
export const HASH_B = 'b'.repeat(64);
export const EXTERNAL_MANAGED_TOOL_SOURCE = 'EXTERNAL_MANAGED_TOOL';
export const MANAGED_TOOLS_ROOT = 'D:/repo/temp/tools';
export const MANAGED_ROOT = `${MANAGED_TOOLS_ROOT}/typescript-5.9.3`;
export const MANAGED_COMPILER = `${MANAGED_ROOT}/bin/tsc`;
export const EMSDK_ROOT = 'D:/repo/temp/tools/emsdk-6.0.1';
export const EMSCRIPTEN_ROOT = `${EMSDK_ROOT}/upstream/emscripten`;
export const EMSCC = `${EMSCRIPTEN_ROOT}/emcc.exe`;
export const EMSXX = `${EMSCRIPTEN_ROOT}/em++.exe`;
export const EMSCRIPTEN_TOOLCHAIN = `${EMSCRIPTEN_ROOT}/cmake/Modules/Platform/Emscripten.cmake`;
export const CHECKER_SOURCE = readFileSync(new URL('./check-reproducible-build.mjs', import.meta.url), 'utf8');
export const MODEL_SOURCE = readFileSync(new URL('./reproducible-build-model.mjs', import.meta.url), 'utf8');
export const BUILD_SDK_SOURCE = [
  readFileSync(new URL('../../../scripts/sdk/build-sdk.mjs', import.meta.url), 'utf8'),
  readFileSync(new URL('../../../scripts/sdk/build-sdk-toolchain.mjs', import.meta.url), 'utf8'),
].join('\n');
export const TYPESCRIPT_COMPILER_SOURCE = readFileSync(new URL('../../../scripts/sdk/typeScriptCompiler.mjs', import.meta.url), 'utf8');
export const INDEPENDENT_INSTALL_SOURCE = readFileSync(new URL('../../../tests/build/check-independent-install.mjs', import.meta.url), 'utf8');
export const PREPARE_LANE_SOURCE = CHECKER_SOURCE.slice(
  CHECKER_SOURCE.indexOf('function prepareLane'),
  CHECKER_SOURCE.indexOf('\nfunction ', CHECKER_SOURCE.indexOf('function prepareLane') + 1),
);

export function requiredReproducibleBuildCommands(options = {}) {
  return requiredReproducibleBuildCommandsModel({ version: FIXTURE_RELEASE_VERSION,
    outputRoot: `${SANDBOX_ROOT}/lane-a/temp/repro-output`, candidateId: CANDIDATE_ID, ...options });
}

export function validateRunLayout(options = {}) {
  return validateRunLayoutModel({ version: FIXTURE_RELEASE_VERSION, ...options });
}

export function managedEmscriptenToolchain(overrides = {}) {
  return {
    source: EXTERNAL_MANAGED_TOOL_SOURCE,
    version: EXTERNAL_MANAGED_EMSDK_VERSION,
    root: EMSDK_ROOT,
    emscriptenRoot: EMSCRIPTEN_ROOT,
    emcc: EMSCC,
    emxx: EMSXX,
    emcmakeToolchain: EMSCRIPTEN_TOOLCHAIN,
    env: {
      EMSDK: EMSDK_ROOT,
      EMCC: EMSCC,
      EMXX: EMSXX,
    },
    ...overrides,
  };
}

export function managedToolchain(overrides = {}) {
  return {
    source: EXTERNAL_MANAGED_TOOL_SOURCE,
    root: MANAGED_ROOT,
    compilerPath: MANAGED_COMPILER,
    version: '5.9.3',
    treeSha256: HASH_A,
    hasLink: false,
    hasReparsePoint: false,
    ...overrides,
  };
}

export function managedLane(id, hash = HASH_A) {
  return lane(id, `${SANDBOX_ROOT}/${id}`, {
    typescriptSource: EXTERNAL_MANAGED_TOOL_SOURCE,
    typescriptRoot: MANAGED_ROOT,
    typescriptCompilerPath: MANAGED_COMPILER,
    typescriptVersion: '5.9.3',
    typescriptTreeSha256: hash,
  });
}

export function inspectDirectory() {
  return {
    exists: true,
    isDirectory: true,
    isSymbolicLink: false,
    isJunction: false,
  };
}

export function snapshot(hash = HASH_A) {
  return {
    scope: [...REQUIRED_SNAPSHOT_SCOPE],
    files: REQUIRED_SNAPSHOT_SCOPE.map((scope, index) => ({
      scope,
      path: `snapshot/${scope}/file-${index}.bin`,
      sha256: hash,
    })),
    units: ['foundation'],
  };
}

export function lane(id, sandboxPath, overrides = {}) {
  const outputRoot = `${sandboxPath}/temp/repro-output`;
  const commands = requiredReproducibleBuildCommands({ version: FIXTURE_RELEASE_VERSION, outputRoot }).map((spec) => ({
    command: 'node',
    args: [...spec.args],
  }));
  return {
    id,
    sandboxPath,
    outputRoot,
    layoutBinding: { sourceRoot: sandboxPath, outputBaseRoot: outputRoot, mode: 'release', candidateId: CANDIDATE_ID },
    buildArgs: commands.flatMap((command) => [command.command, ...command.args]),
    commands,
    preexistingPaths: [],
    snapshot: snapshot(),
    ...overrides,
  };
}

export function validRequest(overrides = {}) {
  return {
    repoRoot: REPO_ROOT,
    reproRoot: REPRO_ROOT,
    runRoot: RUN_ROOT,
    inspectPath: inspectDirectory,
    lanes: [
      lane('lane-a', `${SANDBOX_ROOT}/lane-a`),
      lane('lane-b', `${SANDBOX_ROOT}/lane-b`),
    ],
    releaseUnits: ['foundation'],
    version: FIXTURE_RELEASE_VERSION,
    candidateId: CANDIDATE_ID,
    ...overrides,
  };
}

export function normalizeLayoutPath(path) {
  return String(path).replaceAll('\\', '/').replace(/\/$/, '').toLowerCase();
}

export function layoutInspector(entries = {}) {
  const normalizedEntries = new Map(Object.entries(entries).map(([path, value]) => [normalizeLayoutPath(path), value]));
  return (path) => normalizedEntries.get(normalizeLayoutPath(path)) ?? { exists: false };
}
