import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { repoRoot } from '../lib/ofsl-contract-utils.mjs';
import {
  PRIMITIVE_TYPE_DESCRIPTORS,
  PRIMITIVE_TYPE_NAMES,
  VALUE_KIND_DESCRIPTORS,
} from './lib/type-registry.mjs';
import {
  FOUNDATION_CAPABILITIES,
  FOUNDATION_GLOBAL_SYMBOL_NAMES,
} from './lib/foundation-symbol-catalog.mjs';

const schemaPaths = [
  'ofsl/schema/ir.v1.schema.json',
  'ofsl/schema/idl.v1.schema.json',
  'ofsl/schema/ir.v2.schema.json',
  'ofsl/schema/idl.v2.schema.json',
];
const descriptorPath = 'ofsl/registry/primitive-types.generated.json';
const cppValueKindPath = 'cpp/core/ofstd/ofstd_value_kind_registry.generated.h';
const write = process.argv.includes('--write');
const failures = [];

for (const schemaPath of schemaPaths) {
  const absolutePath = resolve(repoRoot, schemaPath);
  const source = readFileSync(absolutePath, 'utf8');
  let projected = projectPrimitiveEnum(source, schemaPath);
  if (schemaPath.endsWith('.v2.schema.json')) {
    projected = projectFoundationSymbolNames(projected, schemaPath);
    projected = projectFoundationCapabilities(projected, schemaPath);
  }
  if (source === projected) {
    continue;
  }
  if (write) {
    writeFileSync(absolutePath, projected, 'utf8');
  } else {
    failures.push(`${schemaPath}: primitiveTypeName.enum 与 type-registry owner 不一致`);
  }
}

const descriptorAbs = resolve(repoRoot, descriptorPath);
const descriptorText = `${JSON.stringify({
  schemaVersion: 1,
  generatedFrom: 'scripts/compiler/lib/type-registry.mjs',
  primitives: PRIMITIVE_TYPE_DESCRIPTORS.map((descriptor) => ({
    id: descriptor.id,
    name: descriptor.name,
    qualifiedName: descriptor.qualifiedName,
    cCarrier: descriptor.cCarrier,
    widthBits: descriptor.widthBits,
    signed: descriptor.signed,
    floatingPoint: descriptor.floatingPoint,
    wireClass: descriptor.wireClass,
    futureValueClass: descriptor.futureValueClass,
  })),
  valueKinds: VALUE_KIND_DESCRIPTORS,
}, null, 2)}\n`;
let currentDescriptor = '';
try {
  currentDescriptor = readFileSync(descriptorAbs, 'utf8');
} catch {
  // 缺失派生制品与内容漂移使用同一门禁路径。
}
if (currentDescriptor !== descriptorText) {
  if (write) writeFileSync(descriptorAbs, descriptorText, 'utf8');
  else failures.push(`${descriptorPath}: 与 type-registry owner 不一致`);
}

const cppValueKindText = buildCppValueKindProjection();
const cppValueKindAbs = resolve(repoRoot, cppValueKindPath);
let currentCppValueKind = '';
try {
  currentCppValueKind = readFileSync(cppValueKindAbs, 'utf8');
} catch {
  // 缺失派生制品与内容漂移使用同一门禁路径。
}
if (currentCppValueKind !== cppValueKindText) {
  if (write) writeFileSync(cppValueKindAbs, cppValueKindText, 'utf8');
  else failures.push(`${cppValueKindPath}: 与 type-registry owner 不一致`);
}

if (failures.length > 0) {
  for (const failure of failures) {
    console.error(`[OFSL primitive projection] ${failure}`);
  }
  process.exit(1);
}

console.log(`[OFSL primitive projection] ${write ? '已同步' : '检查通过'}：${[...schemaPaths, descriptorPath, cppValueKindPath].join(', ')}`);

function buildCppValueKindProjection() {
  const rows = VALUE_KIND_DESCRIPTORS.map((descriptor) => (
    `    {${descriptor.value}, ${descriptor.hashable}, ${descriptor.orderable}},`
  )).join('\n');
  return `#ifndef OPENFSN_OFSL_CPP_CORE_OFSTD_OFSTD_VALUE_KIND_REGISTRY_GENERATED_H_\n#define OPENFSN_OFSL_CPP_CORE_OFSTD_OFSTD_VALUE_KIND_REGISTRY_GENERATED_H_\n\n// 由 scripts/compiler/lib/type-registry.mjs 机械生成，禁止手工编辑。\n// @aiep ofsl-ofstd-v0-4-0-value-collections-json-plan#feature/value-contract\n\n#include <array>\n#include <cstdint>\n\nnamespace ofsl::ofstd {\n\nstruct ValueKindDescriptor final {\n  std::int32_t value;\n  bool hashable;\n  bool orderable;\n};\n\ninline constexpr std::array<ValueKindDescriptor, ${VALUE_KIND_DESCRIPTORS.length}> kValueKindDescriptors{{\n${rows}\n}};\n\ninline constexpr const ValueKindDescriptor* findValueKind(std::int32_t value) noexcept {\n  for (const auto& descriptor : kValueKindDescriptors) {\n    if (descriptor.value == value) return &descriptor;\n  }\n  return nullptr;\n}\n\n}  // namespace ofsl::ofstd\n\n#endif\n`;
}

