// VerifyIR 核心校验逻辑：集中执行 IR 基本结构验证与 v2.1 服务/方法级 6 维 VIR-024 targetSupport 校验。
import {
  TARGET_SUPPORT_PLATFORMS,
  type IrDocument,
  type TargetSupportPlatform,
  type TypeProfile,
  type VerifyIrHelpers,
  type VerifyIrOptions,
  type VerifyIrResult,
} from './types.js';

export { TARGET_SUPPORT_PLATFORMS };

export const TARGET_SUPPORT_MODES = ['supported', 'degraded', 'gateway', 'unsupported'] as const;
const TARGET_SUPPORT_MODE_VALUES = new Set<string>(TARGET_SUPPORT_MODES);
const TARGET_SUPPORT_REASON_KEYS = TARGET_SUPPORT_PLATFORMS.map((platform) => `${platform}Reason` as const);
const TARGET_SUPPORT_KEYS = new Set<string>([...TARGET_SUPPORT_PLATFORMS, ...TARGET_SUPPORT_REASON_KEYS]);
const NAMED_TYPE_KINDS = new Set(['struct', 'enum', 'resource', 'callback', 'alias', 'union']);

export const DEFAULT_V2_TYPE_PROFILE: TypeProfile = {
  name: 'v2',
  irVersion: '2.1',
  typeRefKinds: ['primitive', 'array', 'map', 'optional', 'named', 'json_value'],
};

export const DEFAULT_V1_TYPE_PROFILE: TypeProfile = {
  name: 'v1',
  irVersion: '1.0',
  typeRefKinds: ['primitive', 'array', 'map', 'optional', 'named'],
};

export function defaultIsPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function defaultAddFailure(failures: string[], ruleId: string, message: string): void {
  failures.push(`[${ruleId}] ${message}`);
}

/**
 * 解析过渡期完整 6 维 targetSupport：未显式声明的非 web 维度在过渡期默认补为 `'supported'`。
 */
export function resolveEffectiveTargetSupport(
  targetSupport: Record<string, unknown> | undefined,
): Record<TargetSupportPlatform, string> & Record<string, string | undefined> {
  const resolved: Record<string, string | undefined> = {};
  for (const platform of TARGET_SUPPORT_PLATFORMS) {
    const raw = targetSupport?.[platform];
    resolved[platform] = typeof raw === 'string' && TARGET_SUPPORT_MODE_VALUES.has(raw)
      ? raw
      : (platform === 'web' ? 'supported' : 'supported');
    const reasonKey = `${platform}Reason`;
    if (typeof targetSupport?.[reasonKey] === 'string') {
      resolved[reasonKey] = targetSupport[reasonKey] as string;
    }
  }
  return resolved as Record<TargetSupportPlatform, string> & Record<string, string | undefined>;
}

/**
 * 校验单个 6 维 targetSupport 对象是否符合 VIR-024 约束。
 */
export function validateTargetSupportObject(
  targetSupport: unknown,
  path: string,
  failures: string[],
  addFailure: VerifyIrHelpers['addFailure'] = defaultAddFailure,
  isPlainObject: VerifyIrHelpers['isPlainObject'] = defaultIsPlainObject,
): void {
  if (!isPlainObject(targetSupport)) {
    addFailure(failures, 'VIR-024', `${path} must exist as an object`);
    return;
  }
  for (const key of Object.keys(targetSupport)) {
    if (!TARGET_SUPPORT_KEYS.has(key)) {
      addFailure(failures, 'VIR-024', `${path}.${key} is not allowed`);
    }
  }

  const web = targetSupport.web;
  const hasValidWeb = typeof web === 'string' && TARGET_SUPPORT_MODE_VALUES.has(web);
  if (!hasValidWeb) {
    addFailure(failures, 'VIR-024', `${path}.web must be supported, degraded, gateway or unsupported`);
  }

  for (const platform of TARGET_SUPPORT_PLATFORMS) {
    const hasPlatform = Object.hasOwn(targetSupport, platform);
    const mode = targetSupport[platform];
    const hasValidMode = platform === 'web'
      ? hasValidWeb
      : (!hasPlatform || (typeof mode === 'string' && TARGET_SUPPORT_MODE_VALUES.has(mode)));

    if (platform !== 'web' && hasPlatform && !hasValidMode) {
      addFailure(failures, 'VIR-024', `${path}.${platform} must be supported, degraded, gateway or unsupported`);
    }

    const effectiveMode = hasPlatform ? mode : 'supported';
    const reasonKey = `${platform}Reason`;
    if (Object.hasOwn(targetSupport, reasonKey)) {
      const reason = targetSupport[reasonKey];
      const byteLength = typeof reason === 'string' ? Buffer.byteLength(reason, 'utf8') : -1;
      if (typeof reason !== 'string' || !/\S/.test(reason) || /[\r\n]/.test(reason) || byteLength < 1 || byteLength > 256) {
        addFailure(failures, 'VIR-024', `${path}.${reasonKey} must be a non-blank single-line string of 1..256 UTF-8 bytes`);
      } else if (hasValidMode && effectiveMode === 'supported') {
        addFailure(failures, 'VIR-024', `${path}.${reasonKey} is not allowed when ${platform} is supported`);
      }
    } else if (hasValidMode && typeof effectiveMode === 'string' && effectiveMode !== 'supported') {
      addFailure(failures, 'VIR-024', `${path}.${reasonKey} is required when ${platform} is ${effectiveMode}`);
    }
  }
}

/**
 * 校验 v2.1 IR 中 service.attributes.targetSupport 与每个 function.attributes.targetSupport（VIR-024）。
 */
