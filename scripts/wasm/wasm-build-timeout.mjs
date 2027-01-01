// WASM 编译命令共用已批准的 400 秒默认预算；多目标统一单树构建按目标数弹性放大上限，并支持环境变量覆盖。
export const WASM_BUILD_COMMAND_TIMEOUT_MS = 400_000;
export const UNIFIED_WASM_BUILD_MAX_TIMEOUT_MS = 2_400_000;

export function resolveWasmBuildCommandTimeout({ targetCount = 1, environment = process.env } = {}) {
  const rawValue = environment?.OPENFSN_WASM_BUILD_TIMEOUT_MS;
  if (rawValue !== undefined && rawValue.trim() !== '') {
    if (!/^[1-9]\d*$/u.test(rawValue.trim())) {
      throw new Error('OPENFSN_WASM_BUILD_TIMEOUT_MS 必须是正整数毫秒值');
    }
    const timeout = Number(rawValue.trim());
    if (!Number.isSafeInteger(timeout)) {
      throw new Error('OPENFSN_WASM_BUILD_TIMEOUT_MS 超出安全整数范围');
    }
    return timeout;
  }
  const count = Number.isSafeInteger(targetCount) && targetCount > 1 ? targetCount : 1;
  if (count <= 1) {
    return WASM_BUILD_COMMAND_TIMEOUT_MS;
  }
  return Math.min(
    UNIFIED_WASM_BUILD_MAX_TIMEOUT_MS,
    Math.max(WASM_BUILD_COMMAND_TIMEOUT_MS, count * 30_000),
  );
}