function projectPrimitiveEnum(source, schemaPath) {
  const lines = source.split(/(?<=\n)/);
  const ownerIndex = lines.findIndex((line) => line.includes('"primitiveTypeName"'));
  if (ownerIndex < 0) {
    throw new Error(`${schemaPath}: missing $defs.primitiveTypeName`);
  }
  const enumIndex = lines.findIndex((line, index) => index > ownerIndex && line.includes('"enum"'));
  if (enumIndex < 0) {
    throw new Error(`${schemaPath}: missing primitiveTypeName.enum`);
  }
  const endIndex = lines.findIndex((line, index) => index > enumIndex && /^\s*\]/.test(line));
  if (endIndex < 0) {
    throw new Error(`${schemaPath}: primitiveTypeName.enum is not a multiline array`);
  }
  const enumIndent = /^\s*/.exec(lines[enumIndex])?.[0] ?? '';
  const valueIndent = `${enumIndent}  `;
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const projectedLines = PRIMITIVE_TYPE_NAMES.map((name, index) => (
    `${valueIndent}${JSON.stringify(name)}${index + 1 === PRIMITIVE_TYPE_NAMES.length ? '' : ','}${eol}`
  ));
  lines.splice(enumIndex + 1, endIndex - enumIndex - 1, ...projectedLines);
  return lines.join('');
}

function projectFoundationSymbolNames(source, schemaPath) {
  const lines = source.split(/(?<=\n)/);
  const foundationSymbolIndex = lines.findIndex((line) => line.includes('"foundationSymbol"'));
  if (foundationSymbolIndex < 0) {
    throw new Error(`${schemaPath}: missing $defs.foundationSymbol`);
  }
  const nameIndex = lines.findIndex((line, index) => index > foundationSymbolIndex && line.includes('"name": { "enum"'));
  if (nameIndex < 0) {
    throw new Error(`${schemaPath}: missing foundationSymbol.name.enum`);
  }
  const endIndex = lines.findIndex((line, index) => index > nameIndex && /^\s*\]\s*}\s*,?\s*$/.test(line));
  if (endIndex < 0) {
    throw new Error(`${schemaPath}: foundationSymbol.name.enum is not a multiline array`);
  }
  const enumIndent = /^\s*/.exec(lines[nameIndex])?.[0] ?? '';
  const valueIndent = `${enumIndent}  `;
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const projectedLines = FOUNDATION_GLOBAL_SYMBOL_NAMES.map((name, index) => (
    `${valueIndent}${JSON.stringify(name)}${index + 1 === FOUNDATION_GLOBAL_SYMBOL_NAMES.length ? '' : ','}${eol}`
  ));
  lines.splice(nameIndex + 1, endIndex - nameIndex - 1, ...projectedLines);
  return lines.join('');
}

function projectFoundationCapabilities(source, schemaPath) {
  const lines = source.split(/(?<=\n)/);
  const capabilityIndex = lines.findIndex((line) => line.includes('"foundationCapability"'));
  if (capabilityIndex < 0) {
    throw new Error(`${schemaPath}: missing $defs.foundationCapability`);
  }
  const oneOfIndex = lines.findIndex((line, index) => index > capabilityIndex && line.includes('"oneOf": ['));
  if (oneOfIndex < 0) {
    throw new Error(`${schemaPath}: missing foundationCapability.oneOf`);
  }
  const endIndex = lines.findIndex((line, index) => index > oneOfIndex && /^\s*\]\s*,?\s*$/.test(line));
  if (endIndex < 0) {
    throw new Error(`${schemaPath}: foundationCapability.oneOf is not a multiline array`);
  }
  const enumIndent = /^\s*/.exec(lines[oneOfIndex])?.[0] ?? '';
  const valueIndent = `${enumIndent}  `;
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const projectedLines = FOUNDATION_CAPABILITIES.map((capability, index) => (
    `${valueIndent}{ "properties": { "available": { "const": ${capability.available} }, "id": { "const": ${capability.id} }, "name": { "const": ${JSON.stringify(capability.name)} } } }${index + 1 === FOUNDATION_CAPABILITIES.length ? '' : ','}${eol}`
  ));
  lines.splice(oneOfIndex + 1, endIndex - oneOfIndex - 1, ...projectedLines);
  return lines.join('');
}
