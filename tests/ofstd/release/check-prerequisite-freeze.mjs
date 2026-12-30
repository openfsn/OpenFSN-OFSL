import {
  loadLivePrerequisiteInputs,
  prepareFreezeRecord,
  RELEASE_FREEZE_RECORD_PATH,
  validateReleaseFreezeRecord,
  writeFreezeRecord,
} from './release-prerequisite-freeze-model.mjs';

const shouldWrite = process.argv.includes('--write');
const shouldRefresh = process.argv.includes('--refresh');
const context = loadLivePrerequisiteInputs();

if (shouldWrite && shouldRefresh) {
  console.error('[OFSTD v1 prerequisite freeze] NO-GO --write 与 --refresh 不能同时使用');
  process.exitCode = 1;
} else if (shouldWrite || shouldRefresh) {
  const result = prepareFreezeRecord({
    context,
    mode: shouldRefresh ? 'refresh' : 'write',
  });
  if (result.status !== 'GO') {
    console.error(`[OFSTD v1 prerequisite freeze] NO-GO ${result.reasons.join(' | ')}`);
    process.exitCode = 1;
  } else {
    writeFreezeRecord(result.record);
    const operation = shouldRefresh ? 'REFRESHED' : 'FROZEN';
    console.log(`[OFSTD v1 prerequisite freeze] ${operation} source=${result.record.sourceCommit} record=${RELEASE_FREEZE_RECORD_PATH}`);
  }
} else {
  const result = validateReleaseFreezeRecord(context);
  console.log(`[OFSTD v1 prerequisite freeze] ${result.status} source=${result.sourceCommit ?? 'missing'} head=${result.currentCommit ?? 'unknown'}`);
  if (result.status !== 'GO') {
    for (const reason of result.reasons) console.error(`[OFSTD v1 prerequisite freeze] ${reason}`);
    process.exitCode = 1;
  }
}
