// OFSL Schema 校验默认参数列表的唯一真源，与根 package.json 的 validate:schema 保持语义对齐。
// 供 release 门禁（scripts/release/lib/commandGates.mjs）及其他脚本统一引用。

export const SCHEMA_VALIDATE_ARGS = Object.freeze([
  'ofsl/schema/*.schema.json',
  'ofsl/registry/verify-ir-rules.json',
  'ofsl/registry/errors.json',
  'ofsl/registry/sdk-targets.json',
  'ofsl/registry/modules.json',
  'generator/src/idlc-schema-map.json',
  'ofsl/ir/**/*.json',
  'ofsl/idl/**/*.json',
]);
