// SDK 输入编组模型：按 C ABI 载体分类，避免各语言把 buffer 误当成 scalar 直接透传。

export function buildInputMarshalModels(params = []) {
  return params.map((param, originalIndex) => {
    const marshalKind = param.marshalKind;
    if (!['string', 'buffer', 'resource', 'scalar', 'callback', 'union'].includes(marshalKind)) {
      throw new Error(`input marshalKind is missing or unsupported for ${param.name ?? originalIndex}`);
    }
    return {
      ...param,
      originalIndex,
      marshalKind,
      resourceCType: marshalKind === 'resource' ? resourceCTypeFromDeclaration(param.cDecls?.[0]) : '',
      cInputPointerType: param.cInputPointerType ?? '',
    };
  });
}

export function buildOrderedCArguments({ prefix = [], inputs = [], outputs = [] } = {}) {
  // WHY：prefix 只承载 requires context（参数0）；SDK receiver 不能合成 canonical C owner 参数。
  return [...prefix, ...inputs, ...outputs].filter((value) => value !== '' && value != null);
}

function resourceCTypeFromDeclaration(declaration = '') {
  // WHY：资源 native carrier 必须来自同一 C ABI 声明，不能由各 target 从公开类名反推。
  return String(declaration).replace(/\s+[A-Za-z_][A-Za-z0-9_]*\s*$/, '').trim();
}
