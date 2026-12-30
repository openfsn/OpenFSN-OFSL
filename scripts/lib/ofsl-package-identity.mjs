export function isOfslNpmPackageName(name) {
  return typeof name === 'string' && /^@openfsn\/[a-z0-9_-]+$/u.test(name);
}

// 从注册表按契约单元选择所属 SDK 组合，保持包身份判定一致。
export function selectOfslSdkComposition(registry, unit) {
  const selected = Object.entries(registry.sdkCompositions ?? {})
    .filter(([, candidate]) => candidate.contractUnits?.includes(unit))
    .sort(([, left], [, right]) => String(left.packageName).localeCompare(String(right.packageName)))[0];
  return selected ? { id: `composition:${selected[0]}`, composition: selected[1] } : null;
}
