import { isTypedArgsInput } from './decode-input.mjs';

/**
 * 按矩阵解码后的输入形态调用生成 SDK。
 * 单参数 bytes 保持旧路径；typed args 按 IDL 参数顺序展开。
 *
 * @param {Record<string, unknown>} sdk
 * @param {string} method
 * @param {unknown} decodedInput
 */
export async function invokeSdkMethod(sdk, method, decodedInput) {
  const target = sdk?.[method];
  if (typeof target !== 'function') {
    throw new Error(`SDK 无方法: ${method}`);
  }

  if (isTypedArgsInput(decodedInput)) {
    return target.apply(sdk, decodedInput.values);
  }

  return target.call(sdk, decodedInput);
}