export function validateTargetSupport(
  ir: IrDocument | unknown,
  failures: string[],
  typeProfile: TypeProfile,
  helpers: VerifyIrHelpers = {
    addFailure: defaultAddFailure,
    isPlainObject: defaultIsPlainObject,
  },
): void {
  const { addFailure, isPlainObject } = helpers;
  if (typeProfile.irVersion !== '2.1') return;
  const irObj = isPlainObject(ir) ? ir : {};
  const services = isPlainObject(irObj.services) ? irObj.services : {};
  for (const [serviceName, service] of Object.entries(services)) {
    const serviceAttrPath = `services.${serviceName}.attributes`;
    if (!isPlainObject(service) || !isPlainObject(service.attributes)) {
      addFailure(failures, 'VIR-024', `${serviceAttrPath} must exist`);
    } else {
      for (const key of Object.keys(service.attributes)) {
        if (key !== 'targetSupport') {
          addFailure(failures, 'VIR-024', `${serviceAttrPath}.${key} is not allowed on service.attributes`);
        }
      }
      validateTargetSupportObject(
        service.attributes.targetSupport,
        `${serviceAttrPath}.targetSupport`,
        failures,
        addFailure,
        isPlainObject,
      );
    }
    const functions = isPlainObject(service) && isPlainObject(service.functions) ? service.functions : {};
    for (const [fnName, fn] of Object.entries(functions)) {
      if (!isPlainObject(fn) || !isPlainObject(fn.attributes)) {
        continue;
      }
      validateTargetSupportObject(
        fn.attributes.targetSupport,
        `services.${serviceName}.functions.${fnName}.attributes.targetSupport`,
        failures,
        addFailure,
        isPlainObject,
      );
    }
  }
}

/**
 * 执行单次 VerifyIRPass 校验（H2/P10 单次验证原则）：覆盖模块身份、类型表、函数属性与 VIR-024。
 */
export function verifyIrDocument(ir: IrDocument, options: VerifyIrOptions = {}): VerifyIrResult {
  const failures: string[] = [];
  const profile = options.typeProfile ?? resolveTypeProfile(options, ir);

  if (!defaultIsPlainObject(ir)) {
    defaultAddFailure(failures, 'VIR-001', 'IR document must be a plain object');
    return { valid: false, irVersion: profile.irVersion, failures };
  }

  if (typeof ir.module !== 'string' || !/^[a-z][a-z0-9_]*$/.test(ir.module)) {
    defaultAddFailure(failures, 'VIR-001', `module name invalid: ${String(ir.module)}`);
  }

  const types = defaultIsPlainObject(ir.types) ? ir.types : {};
  for (const [typeName, typeDef] of Object.entries(types)) {
    if (!defaultIsPlainObject(typeDef)) {
      defaultAddFailure(failures, 'VIR-004', `types.${typeName} must be an object`);
      continue;
    }
    if (typeof typeDef.kind !== 'string' || !NAMED_TYPE_KINDS.has(typeDef.kind)) {
      defaultAddFailure(failures, 'VIR-004', `types.${typeName}.kind must be struct/enum/resource/callback/alias/union`);
    }
  }

  const services = defaultIsPlainObject(ir.services) ? ir.services : {};
  if (Object.keys(services).length === 0) {
    defaultAddFailure(failures, 'VIR-002', 'services must contain at least one service');
  }

  for (const [serviceName, service] of Object.entries(services)) {
    if (!defaultIsPlainObject(service) || !defaultIsPlainObject(service.functions)) {
      defaultAddFailure(failures, 'VIR-002', `services.${serviceName}.functions must be an object`);
      continue;
    }
    for (const [fnName, fn] of Object.entries(service.functions)) {
      const attrPath = `services.${serviceName}.functions.${fnName}.attributes`;
      if (!defaultIsPlainObject(fn) || !defaultIsPlainObject(fn.attributes)) {
        defaultAddFailure(failures, 'VIR-015', `${attrPath} must exist`);
        continue;
      }
      if (typeof fn.attributes.async !== 'boolean') {
        defaultAddFailure(failures, 'VIR-015', `${attrPath}.async must be boolean`);
      }
      if (!Array.isArray(fn.attributes.requires)) {
        defaultAddFailure(failures, 'VIR-015', `${attrPath}.requires must be an array`);
      } else if (!isSortedUniqueStrings(fn.attributes.requires)) {
        defaultAddFailure(failures, 'VIR-018', `${fnName}: attributes.requires must be sorted and unique`);
      }
      if (profile.name === 'v2' && typeof fn.attributes.thread_safe !== 'boolean') {
        defaultAddFailure(failures, 'VIR-023', `${attrPath}.thread_safe must exist for v2`);
      }
    }
  }

  validateTargetSupport(ir, failures, profile, {
    addFailure: defaultAddFailure,
    isPlainObject: defaultIsPlainObject,
  });

  return {
    valid: failures.length === 0,
    irVersion: profile.irVersion,
    failures,
  };
}

function resolveTypeProfile(options: VerifyIrOptions, ir: IrDocument | undefined): TypeProfile {
  if (options.profile === 'v1' || options.irVersion === '1.0' || ir?.irVersion === '1.0') {
    return DEFAULT_V1_TYPE_PROFILE;
  }
  if (options.irVersion === '2.0' || ir?.irVersion === '2.0') {
    return {
      ...DEFAULT_V2_TYPE_PROFILE,
      irVersion: '2.0',
    };
  }
  return DEFAULT_V2_TYPE_PROFILE;
}

function isSortedUniqueStrings(items: unknown[]): boolean {
  let prev: string | null = null;
  for (const item of items) {
    if (typeof item !== 'string') return false;
    if (prev !== null && prev >= item) return false;
    prev = item;
  }
  return true;
}
