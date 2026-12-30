// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-wasm
// 官方 Web 包 G3 页面侧静态 Worker 生命周期编排夹具（禁止动态代码执行）。

export const WORKER_LIFECYCLE_PROTOCOL = 'openfsn.ofsl.database.worker-lifecycle';
export const WORKER_LIFECYCLE_VERSION = 1;

export function waitForWorkerMessage(worker, action, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error(`Worker ${action} 超时`)), timeoutMs);
    const finish = (error, value) => {
      clearTimeout(timer);
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
      if (error) reject(error);
      else resolve(value);
    };
    const onMessage = (event) => {
      if (event.data?.action === action) finish(null, event.data);
    };
    const onError = (event) => finish(new Error(event.message));
    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
  });
}

export function createG3WorkerGroup() {
  const workers = [];

  const createBoundWorker = async (name) => {
    const worker = new Worker(`/officialOpfsWorker.mjs?${name}`, {type: 'module'});
    const bound = {worker, port: null, waitForRelay: null, ready: false, suspended: false, suspendAck: null};
    workers.push(bound);
    const channel = new MessageChannel();
    bound.port = channel.port1;
    const relayWaiters = new Map();
    const waitForRelay = (action, timeoutMs = 10000) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        relayWaiters.delete(action);
        reject(new Error(`Worker 生命周期中继 ${action} 超时`));
      }, timeoutMs);
      relayWaiters.set(action, (message) => {
        clearTimeout(timer);
        relayWaiters.delete(action);
        resolve(message);
      });
    });
    bound.waitForRelay = waitForRelay;
    channel.port1.addEventListener('message', (event) => relayWaiters.get(event.data?.action)?.(event.data));
    channel.port1.start();
    const ready = waitForRelay('ready');
    worker.postMessage({
      protocol: WORKER_LIFECYCLE_PROTOCOL,
      version: WORKER_LIFECYCLE_VERSION,
      action: 'bind',
      initialState: 'active',
    }, [channel.port2]);
    const ack = await ready;
    if (ack.action !== 'ready') throw new Error(`Worker ${name} 生命周期绑定失败`);
    bound.ready = true;
    return bound;
  };

  const request = (bound, action, fields = {}, timeoutMs = 30000) => {
    const response = waitForWorkerMessage(bound.worker, `${action}-result`, timeoutMs);
    bound.worker.postMessage({action, ...fields});
    return response;
  };

  const suspendWorker = async (bound) => {
    if (!bound.ready || bound.suspended) return bound.suspendAck;
    const suspended = bound.waitForRelay('suspended');
    bound.port.postMessage({
      protocol: WORKER_LIFECYCLE_PROTOCOL,
      version: WORKER_LIFECYCLE_VERSION,
      action: 'suspend',
    });
    bound.suspendAck = await suspended;
    bound.suspended = true;
    return bound.suspendAck;
  };

  const cleanupAll = async (result, databaseFilename) => {
    for (const bound of [...workers].reverse()) {
      if (!bound.ready) continue;
      try {
        const closed = await request(bound, 'lock-close', {}, 10000);
        (result.workerCleanup ??= []).push(closed);
      } catch (error) {
        (result.workerCleanup ??= []).push({error: error.message});
      }
    }
    for (const bound of workers) {
      try {
        const ack = await suspendWorker(bound);
        (result.lifecycleCleanup ??= []).push(ack);
      } catch (error) {
        (result.lifecycleCleanup ??= []).push({error: error.message});
      }
      bound.worker.terminate();
      bound.port?.close();
    }
    if (databaseFilename) {
      try {
        const root = await navigator.storage.getDirectory();
        await root.removeEntry(databaseFilename.slice(1));
        result.databaseCleanup = {removed: true};
      } catch (error) {
        result.databaseCleanup = error?.name === 'NotFoundError'
          ? {removed: false, alreadyAbsent: true}
          : {error: error.message};
      }
    }
  };

  return {createBoundWorker, request, suspendWorker, cleanupAll, waitForWorkerMessage};
}
