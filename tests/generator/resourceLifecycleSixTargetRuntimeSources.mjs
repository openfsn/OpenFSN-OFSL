// 单独承载 runner 源码是为了让主 fixture 保持在仓库 40K 文件上限内。
export function jsRunnerSource(className, moduleName) {
  const setup = `import createModule from './${moduleName}.js';
const instances = [];
const create = () => ${className}.create({
  moduleFactory: async (options) => {
    const instance = await createModule(options);
    instances.push(instance);
    return instance;
  },
  noCache: true,
});
const coreCalls = (instance) => Number((instance._fixture_core_calls ?? instance.fixture_core_calls)());`;
  return `import assert from 'node:assert/strict';
import { ${className} } from './${className}.js';
${setup}

const first = await create();
const firstInstance = instances.at(-1);
const done = [];

const closed = await first.createSession('normal');
await closed.close();
await closed.close();
done.push('resource-first-idempotent');

const retry = await first.createSession('retry');
const retryBefore = await first.metrics();
await assert.rejects(() => retry.close(), (error) => error?.code === -999);
assert.equal(await first.metrics(), retryBefore + 1);
await retry.close();
const retryClosed = await first.metrics();
await retry.close();
assert.equal(await first.metrics(), retryClosed);
done.push('resource-close-failure-retry');

const foreign = await first.createSession('normal');
const second = await create();
const wrongBefore = await first.metrics();
await assert.rejects(() => second.useSession(foreign), (error) => error?.code === -4);
assert.equal(await first.metrics(), wrongBefore);
await foreign.close();
await second.destroy();
done.push('wrong-owner-local-reject');

const orphan = await first.createSession('normal');
await first.destroy();
const probe = await create();
const deadBefore = coreCalls(firstInstance);
await orphan.close();
await assert.rejects(() => first.metrics(), (error) => error?.code === -4);
assert.equal(coreCalls(firstInstance), deadBefore);
done.push('owner-first-dead-zero-downcall');
await probe.destroy();

const failingOwner = await create();
const failingInstance = instances.at(-1);
const reclaimed = await failingOwner.createSession('normal');
const failing = await failingOwner.createSession('owner-error');
const ownerErrorBefore = coreCalls(failingInstance);
await assert.rejects(() => failingOwner.destroy(), (error) => error?.code === -999);
const ownerErrorProbe = await create();
assert.equal(coreCalls(failingInstance), ownerErrorBefore + 2);
const ownerDeadCalls = coreCalls(failingInstance);
await failingOwner.destroy();
await failing.close();
await reclaimed.close();
assert.equal(coreCalls(failingInstance), ownerDeadCalls);
done.push('owner-close-first-error-dead');
await ownerErrorProbe.destroy();

const finalizerOwner = await create();
const finalizerBefore = await finalizerOwner.metrics();
const explicit = await finalizerOwner.createSession('normal');
await explicit.close();
await finalizerOwner.destroy();
done.push('finalizer-boundary');

console.log(JSON.stringify({
  target: 'wasm',
  facade: true,
  scenarios: done,
  finalizer: 'none-explicit-close',
}));
`;
}
