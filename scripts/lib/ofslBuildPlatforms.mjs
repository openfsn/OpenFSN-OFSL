// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1a-target-support-diagnostics
// OFSL 构建平台选择与 RFC-0056 6 维平台分层（必过主体 vs 扩展平台）。
import { resolveNativeArtifactTarget } from '../native/native-artifact-specs.mjs';

const HOST_PLATFORM_NAMES = Object.freeze({
  darwin: 'macos',
  linux: 'linux',
  win32: 'windows',
});

// RFC-0056 必过主体平台与扩展平台分级。
export const REQUIRED_BUILD_PLATFORMS = Object.freeze(['web', 'windows', 'linux']);
export const EXTENDED_BUILD_PLATFORMS = Object.freeze(['macos', 'android', 'ios']);
export const ALL_TARGET_SUPPORT_PLATFORMS = Object.freeze([
  'windows',
  'linux',
  'macos',
  'web',
  'android',
  'ios',
]);
export const SUPPORTED_BUILD_PLATFORMS = Object.freeze(['web', 'windows', 'linux', 'macos']);

const DECLARED_PLATFORMS = new Set(SUPPORTED_BUILD_PLATFORMS);

export function classifyOfslBuildPlatform(platform) {
  if (REQUIRED_BUILD_PLATFORMS.includes(platform)) {
    return Object.freeze({ platform, tier: 'required', buildSupported: true });
  }
  if (EXTENDED_BUILD_PLATFORMS.includes(platform)) {
    return Object.freeze({
      platform,
      tier: 'extended',
      buildSupported: DECLARED_PLATFORMS.has(platform),
    });
  }
  throw new Error(`未知 OFSL 平台维度：${platform}`);
}

export function currentOfslNativePlatform(hostPlatform = process.platform) {
  const target = HOST_PLATFORM_NAMES[hostPlatform];
  if (!target) throw new Error(`当前宿主平台不受 OFSL Native 构建支持：${hostPlatform}`);
  return target;
}

export function assertOfslBuildPlatformSelection(layout, {
  requiredTargets = [],
  completeDelivery = false,
  hostPlatform = process.platform,
  hostArch = process.arch,
} = {}) {
  const selected = layout?.config?.build?.platforms;
  if (!Array.isArray(selected) || selected.length === 0
      || selected.some((target) => typeof target !== 'string' || target.length === 0)) {
    throw new TypeError('OFSL 构建平台配置必须是非空字符串数组');
  }
  if (new Set(selected).size !== selected.length) {
    throw new Error('OFSL 构建平台配置不得重复');
  }
  const unsupported = selected.filter((target) => !DECLARED_PLATFORMS.has(target));
  if (unsupported.length > 0) {
    throw new Error(`当前 OFSL 构建不支持配置平台：${unsupported.join(', ')}`);
  }
  if (!Array.isArray(requiredTargets) || requiredTargets.some((target) => typeof target !== 'string' || target.length === 0)) {
    throw new TypeError('OFSL 构建入口所需平台必须是字符串数组');
  }
  if (typeof completeDelivery !== 'boolean' || (completeDelivery ? requiredTargets.length !== 0 : requiredTargets.length !== 1)) {
    throw new Error('OFSL 构建必须明确选择单轨或完整交付，且两者互斥');
  }

  const nativePlatform = currentOfslNativePlatform(hostPlatform);
  const supportedTargets = ['web', nativePlatform];
  const executionTargets = completeDelivery ? supportedTargets : requiredTargets;
  if (layout?.paths) {
    const outputTarget = layout.paths.outputTarget;
    const hostTarget = resolveNativeArtifactTarget(hostPlatform, hostArch).outputTarget;
    const allowed = completeDelivery || executionTargets[0] === nativePlatform
      ? [hostTarget] : ['web', hostTarget];
    if (layout.paths.historicalReadOnly || !allowed.includes(outputTarget)) {
      throw new Error(`OFSL 构建入口与交付目标不一致：${outputTarget ?? 'missing'}`);
    }
  }
  const invalidRequired = executionTargets.filter((target) => !supportedTargets.includes(target));
  if (invalidRequired.length > 0) {
    throw new Error(`OFSL 构建入口请求了不支持的平台：${invalidRequired.join(', ')}`);
  }
  const missing = executionTargets.filter((target) => !selected.includes(target));
  if (missing.length > 0) {
    throw new Error(`OFSL 构建平台配置缺少本次入口所需目标：${missing.join(', ')}`);
  }
  return [...executionTargets];
}
