// OFSL Generator 核心契约与元数据模型类型定义。

export interface SdkTargetDescriptor {
  id: string;
  supportStatus: 'active' | string;
  distSegment?: string;
  backend?: string;
  templateGroup: string;
  foundationTemplateGroup?: string;
  matrixAdapter?: string;
  matrixInvoke?: string;
  matrixTierDefault?: number;
  pack?: { kind?: string };
  buildRequires?: string[];
  [key: string]: unknown;
}

export interface SdkTargetRegistry {
  contractVersion?: string;
  alwaysEmitTemplateGroups?: string[];
  foundationAlwaysEmitTemplateGroups?: string[];
  templateGroups: Record<string, string[]>;
  targets: SdkTargetDescriptor[];
  [key: string]: unknown;
}

export interface ModuleProfile {
  sdkSurface?: string;
  sdkTargets?: string[];
  contractKind?: string;
  idl?: string;
  staged?: boolean;
  build?: {
    wasm?: string;
    native?: string;
  };
  matrix?: {
    tier1?: string[];
    tier2?: string[];
  };
  [key: string]: unknown;
}

export interface SdkCompositionProfile {
  contractUnits: string[];
  sdkTargets?: string[];
  staged?: boolean;
  [key: string]: unknown;
}

export interface ModulesRegistry {
  activeProfiles: string[];
  modules: Record<string, ModuleProfile>;
  sdkCompositions: Record<string, SdkCompositionProfile>;
  [key: string]: unknown;
}

export interface TemplateContract {
  path: string;
  output: string;
  layer?: string;
  requiredFields?: string[];
  [key: string]: unknown;
}

export interface IdlcSchemaMap {
  templates: TemplateContract[];
  [key: string]: unknown;
}

export interface TemplateContractValidationOptions {
  rootDir?: string;
  schemaMap?: IdlcSchemaMap;
  sdkTargets?: SdkTargetRegistry;
  requireFilesExist?: boolean;
}

export interface TemplateContractCheckResult {
  valid: boolean;
  checkedTemplates: number;
  checkedGroups: number;
  failures: string[];
}

export type V2DisposeKind = 'async' | 'sync' | null;

export interface V2DisposeFunctionModel {
  method?: string;
  sdkSignatureModel?: {
    isDestroy?: boolean;
    isStatic?: boolean;
    tsParamList?: string;
    tsReturnType?: string;
    disposeKind?: 'async' | 'sync' | string;
  };
}

export interface V2DisposeInput {
  resourceCompanion?: unknown;
  functions?: V2DisposeFunctionModel[];
}

export interface TsSdkOwnerPartPlan {
  importSpecifier: string;
  stem: string;
  artifacts: string[];
}

export interface TsSdkRuntimeArtifactPlan {
  unit: string;
  directory: string;
  packagePath: string;
  packageJson: Record<string, unknown>;
  sourceEntry: string;
  entryArtifacts: string[];
  ownerParts: TsSdkOwnerPartPlan[];
}
