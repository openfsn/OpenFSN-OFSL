// @openfsn/ofsl-generator 公共入口：导出注册表展开、模板契约校验、O2 dispose 分派及运行时产物计划 API。
export { resolveTsSdkDisposeKind } from './disposeKind.js';
export {
  expandTemplatesForModule,
  resolveOutputPath,
  toPascalCase,
  validateTemplateContracts,
} from './registry.js';
export type { ExpandTemplatesOptions } from './registry.js';
export {
  readV2TsSdkRuntimeArtifactPlan,
  validateV2TsSdkRuntimeArtifacts,
} from './runtimeArtifacts.js';
export type {
  IdlcSchemaMap,
  ModuleProfile,
  ModulesRegistry,
  SdkCompositionProfile,
  SdkTargetDescriptor,
  SdkTargetRegistry,
  TemplateContract,
  TemplateContractCheckResult,
  TemplateContractValidationOptions,
  TsSdkOwnerPartPlan,
  TsSdkRuntimeArtifactPlan,
  V2DisposeFunctionModel,
  V2DisposeInput,
  V2DisposeKind,
} from './types.js';
