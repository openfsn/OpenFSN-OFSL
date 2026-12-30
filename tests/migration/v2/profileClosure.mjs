import assert from 'node:assert/strict';

import { buildModuleStagePlan } from '../../../scripts/build/build-all.mjs';
import { buildProfileCommands, resolveProfiles } from '../../../scripts/build/build-active-profiles.mjs';
import { loadModulesRegistry } from '../../../scripts/generator/load-sdk-targets.mjs';
import { sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';

const REQUIRED_PROFILES = Object.freeze(['ofstd', 'crypto', 'filesystem', 'logger']);

export function buildProfileClosureEvidence({ version = '2.0.0', registry = loadModulesRegistry() } = {}) {
  const resolved = resolveProfiles(REQUIRED_PROFILES, registry);
  const profiles = resolved.map((profile) => {
    const releasePlan = buildModuleStagePlan({ version, module: profile.name });
    const delivery = buildProfileCommands(profile.name, version).map((stage) => ({
      name: stage.name,
      script: normalize(stage.args[0]),
      module: valueAfter(stage.args, '--module'),
    }));
    return {
      profile: profile.name,
      kind: profile.kind,
      contractUnits: [...profile.moduleNames],
      releaseModule: releasePlan.releaseModule,
      sdkProfile: releasePlan.sdkProfile,
      focusedStages: releasePlan.stages
        .filter((stage) => stage.name.startsWith('test:'))
        .map((stage) => ({ name: stage.name, argv: [...stage.nodeArgs] })),
      delivery,
      releaseGate: releasePlan.stages
        .filter((stage) => ['pack:sdk', 'materialize:sdk', 'artifact:install-smoke', 'check:release'].includes(stage.name))
        .map((stage) => ({ name: stage.name, argv: [...stage.nodeArgs] })),
    };
  });
  const evidence = {
    schemaVersion: 'ofsl-v2-profile-closure-1',
    version,
    profiles,
  };
  return { ...evidence, closureDigest: sha256OfCanonicalJson(evidence) };
}

export function validateProfileClosureEvidence(evidence) {
  assert.equal(evidence?.schemaVersion, 'ofsl-v2-profile-closure-1', 'profile closure schemaVersion 无效');
  assert.equal(evidence.closureDigest, sha256OfCanonicalJson(withoutField(evidence, 'closureDigest')),
    'profile closure digest 漂移');
  assert.deepEqual(evidence.profiles.map((profile) => profile.profile), REQUIRED_PROFILES,
    'profile closure required profile 集合或顺序漂移');
  for (const profile of evidence.profiles) {
    assert.ok(profile.contractUnits.length > 0, `profile closure ${profile.profile} 缺少 contract units`);
    assert.equal(profile.sdkProfile, profile.profile, `profile closure ${profile.profile} SDK fallback`);
    assert.deepEqual(profile.delivery.map((stage) => stage.name), ['pack', 'materialize'],
      `profile closure ${profile.profile} delivery stage 漂移`);
    assert.equal(profile.delivery.every((stage) => stage.module === profile.profile), true,
      `profile closure ${profile.profile} delivery fallback`);
    assert.deepEqual(profile.releaseGate.map((stage) => stage.name),
      ['pack:sdk', 'materialize:sdk', 'artifact:install-smoke', 'check:release'],
      `profile closure ${profile.profile} release gate 不完整`);
  }
  const logger = evidence.profiles.find((profile) => profile.profile === 'logger');
  assert.ok(logger, 'profile closure 缺少 logger');
  assert.equal(logger.releaseModule, 'logger', 'logger release module fallback');
  assert.deepEqual(logger.contractUnits, ['logger'], 'logger contract unit fallback');
  assert.deepEqual(logger.focusedStages.map((stage) => stage.name), ['test:matrix:logger'],
    'logger focused stage fallback');
  assert.deepEqual(logger.focusedStages[0].argv,
    ['tests/framework/matrix-runner.mjs', 'logger', '--build'],
    'logger focused command fallback');
}

function valueAfter(argv, flag) {
  const index = argv.indexOf(flag);
  return index === -1 ? null : argv[index + 1] ?? null;
}

function normalize(value) {
  return String(value).replaceAll('\\', '/');
}

function withoutField(value, field) {
  const { [field]: _removed, ...rest } = value;
  return rest;
}
