import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DeferredCompletionStore,
  DeferredStatus,
  DeferredOperationState,
} from '@openfsn/ofsl-runtime/deferredCompletion';
import { runNativeDeferredCompletion } from './native/deferredCompletionTestRunner.mjs';

// WHY：Native 与 JS 必须共享同一组作用域、代际和生命周期事件，避免各自模拟出不同语义。
const DEFERRED_VECTOR = Object.freeze({
  id: 'deferred-completion-scope-v2',
  ownerBase: 11,
  firstGeneration: 7,
  nextGeneration: 8,
  firstKey: 'alpha',
  sharedKey: 'same-key',
  independentA: 'a',
  independentB: 'b',
  cancelKey: 'cancel',
  destroyKey: 'destroy',
  generationKey: 'generation',
  forgedKey: 'forged',
  disposeKey: 'dispose',
  raceKey: 'race',
  raceCancelKey: 'race-cancel',
  raceDestroyKey: 'race-destroy',
});

export async function runVector(vector = DEFERRED_VECTOR) {
  const events = [];
  let releases = 0;
  const store = new DeferredCompletionStore({
    ownerToken: vector.ownerBase,
    generation: vector.firstGeneration,
    onRelease: () => { releases += 1; },
  });
  const first = store.begin(vector.firstKey);
  assert.equal(first.status, DeferredStatus.OK);
  const takenRequest = store.requestTake(first.request);
  assert.equal(takenRequest.status, DeferredStatus.OK);
  await Promise.resolve();
  const reentry = store.begin(vector.firstKey, takenRequest.scope);
  events.push(`reentry:${reentry.status}`);
  assert.equal(reentry.status, DeferredStatus.BUSY);
  events.push(`complete:${store.complete(takenRequest.scope, 'ready')}`);
  events.push(`duplicate:${store.complete(takenRequest.scope, 'late')}`);
  const result = store.take(first.waiter);
  events.push(`take:${result.status}`);
  events.push(`late:${store.complete(takenRequest.scope, 'too-late')}`);
  events.push(`release:${releases}`);
  assert.equal(result.state, DeferredOperationState.CONSUMED);
  assert.equal(result.value, 'ready');

  let sharedReleases = 0;
  const shared = new DeferredCompletionStore({
    ownerToken: vector.ownerBase + 1,
    generation: 3,
    onRelease: () => { sharedReleases += 1; },
  });
  const sharedOne = shared.begin(vector.sharedKey);
  const sharedTwo = shared.begin(vector.sharedKey);
  const sharedThree = shared.begin(vector.sharedKey);
  events.push(`sameKeyShared:${sharedOne.request.requestToken === sharedTwo.request.requestToken}`);
  events.push(`sharedCancel:${shared.cancel(sharedOne.waiter)}`);
  const sharedPoll = shared.poll(sharedTwo.waiter);
  events.push(`sharedStillPending:${sharedPoll.status === DeferredStatus.OK && sharedPoll.state === DeferredOperationState.PENDING}`);
  const sharedScope = shared.requestTake(sharedTwo.request).scope;
  events.push(`sharedComplete:${shared.complete(sharedScope, 'shared')}`);
  const sharedTakeTwo = shared.take(sharedTwo.waiter);
  const sharedTakeThree = shared.take(sharedThree.waiter);
  assert.equal(sharedTakeTwo.value, 'shared');
  assert.equal(sharedTakeThree.value, 'shared');
  events.push(`sharedTake:${sharedTakeTwo.status},${sharedTakeThree.status}`);
  events.push(`sharedRelease:${sharedReleases}`);

  const independent = new DeferredCompletionStore({ ownerToken: vector.ownerBase + 2, generation: 1 });
  const independentA = independent.begin(vector.independentA);
  const independentB = independent.begin(vector.independentB);
  events.push(`independentKeys:${independentA.request.requestToken !== independentB.request.requestToken}`);
  const independentScopeA = independent.requestTake(independentA.request).scope;
  const independentScopeB = independent.requestTake(independentB.request).scope;
  events.push(`independentComplete:${independent.complete(independentScopeA, 'a')},${independent.complete(independentScopeB, 'b')}`);
  assert.equal(independent.take(independentA.waiter).value, 'a');
  assert.equal(independent.take(independentB.waiter).value, 'b');

  let cancelledReleases = 0;
  const cancelled = new DeferredCompletionStore({
    ownerToken: vector.ownerBase + 3,
    generation: 2,
    onRelease: () => { cancelledReleases += 1; },
  });
  const cancelledRequest = cancelled.begin(vector.cancelKey);
  const cancelledScope = cancelled.requestTake(cancelledRequest.request).scope;
  events.push(`cancel:${cancelled.cancel(cancelledRequest.waiter)}`);
  events.push(`cancelLate:${cancelled.complete(cancelledScope, 'late')}`);
  events.push(`cancelRelease:${cancelledReleases}`);

  let destroyedReleases = 0;
  const destroyed = new DeferredCompletionStore({
    ownerToken: vector.ownerBase + 4,
    generation: 4,
    onRelease: () => { destroyedReleases += 1; },
  });
  const destroyedRequest = destroyed.begin(vector.destroyKey);
  const destroyedScope = destroyed.requestTake(destroyedRequest.request).scope;
  events.push(`destroy:${destroyed.destroy(destroyedRequest.request)}`);
  events.push(`destroyLate:${destroyed.complete(destroyedScope, 'late')}`);
  events.push(`destroyRelease:${destroyedReleases}`);

  let generationReleases = 0;
  const generationStore = new DeferredCompletionStore({
    ownerToken: vector.ownerBase + 5,
    generation: vector.firstGeneration,
    onRelease: () => { generationReleases += 1; },
  });
  const oldGeneration = generationStore.begin(vector.generationKey);
  const oldScope = generationStore.requestTake(oldGeneration.request).scope;
  events.push(`generationChange:${generationStore.setGeneration(vector.nextGeneration)}`);
  const oldGenerationComplete = generationStore.complete(oldScope, 'old');
  const oldGenerationResult = generationStore.take(oldGeneration.waiter);
  assert.equal(oldGenerationResult.value, 'old');
  events.push(`generationComplete:${oldGenerationComplete}`);
  const newGeneration = generationStore.begin(vector.generationKey);
  assert.notEqual(oldGeneration.request.requestToken, newGeneration.request.requestToken);
  const newScope = generationStore.requestTake(newGeneration.request).scope;
  const newGenerationComplete = generationStore.complete(newScope, 'new');
  const newGenerationResult = generationStore.take(newGeneration.waiter);
  assert.equal(newGenerationResult.value, 'new');
  events.push(`generationNewComplete:${newGenerationComplete}`);
  events.push(`generationRelease:${generationReleases}`);

  const forged = new DeferredCompletionStore({ ownerToken: vector.ownerBase + 6, generation: 1 });
  const forgedRequest = forged.begin(vector.forgedKey);
  const forgedScope = forged.requestTake(forgedRequest.request).scope;
  events.push(`forgedOwner:${forged.complete({ ...forgedScope, ownerToken: vector.ownerBase + 99 }, 'bad')}`);
  events.push(`forgedGeneration:${forged.complete({ ...forgedScope, generation: 2 }, 'bad')}`);
  events.push(`forgedRequest:${forged.complete({ ...forgedScope, requestToken: forgedScope.requestToken + 99 }, 'bad')}`);
  events.push(`forgedCausal:${forged.complete({ ...forgedScope, causalToken: forgedScope.causalToken + 99 }, 'bad')}`);
  events.push(`forgedRelease:${forged.dispose()}`);

  const disposed = new DeferredCompletionStore({ ownerToken: vector.ownerBase + 7, generation: 1 });
  const disposedRequest = disposed.begin(vector.disposeKey);
  const disposedScope = disposed.requestTake(disposedRequest.request).scope;
  events.push(`dispose:${disposed.dispose()}`);
  events.push(`disposeLate:${disposed.complete(disposedScope, 'late')}`);
  events.push(`disposeAgain:${disposed.dispose()}`);

  const race = new DeferredCompletionStore({ ownerToken: vector.ownerBase + 8, generation: 1 });
  const raceRequest = race.begin(vector.raceKey);
  const raceScope = race.requestTake(raceRequest.request).scope;
  const [raceCompleteStatus, raceCancelStatus, raceDestroyStatus] = await Promise.all([
    Promise.resolve().then(() => race.complete(raceScope, 'race')),
    Promise.resolve().then(() => race.cancel(raceRequest.waiter)),
    Promise.resolve().then(() => race.destroy(raceRequest.request)),
  ]);
  const raceStatuses = [raceCompleteStatus, raceCancelStatus, raceDestroyStatus]
    .every((status) => [DeferredStatus.OK, DeferredStatus.INVALID_ARG, DeferredStatus.NOT_INITIALIZED].includes(status));
  events.push(`race:${raceStatuses}`);

  return { vector: vector.id, events };
}

test('deferred completion scope vector covers lifecycle, causal reentry, sharing, and isolation', async () => {
  const result = await runVector(DEFERRED_VECTOR);
  assert.equal(result.vector, DEFERRED_VECTOR.id);
  assert.equal(result.events.some((event) => event === `reentry:${DeferredStatus.BUSY}`), true);
  assert.equal(result.events.some((event) => event === `race:true`), true);
});

test('Native and JS execute the same deferred completion vector', async () => {
  // WHY：保留原始 JSON 字节比较，才能发现跨宿主事件顺序或状态编码漂移。
  const expected = JSON.stringify(await runVector(DEFERRED_VECTOR));
  const actual = runNativeDeferredCompletion(DEFERRED_VECTOR);
  assert.equal(actual, expected);
});
