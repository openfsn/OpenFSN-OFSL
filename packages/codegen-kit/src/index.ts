// @openfsn/codegen-kit 公开入口：导出通用代码生成、Schema 校验、模板、CI 与受限 TS 工具。

export { loadJsonFile } from './json.js';
export { ensureParentDir, ensurePathInsideRoot, relativeDisplayPath, toPosixPath } from './path.js';
export {
  assertValidJsonBySchema,
  validateJsonBySchema,
  type JsonSchemaNode,
  type ValidateJsonBySchemaOptions,
  type ValidateJsonBySchemaResult,
} from './schema/index.js';
export {
  checkRegistryClosure,
  loadRegistry,
  type CheckRegistryClosureOptions,
  type CheckRegistryClosureResult,
  type LoadRegistryOptions,
  type NamedRegistryItem,
} from './registry/index.js';
export {
  checkTemplateContracts,
  parseTemplateHeader,
  renderTemplateSource,
  renderTemplates,
  type CheckTemplateContractsOptions,
  type CheckTemplateContractsResult,
  type RenderedTemplateArtifact,
  type RenderTemplatesOptions,
  type TemplateHeaderInfo,
  type TemplateSchemaMap,
  type TemplateSchemaMapEntry,
} from './template/index.js';
export {
  checkGeneratedArtifacts,
  createArtifactPlan,
  type ArtifactInputItem,
  type ArtifactPlanItem,
  type CheckGeneratedArtifactsOptions,
  type CheckGeneratedArtifactsResult,
  type CreateArtifactPlanOptions,
  type GeneratedWriteOperationsInput,
} from './artifact/index.js';
export {
  normalizeCiStage,
  runCiProfile,
  type CiStageDescriptor,
  type CiStageInput,
  type CiStageResult,
  type RunCiProfileOptions,
  type RunCiProfileResult,
} from './ci/index.js';
export {
  createWindowsArgvWrapper,
  runSubprocessJson,
  type RunSubprocessJsonOptions,
  type RunSubprocessJsonResult,
} from './process/index.js';
export {
  createOfflineSmokeFixture,
  type CreateOfflineSmokeFixtureOptions,
  type OfflineSmokeFixtureDescriptor,
  type SmokeCommandInput,
  type SmokePackageSpec,
} from './smoke/index.js';
export {
  createRestrictedTsCanonicalAstProjection,
  createRestrictedTsCanonicalAstSchema,
  createRestrictedTsSchemaArtifact,
  defaultRestrictedTsAllowedSyntaxKinds,
  normalizeRestrictedTsType,
  parseRestrictedTsSource,
  parseRestrictedTsTags,
  restrictedTsCanonicalAstSchemaVersion,
  serializeRestrictedTsCanonicalAstProjection,
  validateRestrictedTsCanonicalAstProjection,
  validateRestrictedTsAst,
  type CreateRestrictedTsCanonicalAstProjectionOptions,
  type CreateRestrictedTsCanonicalAstProjectionResult,
  type CreateRestrictedTsSchemaArtifactOptions,
  type NormalizeRestrictedTsTypeOptions,
  type ParseRestrictedTsSourceOptions,
  type ParseRestrictedTsSourceResult,
  type RestrictedTsCanonicalAstProjection,
  type RestrictedTsDeclarationProjection,
  type RestrictedTsFieldModel,
  type RestrictedTsNumberKind,
  type RestrictedTsTypeModel,
  type ValidateRestrictedTsAstOptions,
} from './restricted-ts/index.js';
