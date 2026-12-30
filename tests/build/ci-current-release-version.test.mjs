import assert from 'node:assert/strict';
import test from 'node:test';

import {
  OFSL_FULL_STAGE_NAMES,
  OFSTD_CONSUMER_STAGE,
  OFSTD_RELEASE_VERSION,
} from '../../scripts/ci/ofsl-ci.mjs';
import { readRepositoryVersion } from '../../scripts/lib/ofsl-contract-utils.mjs';

const repositoryVersion = readRepositoryVersion();

test('OFSTD consumer lane 使用唯一当前 repo release version，且不在pack前进入full CI', () => {
  assert.equal(OFSTD_RELEASE_VERSION, repositoryVersion);
  assert.deepEqual(OFSTD_CONSUMER_STAGE, {
    name: 'test:ofstd-consumer',
    command: process.execPath,
    args: ['tests/ofstd/consumer/check-fresh-offline.mjs', '--release-version', repositoryVersion],
  });
  assert.equal(OFSL_FULL_STAGE_NAMES.includes('test:ofstd-consumer'), false);
  assert.notEqual(OFSTD_RELEASE_VERSION, '0.8.0');
});
