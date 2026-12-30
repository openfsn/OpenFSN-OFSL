// 浏览器 Network synthetic handle 分配器：跨 adapter instance 共享单调序列防止句柄碰撞。

let nextBrowserNetworkHandle = 1;

export function allocateBrowserNetworkHandle(): number {
  if (!Number.isSafeInteger(nextBrowserNetworkHandle)) {
    throw new RangeError('浏览器 Network synthetic handle 空间已耗尽');
  }
  // WHY：跨 adapter instance 共用序列，避免错误实例把外部 context 数值碰撞认成本地授权状态。
  return nextBrowserNetworkHandle++;
}
