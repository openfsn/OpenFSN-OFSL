import { resolveTypeProfileByIdlVersion } from '../../scripts/compiler/lib/type-registry.mjs';

// 历史格式用例显式锁定 2.0，生产 v2 的 2.1 需求不得因此回退。
export const legacyV2Profile = resolveTypeProfileByIdlVersion('2.0.0');
