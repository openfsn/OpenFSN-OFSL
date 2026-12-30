// @openfsn/ofsl-dsl-compiler 公共入口：导出目标支持注解解析、VIR-024 校验、IR/IDL 模型与编译函数。
export { compileDslUnit, emitIdlFromIr } from './compiler.js';
export { extractJsDocTagValues, getClassDocText, parseTargetSupportTags } from './targetSupport.js';
export {
  DEFAULT_V1_TYPE_PROFILE,
  DEFAULT_V2_TYPE_PROFILE,
  TARGET_SUPPORT_MODES,
  TARGET_SUPPORT_PLATFORMS,
  defaultAddFailure,
  defaultIsPlainObject,
  resolveEffectiveTargetSupport,
  validateTargetSupport,
  validateTargetSupportObject,
  verifyIrDocument,
} from './verifyIr.js';
export type {
  CompileDslUnitOptions,
  CompileDslUnitResult,
  IdlDocument,
  IrDocument,
  IrFunction,
  IrFunctionAttributes,
  IrParam,
  IrService,
  IrServiceAttributes,
  IrStructField,
  IrTypeDefinition,
  IrTypeRef,
  IrVersion,
  TargetSupport,
  TargetSupportMode,
  TargetSupportPlatform,
  TargetSupportWebMode,
  TypeProfile,
  VerifyIrHelpers,
  VerifyIrOptions,
  VerifyIrResult,
} from './types.js';
