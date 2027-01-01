// @aiep ofsl-filesystem-public-error-contract-plan#feature/lifecycle
// 受管资源关闭的模块错误表示已消费资源；全局前置错误仍允许恢复后重试。
export function declaredResourceCloseErrors(fn, cAbi, context) {
  if (cAbi.resourceLifecycle !== 'destroy' || cAbi.resourceCompanion?.resource !== 'handle') return [];
  const declared = new Map(context.errors.map((error) => [error.name, error]));
  return (fn.errors ?? []).map((name) => {
    const error = declared.get(name);
    if (!error) throw new Error(`${fn.name}: 关闭终态错误未在同一契约声明：${name}`);
    return {
      cpp: `OFSN_${context.moduleName.toUpperCase()}_ERR_${name}`,
      ts: `-${context.moduleBase + error.value}`,
    };
  });
}

export function cppResourceCloseStatusCheck(fn, cAbi, context, destroyed, failReturn = null) {
  const errors = declaredResourceCloseErrors(fn, cAbi, context);
  const fail = failReturn ?? `return R_::failure(${JSON.stringify(context.moduleName)}, ofsl_status_);`;
  return errors.length && destroyed
    ? `  if (ofsl_status_ != OFSN_OK) {\n    if (${errors.map((error) => `ofsl_status_ == ${error.cpp}`).join(' || ')}) ${destroyed}\n    ${fail}\n  }`
    : `  if (ofsl_status_ != OFSN_OK) ${fail}`;
}

export function tsResourceCloseCall(fn, cAbi, context, destroy) {
  const errors = declaredResourceCloseErrors(fn, cAbi, context);
  return errors.length
    ? `try {\n      ${destroy}\n    } catch (error) {\n      if (error instanceof OFSLError && error.module === '${context.moduleName}'\n          && [${errors.map((error) => error.ts).join(', ')}].includes(error.code)) this.markDestroyed();\n      throw error;\n    }`
    : destroy;
}
