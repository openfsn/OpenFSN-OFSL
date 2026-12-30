// @openfsn/ofsl-delivery-kit 公共入口：导出四条件 exports 构造、Web 声明投影与三槽纯净度校验 API。
export {
  buildFourConditionExport,
  projectPackageExportsForThreeSlot,
  relocateWasmUrls,
} from './exportsLayout.js';
export { validateSdkPackagePurity } from './sdkPurity.js';
export {
  OFSL_WEB_UNSUPPORTED_BRAND_DECLARATION,
  buildUnsupportedMethodMap,
  projectWebDeclarationTree,
  transformDeclarationForWeb,
} from './webProjection.js';
export type {
  FourConditionBranch,
  FourConditionExport,
  FourConditionExportOptions,
  InjectedUnsupportedMethod,
  RelocateWasmUrlsOptions,
  SdkPurityStats,
  SdkPurityValidationResult,
  ThreeSlotDirs,
  ThreeSlotProjectExportsOptions,
  TransformDeclarationOptions,
  UnsupportedMethodEntry,
  UnsupportedMethodMap,
  UnsupportedMethodMapInput,
  ValidateSdkPurityOptions,
  WebDeclarationProjectionOptions,
  WebDeclarationProjectionResult,
  WebDeclarationTransformResult,
} from './types.js';
