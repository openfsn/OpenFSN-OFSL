export const DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS = 700_000;

export function resolveNativeCmakeBuildTimeout(environment = process.env) {
  const rawValue = environment.OPENFSN_NATIVE_CMAKE_BUILD_TIMEOUT_MS;
  if (rawValue === undefined || rawValue.trim() === '') {
    return DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS;
  }

  if (!/^[1-9]\d*$/.test(rawValue)) {
    throw new Error('OPENFSN_NATIVE_CMAKE_BUILD_TIMEOUT_MS 必须是正整数毫秒值');
  }

  const timeout = Number(rawValue);
  if (!Number.isSafeInteger(timeout)) {
    throw new Error('OPENFSN_NATIVE_CMAKE_BUILD_TIMEOUT_MS 超出安全整数范围');
  }
  return timeout;
}
