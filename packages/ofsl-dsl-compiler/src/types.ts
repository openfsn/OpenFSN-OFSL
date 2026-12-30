// OFSL DSL 编译器核心契约类型定义：覆盖 6 维 TargetSupport、IR、IDL 与编译校验选项模型。

export const TARGET_SUPPORT_PLATFORMS = ['windows', 'linux', 'macos', 'web', 'android', 'ios'] as const;
export type TargetSupportPlatform = (typeof TARGET_SUPPORT_PLATFORMS)[number];
export type TargetSupportMode = 'supported' | 'degraded' | 'gateway' | 'unsupported';
export type TargetSupportWebMode = TargetSupportMode;

export interface TargetSupport {
  windows?: TargetSupportMode | string;
  linux?: TargetSupportMode | string;
  macos?: TargetSupportMode | string;
  web: TargetSupportMode | string;
  android?: TargetSupportMode | string;
  ios?: TargetSupportMode | string;
  windowsReason?: string;
  linuxReason?: string;
  macosReason?: string;
  webReason?: string;
  androidReason?: string;
  iosReason?: string;
}

export type IrVersion = '1.0' | '2.0' | '2.1';

export interface TypeProfile {
  name: 'v1' | 'v2';
  irVersion: IrVersion;
  typeRefKinds: readonly string[];
}

export interface IrTypeRef {
  type: string;
  items?: IrTypeRef;
  key?: { type: 'string' };
  value?: IrTypeRef;
  element?: IrTypeRef;
  ownership?: 'caller' | 'transfer' | 'borrow';
  nullable?: boolean;
  [key: string]: unknown;
}

export interface IrStructField {
  name: string;
  type: IrTypeRef;
}

export interface IrTypeDefinition {
  kind: 'struct' | 'enum' | 'resource' | 'callback' | 'alias' | 'union';
  exposure?: string;
  fields?: IrStructField[];
  values?: Record<string, number> | Array<{ name: string; value: number }>;
  target?: IrTypeRef;
  discriminator?: string;
  variants?: Array<{ tag: string; pascalTag?: string; fields?: IrStructField[] }>;
  [key: string]: unknown;
}

export interface IrParam {
  name: string;
  type: IrTypeRef;
  [key: string]: unknown;
}

export interface IrFunctionAttributes {
  async: boolean;
  requires: string[];
  deferred?: boolean;
  capture_entry_time?: boolean;
  thread_safe?: boolean;
  targetSupport?: TargetSupport;
  [key: string]: unknown;
}

export interface IrFunction {
  method: string;
  publicMethod?: string;
  asyncPublicMethod?: string;
  publicOwner?: string;
  publicVerb?: string;
  generatedCoreAnchor?: string;
  params: IrParam[];
  returns: IrTypeRef;
  attributes: IrFunctionAttributes;
  [key: string]: unknown;
}

export interface IrServiceAttributes {
  targetSupport?: TargetSupport;
  [key: string]: unknown;
}

export interface IrService {
  name?: string;
  attributes?: IrServiceAttributes;
  functions: Record<string, IrFunction>;
  [key: string]: unknown;
}

export interface IrDocument {
  irVersion: IrVersion;
  module: string;
  types: Record<string, IrTypeDefinition>;
  services: Record<string, IrService>;
  [key: string]: unknown;
}

export interface IdlDocument {
  idlVersion: string;
  module: string;
  sourceIrVersion: IrVersion;
  types: Record<string, IrTypeDefinition>;
  services: Record<string, IrService>;
  [key: string]: unknown;
}

export interface VerifyIrHelpers {
  addFailure(failures: string[], ruleId: string, message: string): void;
  isPlainObject(value: unknown): value is Record<string, unknown>;
}

export interface VerifyIrOptions {
  profile?: 'v1' | 'v2';
  irVersion?: IrVersion;
  typeProfile?: TypeProfile;
}

export interface VerifyIrResult {
  valid: boolean;
  irVersion: IrVersion;
  failures: string[];
}

export interface CompileDslUnitOptions {
  sourcePath?: string;
  sourceText?: string;
  moduleName?: string;
  profile?: 'v1' | 'v2';
  irVersion?: IrVersion;
  defaultTargetSupport?: TargetSupport;
}

export interface CompileDslUnitResult {
  sourcePath: string;
  module: string;
  className: string;
  ir: IrDocument;
  idl: IdlDocument;
  verification: VerifyIrResult;
}
