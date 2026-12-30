// 编译批次的制品发布边界：任一单元失败时禁止比较或覆盖整批产物。
export function publishCompiledArtifacts(
  compiledUnits,
  { failures, check, compareExisting, writeText },
) {
  if (failures.length > 0) {
    return;
  }
  for (const { path, text } of compiledUnits.flatMap((unit) => unit.artifacts)) {
    if (check) compareExisting(path, text, failures);
    else writeText(path, text);
  }
}
