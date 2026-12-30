// 浏览器向量调度只消费 IDL 的 owner、方法与资源生命周期，不提供 SDK 兼容面。
export function createBrowserOwnerDispatch(unit, moduleExports) {
  const descriptors = new Map(unit.ownerDescriptors.map((item) => [item.functionName, item]));
  const resources = new Map();
  let destroyed = false;
  for (const descriptor of descriptors.values()) {
    const owner = moduleExports[descriptor.ownerName];
    const target = descriptor.mode === 'instance' ? owner?.prototype : owner;
    if (typeof owner !== 'function' || !Object.hasOwn(target, descriptor.publicMethod)
      || typeof target[descriptor.publicMethod] !== 'function') {
      throw new Error(`浏览器 owner 方法缺失：${unit.name}/${descriptor.ownerName}.${descriptor.publicMethod}`);
    }
  }
  async function invoke(functionName, input = []) {
    if (destroyed) throw new Error(`浏览器 owner 调度已销毁：${unit.name}`);
    const descriptor = descriptors.get(functionName);
    if (!descriptor) throw new Error(`浏览器未知 IDL 方法：${unit.name}/${functionName}`);
    const values = [...input];
    const owner = moduleExports[descriptor.ownerName];
    let receiver = null;
    let result;
    if (descriptor.mode === 'instance') {
      receiver = values.splice(descriptor.selfIndex, 1)[0];
      if (receiver == null) {
        const error = new Error('not initialized');
        Object.assign(error, { code: -4, name: 'OFSN_ERR_NOT_INITIALIZED', module: unit.name });
        throw error;
      }
      if (!(receiver instanceof owner)) throw new Error(`浏览器资源 owner 不一致：${unit.name}/${functionName}`);
      result = await receiver[descriptor.publicMethod](...values);
    } else {
      result = await owner[descriptor.publicMethod](...values);
    }
    if (descriptor.resultResourceType && result != null) resources.set(result, descriptor.resultResourceType);
    if (descriptor.destroyResourceType && receiver) resources.delete(receiver);
    return descriptor.returnsVoid && result === undefined ? null : result;
  }
  async function destroy() {
    if (destroyed) return;
    destroyed = true;
    let firstError;
    const pending = [...resources.entries()].reverse();
    resources.clear();
    for (const [resource, type] of pending) {
      const descriptor = descriptors.get(unit.resourceTypes[type].lifecycle.destroy);
      try {
        await resource[descriptor.publicMethod]();
      } catch (error) {
        firstError ??= error;
      }
    }
    if (firstError) throw firstError;
  }
  return { invoke, destroy };
}
