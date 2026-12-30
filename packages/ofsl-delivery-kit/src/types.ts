// OFSL 三槽交付、四条件 exports、Web 声明投影与纯净度校验模型类型定义。

export interface ThreeSlotDirs {
  js: string;
  ts: string;
  types?: string;
  defaultTypesDir?: string;
  webTypesDir?: string;
  wasm?: string;
}

export interface FourConditionBranch {
  types: string;
  default: string;
}

export interface FourConditionExport {
  'ofsl-web': FourConditionBranch;
  browser: FourConditionBranch;
  'openfsn-src'?: string;
  default: FourConditionBranch;
}

export interface FourConditionExportOptions {
  dirs?: { js: string; ts: string };
  defaultTypesDir?: string;
  webTypesDir?: string;
  includeSrc?: boolean;
}

export interface RelocateWasmUrlsOptions {
  sourcePath: string;
  destination: string;
  loader: string;
  unit: string;
  binaryUnit?: string;
}

export interface TargetSupport6D {
  windows?: string;
  linux?: string;
  macos?: string;
  web?: string;
  android?: string;
  ios?: string;
  windowsReason?: string;
  linuxReason?: string;
  macosReason?: string;
  webReason?: string;
  androidReason?: string;
  iosReason?: string;
}

export interface UnsupportedMethodEntry {
  moduleName: string;
  owner: string;
  className: string;
  ownerPrefix: string;
  method: string;
  webReason: string;
  message: string;
}

export interface UnsupportedMethodMap {
  kind: 'ofsl-unsupported-map';
  units: string[];
  byUnit: Map<string, Map<string, Map<string, UnsupportedMethodEntry>>>;
  byOwnerPath: Map<string, Map<string, UnsupportedMethodEntry>>;
  byClass: Map<string, Map<string, UnsupportedMethodEntry>>;
}

export type UnsupportedMethodMapInput =
  | UnsupportedMethodMap
  | Map<string, unknown>
  | Record<string, unknown>
  | null
  | undefined;

export interface TransformDeclarationOptions {
  fileName?: string;
  filePath?: string;
  unitName?: string;
  rootUnit?: string;
  className?: string;
}

export interface InjectedUnsupportedMethod {
  className: string;
  method: string;
  moduleName: string | null;
  webReason: string | null;
  message: string;
  file?: string;
}

export interface WebDeclarationTransformResult {
  code: string;
  changed: boolean;
  injectedMethods: InjectedUnsupportedMethod[];
}

export interface WebDeclarationProjectionOptions {
  defaultTypesDir: string;
  webTypesDir: string;
  unitIdls?: unknown;
  rootUnit?: string;
  unsupportedMethodMap?: UnsupportedMethodMapInput;
  clean?: boolean;
}

export interface WebDeclarationProjectionResult {
  totalFiles: number;
  transformedFiles: number;
  copiedFiles: number;
  removedFiles: number;
  injectedMethods: InjectedUnsupportedMethod[];
}

export interface SdkPurityStats {
  tsFiles: number;
  jsFiles: number;
  defaultTypeFiles: number;
  webTypeFiles: number;
}

export interface SdkPurityValidationResult {
  valid: boolean;
  packageRoot: string;
  errors: string[];
  stats: SdkPurityStats;
}

export interface ValidateSdkPurityOptions {
  checkExports?: boolean;
}

export interface ThreeSlotProjectExportsOptions {
  dirs?: { js: string; ts: string; wasm?: string };
  defaultTypesDir?: string;
  webTypesDir?: string;
  apiPath?: string;
  hasSourceFile?: (stem: string) => boolean;
}
