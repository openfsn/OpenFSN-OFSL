// SDK 前导代码生成：集中产出 TypeScript 内联类型与 Canonical JSON 类型表。

export function buildTypescriptInlinePreamble(namedTypeModels = {}, target, canonicalJsonTypesLiteral = '{}', moduleName = '') {
  const jsonValueDeclaration = target === 'ts'
    ? 'export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };\r\n\r\n'
    : '';
  return `${jsonValueDeclaration}${buildTypescriptInlineTypeDeclarations(namedTypeModels, target, moduleName)}const OFSL_CANONICAL_JSON_TYPES = ${canonicalJsonTypesLiteral} as Record<string, import('@openfsn/ofsl-runtime').OfslNamedType>;
`;
}

export function buildTypescriptStringSupportCode(moduleName = '') {
  return `
const OFSL_TEXT_ENCODER = new TextEncoder();

function assertValidUnicodeString(value: string, name: string): void {
  for (let index = 0; index < value.length; index += 1) {
    const unit = value.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) {
        throw new OFSLError('${moduleName}', -2, 'OFSN_ERR_INVALID_ARG', name + ' contains a lone surrogate');
      }
      index += 1;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      throw new OFSLError('${moduleName}', -2, 'OFSN_ERR_INVALID_ARG', name + ' contains a lone surrogate');
    }
  }
}

`;
}

function buildTypescriptInlineTypeDeclarations(namedTypeModels = {}, target, moduleName) {
  const declarations = Object.values(namedTypeModels)
    .filter((model) => model?.kind === 'struct')
    .map((model) => {
      const fields = (model.fields ?? [])
        .map((field) => `  ${field.name}: ${field.publicTypes?.[target] ?? 'unknown'};`)
        .join('\r\n');
      return `export interface ${model.name} {\r\n${fields}\r\n}`;
    });
  return declarations.length > 0 ? `${declarations.join('\r\n\r\n')}\r\n\r\n` : '';
}

export function buildCanonicalJsonTypesLiteral(types = {}) {
  const canonicalTypes = Object.fromEntries(
    Object.entries(types)
      .filter(([, definition]) => definition?.kind === 'struct' || definition?.kind === 'enum' || definition?.kind === 'alias')
      .map(([name, definition]) => [name, definition]),
  );
  return JSON.stringify(canonicalTypes, null, 2);
}
