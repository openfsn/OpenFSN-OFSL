// Foundation DSL 是全局错误契约唯一书写面；Registry 只保留其机械投影与非契约治理字段。
export function projectFoundationGlobalErrors(registry, globalErrors) {
  if (!Array.isArray(globalErrors)) {
    throw new Error('Foundation contract.globalErrors 必须为数组');
  }
  return {
    ...registry,
    global: globalErrors.map(({ name, code, message }) => ({ name, code, message })),
  };
}
