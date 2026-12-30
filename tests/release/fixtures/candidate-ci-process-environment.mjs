// 在独立进程校验 Windows 环境键的原始拼写和值，避免污染测试宿主。
import assert from 'node:assert/strict';
import { captureCandidateCiEnvironmentArgs, parseCandidateCiEnvironmentArgs, restoreCandidateCiEnvironment } from '../../../scripts/release/lib/candidate-release-gates.mjs';
import { ciStagesForLayout, recordValidatedCiBuildProfiles } from '../../../scripts/ci/ofsl-ci.mjs';
import { resolveOfslOutputLayout } from '../../../scripts/lib/ofsl-output-layout.mjs';

const marker = 'OPENFSN_VALIDATED_BUILD_PROFILES';
const previous = JSON.parse(process.argv[2]);
for (const name of Object.keys(process.env)) if (name.toUpperCase() === marker) delete process.env[name];
if (previous !== null) process.env.OpenFsn_Validated_Build_Profiles = previous;
process.env.CI_ENVIRONMENT_REGRESSION = 'unaffected';

const original = { ...process.env };
const context = parseCandidateCiEnvironmentArgs(captureCandidateCiEnvironmentArgs(process.env));
const layout = resolveOfslOutputLayout({ sourceRoot: process.cwd(), mode: 'release', candidateId: 'environment-regression' });
const requiredStages = ciStagesForLayout({ profile: 'full', layout })
  .map((stage) => typeof stage === 'string' ? stage : stage.name);
recordValidatedCiBuildProfiles({ executionComplete: true, requiredStages, executedStages: requiredStages, verifiedReusedStages: [] });
const registered = { ...process.env };
const restored = restoreCandidateCiEnvironment(context);
assert.deepEqual(restored, original);
assert.deepEqual({ ...process.env }, registered);
assert.equal(restored.CI_ENVIRONMENT_REGRESSION, 'unaffected');
console.log(JSON.stringify({ entries: Object.entries(restored).filter(([name]) => name.toUpperCase() === marker), registered: process.env[marker] }));
