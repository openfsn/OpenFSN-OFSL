// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1a-target-support-diagnostics
// 命名类型与签名基础解析器：从 DSL 源码或受控 *.ofsl-types.ts AST 中提取 struct/enum/resource/callback/alias/union 定义。
import ts from 'typescript';
import { parseTags } from './common.mjs';
import { isPrimitiveTypeName, VALUE_KIND_DESCRIPTORS } from './type-registry.mjs';

const MAX_ENUM_VALUE = 2147483647;

export function parseNamedTypes(sourceFile, serviceClass, sourcePath, failures) {
  if (!sourceFile) {
    return [];
  }
  const typeNames = new Set();
  const namedTypes = [];
  for (const statement of sourceFile.statements) {
    if (ts.isInterfaceDeclaration(statement)) {
      namedTypes.push(parseInterfaceType(statement, sourceFile, sourcePath, failures));
      continue;
    }
    if (ts.isTypeAliasDeclaration(statement)) {
      namedTypes.push(parseTypeAlias(statement, sourceFile, sourcePath, failures));
      continue;
    }
    if (ts.isEnumDeclaration(statement)) {
      namedTypes.push(parseEnumType(statement, sourceFile, sourcePath, failures));
      continue;
    }
    if (ts.isClassDeclaration(statement) && statement !== serviceClass && statement.name) {
      failures.push(
        `${sourcePath}: 普通 data class ${statement.name.text} 不属于公开 DSL；请使用 interface 或对象 type alias 声明 struct`,
      );
    }
  }

  for (const typeDef of namedTypes) {
    if (!typeDef?.name) {
      continue;
    }
    if (typeNames.has(typeDef.name)) {
      failures.push(`${sourcePath}: duplicate named type ${typeDef.name}`);
      continue;
    }
    typeNames.add(typeDef.name);
  }
  return namedTypes.filter(Boolean);
}

function parseInterfaceType(node, sourceFile, sourcePath, failures) {
  const tags = parseTags(getNodeDocText(node, sourceFile));
  rejectRegistryDirective(tags, sourcePath, node.name.text, failures);
  const kind = resolveInterfaceKind(tags, sourcePath, node.name.text, failures);
  validateNamedTypeHeader(node, sourcePath, 'interface', failures);
  if (kind === 'resource') {
    return {
      ...parseResourceType(node, tags, sourcePath, failures),
      ...parsePublicTypeMetadataTags(tags, sourcePath, node.name.text, failures),
    };
  }
  return {
    name: node.name.text,
    kind,
    fields: parseStructMembers(node.members, sourceFile, sourcePath, node.name.text, failures),
    ...parsePublicTypeMetadataTags(tags, sourcePath, node.name.text, failures),
  };
}

function parseTypeAlias(node, sourceFile, sourcePath, failures) {
  const tags = parseTags(getNodeDocText(node, sourceFile));
  rejectRegistryDirective(tags, sourcePath, node.name.text, failures);
  validateNamedTypeHeader(node, sourcePath, 'type alias', failures);
  const kinds = [...new Set((tags.get('ofsl.kind') ?? []).map((value) => value.trim()).filter(Boolean))];
  const directPrimitive = node.type ? normalizeTypeToken(node.type.getText(sourceFile)) : null;
  if (directPrimitive && isPrimitiveTypeName(directPrimitive)) {
    if (kinds.length > 0) {
      failures.push(`${sourcePath}: primitive type alias ${node.name.text} must not declare @ofsl.kind`);
    }
    return {
      name: node.name.text,
      kind: 'alias',
      target: directPrimitive,
      ...parsePublicTypeMetadataTags(tags, sourcePath, node.name.text, failures),
    };
  }
  if (ts.isFunctionTypeNode(node.type)) {
    if (kinds.length !== 1 || kinds[0] !== 'callback') {
      failures.push(`${sourcePath}: callback ${node.name.text} must declare exactly one @ofsl.kind callback`);
    }
    return {
      name: node.name.text,
      kind: 'callback',
      params: parseParams(node.type.parameters, sourceFile, sourcePath, `callback ${node.name.text}`, failures),
      returns: normalizeTypeToken(node.type.type?.getText(sourceFile) ?? 'void'),
      throws_status: true,
      ...parsePublicTypeMetadataTags(tags, sourcePath, node.name.text, failures),
    };
  }
  if (ts.isTypeReferenceNode(node.type) && node.type.typeName.getText(sourceFile) === 'Record') {
    if (kinds.length > 0) {
      failures.push(`${sourcePath}: map 类型别名 ${node.name.text} 不得声明 @ofsl.kind`);
    }
    return {
      name: node.name.text,
      kind: 'alias',
      target: normalizeTypeToken(node.type.getText(sourceFile)),
      ...parsePublicTypeMetadataTags(tags, sourcePath, node.name.text, failures),
    };
  }
  if (ts.isUnionTypeNode(node.type)) {
    if (kinds.length !== 1 || kinds[0] !== 'union') {
      failures.push(`${sourcePath}: discriminated union ${node.name.text} must declare exactly one @ofsl.kind union`);
    }
    return {
      name: node.name.text,
      kind: 'union',
      discriminator: 'kind',
      variants: parseDiscriminatedUnionVariants(node, sourceFile, sourcePath, failures),
      ...parsePublicTypeMetadataTags(tags, sourcePath, node.name.text, failures),
    };
  }
  if (kinds.length > 0 && (kinds.length !== 1 || kinds[0] !== 'struct')) {
    failures.push(`${sourcePath}: type alias ${node.name.text} @ofsl.kind must be struct, callback or union`);
  }
  if (!ts.isTypeLiteralNode(node.type)) {
    failures.push(`${sourcePath}: type alias ${node.name.text} must declare an object struct or named callback function`);
    return {
      name: node.name.text,
      kind: 'struct',
      fields: [],
      ...parsePublicTypeMetadataTags(tags, sourcePath, node.name.text, failures),
    };
  }
  return {
    name: node.name.text,
    kind: 'struct',
    fields: parseStructMembers(node.type.members, sourceFile, sourcePath, node.name.text, failures),
    ...parsePublicTypeMetadataTags(tags, sourcePath, node.name.text, failures),
  };
}

function validateNamedTypeHeader(node, sourcePath, kind, failures) {
  if (node.typeParameters?.length > 0) {
    failures.push(`${sourcePath}: ${kind} ${node.name.text} must not declare type parameters`);
  }
  if (node.heritageClauses?.length > 0) {
    failures.push(`${sourcePath}: ${kind} ${node.name.text} must not extend or implement other types`);
  }
  if (!/^[A-Z][A-Za-z0-9]{0,127}$/.test(node.name.text)) {
    failures.push(`${sourcePath}: ${kind} name ${node.name.text} must be PascalCase`);
  }
}

function parseDiscriminatedUnionVariants(node, sourceFile, sourcePath, failures) {
  const variants = [];
  for (const [index, variantNode] of node.type.types.entries()) {
    const path = `${node.name.text} variant ${index + 1}`;
    if (!ts.isTypeLiteralNode(variantNode)) {
      failures.push(`${sourcePath}: discriminated union ${path} must be an object type literal`);
      continue;
    }
    const properties = [...variantNode.members];
    const discriminator = properties.find((member) => ts.isPropertySignature(member) && getPropertyName(member.name) === 'kind');
    if (!discriminator || !ts.isPropertySignature(discriminator) || !discriminator.type
      || !ts.isLiteralTypeNode(discriminator.type) || !ts.isStringLiteral(discriminator.type.literal)) {
      failures.push(`${sourcePath}: discriminated union ${path} must declare kind as one string literal`);
      continue;
    }
    if (discriminator.questionToken) {
      failures.push(`${sourcePath}: discriminated union ${path}.kind must be required`);
    }
    const payloadMembers = properties.filter((member) => member !== discriminator);
    if (payloadMembers.length === 0) {
      failures.push(`${sourcePath}: discriminated union ${path} must declare at least one payload field`);
    }
    variants.push({
      tag: discriminator.type.literal.text,
      fields: parseStructMembers(payloadMembers, sourceFile, sourcePath, path, failures),
    });
  }
  return variants;
}

function parseEnumType(node, sourceFile, sourcePath, failures) {
  validateNamedTypeHeader(node, sourcePath, 'enum', failures);
  const tags = parseTags(getNodeDocText(node, sourceFile));
  const enumBase = parseEnumBase(tags.get('ofsl.enum_base') ?? [], sourcePath, node.name.text, failures);
  const kinds = [...new Set((tags.get('ofsl.kind') ?? []).map((value) => value.trim()).filter(Boolean))];
  if (kinds.length !== 1 || kinds[0] !== 'enum') {
    failures.push(`${sourcePath}: enum ${node.name.text} must declare exactly one @ofsl.kind enum`);
  }
  if (!hasModifier(node, ts.SyntaxKind.ExportKeyword) || !hasModifier(node, ts.SyntaxKind.ConstKeyword)) {
    failures.push(`${sourcePath}: enum ${node.name.text} must be declared export const enum`);
  }

  const registryTags = (tags.get('ofsl.registry') ?? []).map((value) => value.trim());
  if (registryTags.length > 0) {
    if (registryTags.length !== 1 || registryTags[0] !== 'value-kind') {
      failures.push(`${sourcePath}: enum ${node.name.text} must declare exactly one @ofsl.registry value-kind`);
    }
    const registryOwner = (sourcePath === 'ofsl/dsl/modules/collections/collections.ofsl.ts' && node.name.text === 'ValueKind')
      || (sourcePath === 'ofsl/dsl/modules/synchronization/synchronization.ofsl.ts' && node.name.text === 'QueueValueKind');
    if (!registryOwner) {
      failures.push(`${sourcePath}: @ofsl.registry value-kind is only allowed on collections.ValueKind or synchronization.QueueValueKind`);
    }
    if (node.members.length !== 0) {
      failures.push(`${sourcePath}: registry-derived enum ${node.name.text} must not duplicate values in DSL`);
    }
    return {
      name: node.name.text,
      kind: 'enum',
      values: VALUE_KIND_DESCRIPTORS.map(({ enumName: name, value }) => ({ name, value })),
      ...parsePublicTypeMetadataTags(tags, sourcePath, node.name.text, failures),
    };
  }

  const values = [];
  const names = new Set();
  for (const [index, member] of node.members.entries()) {
    const memberName = ts.isIdentifier(member.name) ? member.name.text : undefined;
    if (!memberName || !/^[A-Z][A-Z0-9_]{0,63}$/.test(memberName)) {
      failures.push(`${sourcePath}: enum ${node.name.text} member name must use OFSN constant style`);
      continue;
    }
    if (names.has(memberName)) {
      failures.push(`${sourcePath}: enum ${node.name.text} member ${memberName} must be unique`);
      continue;
    }
    names.add(memberName);
    if (!member.initializer || !ts.isNumericLiteral(member.initializer)) {
      failures.push(`${sourcePath}: enum ${node.name.text}.${memberName} must use an explicit positive integer literal`);
      continue;
    }
    const value = Number(member.initializer.text);
    if (!Number.isSafeInteger(value)) {
      failures.push(`${sourcePath}: enum ${node.name.text}.${memberName} must use a safe integer literal`);
      continue;
    }
    if (value > MAX_ENUM_VALUE) {
      failures.push(`${sourcePath}: enum ${node.name.text} values must not exceed ${MAX_ENUM_VALUE}`);
    }
    if (index === 0 && value !== enumBase) {
      failures.push(`${sourcePath}: enum ${node.name.text} must start at ${enumBase}`);
    } else if (value !== index + enumBase) {
      failures.push(`${sourcePath}: enum ${node.name.text} must use contiguous values from ${enumBase}`);
    }
    values.push({ name: memberName, value });
  }
  if (node.members.length === 0) {
    failures.push(`${sourcePath}: enum ${node.name.text} must declare at least one value`);
  }
  return {
    name: node.name.text,
    kind: 'enum',
    values,
    ...parsePublicTypeMetadataTags(tags, sourcePath, node.name.text, failures),
  };
}

function parseEnumBase(values, sourcePath, typeName, failures) {
  if (values.length === 0) return 1;
  if (values.length !== 1 || !['0', '1'].includes(values[0].trim())) {
    failures.push(`${sourcePath}: enum ${typeName} @ofsl.enum_base must be exactly 0 or 1`);
    return 1;
  }
  const base = Number(values[0]);
  if (base === 0 && !(sourcePath === 'ofsl/dsl/modules/logger/logger.ofsl.ts' && typeName === 'LogLevel')) {
    failures.push(`${sourcePath}: enum ${typeName} @ofsl.enum_base 0 is reserved for logger.LogLevel`);
    return 1;
  }
  return base;
}

function rejectRegistryDirective(tags, sourcePath, typeName, failures) {
  if ((tags.get('ofsl.registry') ?? []).length > 0) {
    failures.push(`${sourcePath}: @ofsl.registry value-kind is only allowed on collections.ValueKind; found on ${typeName}`);
  }
}

function resolveInterfaceKind(tags, sourcePath, typeName, failures) {
  const values = [...new Set((tags.get('ofsl.kind') ?? []).map((value) => value.trim()).filter(Boolean))];
  if (values.length === 0) {
    return 'struct';
  }
  if (values.length !== 1) {
    failures.push(`${sourcePath}: interface ${typeName} must declare at most one @ofsl.kind`);
    return 'struct';
  }
  if (values[0] !== 'struct' && values[0] !== 'resource') {
    failures.push(`${sourcePath}: interface ${typeName} @ofsl.kind must be struct or resource`);
    return 'struct';
  }
  return values[0];
}

function parseResourceType(node, tags, sourcePath, failures) {
  if (node.members.length > 0) {
    failures.push(`${sourcePath}: resource ${node.name.text} must not declare fields`);
  }
  return {
    name: node.name.text,
    kind: 'resource',
    lifecycle: parseResourceLifecycle(tags.get('ofsl.lifecycle') ?? [], sourcePath, node.name.text, failures),
  };
}

function parseResourceLifecycle(values, sourcePath, typeName, failures) {
  if (values.length === 0) {
    failures.push(`${sourcePath}: resource ${typeName} must declare @ofsl.lifecycle create=<method> destroy=<method>`);
    return { create: 'invalidCreate', destroy: 'invalidDestroy' };
  }

  let create;
  let destroy;
  let ownerCleanup;
  for (const value of values) {
    const tokens = value.split(/[,\s]+/).filter(Boolean);
    for (const token of tokens) {
      const match = /^(create|destroy|ownerCleanup)=([A-Za-z_][A-Za-z0-9_]*)$/.exec(token);
      if (!match) {
        failures.push(`${sourcePath}: resource ${typeName} @ofsl.lifecycle must be create=<method> destroy=<method>`);
        continue;
      }
      if (match[1] === 'create') {
        create = match[2];
      } else if (match[1] === 'destroy') {
        destroy = match[2];
      } else {
        ownerCleanup = match[2];
      }
    }
  }

  if (!create || !destroy) {
    failures.push(`${sourcePath}: resource ${typeName} @ofsl.lifecycle must declare both create and destroy`);
  }

  return {
    create: create ?? 'invalidCreate',
    destroy: destroy ?? 'invalidDestroy',
    ...(ownerCleanup ? { ownerCleanup } : {}),
  };
}

function parseStructMembers(members, sourceFile, sourcePath, typeName, failures) {
  const fields = [];
  for (const member of members) {
    if (!ts.isPropertySignature(member)) {
      failures.push(`${sourcePath}: struct ${typeName} may only declare typed properties`);
      continue;
    }
    fields.push(parseStructProperty(member, sourceFile, sourcePath, typeName, failures));
  }
  return fields;
}

function parseStructProperty(member, sourceFile, sourcePath, typeName, failures) {
  const fieldName = getPropertyName(member.name);
  if (!fieldName) {
    failures.push(`${sourcePath}: struct ${typeName} field name must be an identifier`);
  }
  if (member.questionToken) {
    failures.push(`${sourcePath}: struct ${typeName}.${fieldName ?? '[field]'} optional property syntax is not allowed; use T | null`);
  }
  if (!member.type) {
    failures.push(`${sourcePath}: struct ${typeName}.${fieldName ?? '[field]'} missing type`);
  }
  return {
    name: fieldName ?? 'invalidField',
    type: normalizeTypeToken(member.type ? member.type.getText(sourceFile) : 'void'),
  };
}

function getPropertyName(name) {
  return ts.isIdentifier(name) ? name.text : undefined;
}

export function parseParams(parameters, sourceFile, sourcePath, fnName, failures) {
  const parsed = [];
  for (const parameter of parameters) {
    if (!ts.isIdentifier(parameter.name)) {
      failures.push(`${sourcePath}: ${fnName} parameter must be an identifier`);
      continue;
    }
    if (parameter.questionToken) {
      failures.push(`${sourcePath}: ${fnName} parameter ${parameter.name.text} optional parameter syntax is not allowed; use T | null`);
    }
    if (!parameter.type) {
      failures.push(`${sourcePath}: ${fnName} parameter ${parameter.name.text} missing type`);
      parsed.push({ name: parameter.name.text, type: 'void' });
      continue;
    }
    parsed.push({
      name: parameter.name.text,
      type: normalizeTypeToken(parameter.type.getText(sourceFile)),
    });
  }
  return parsed;
}

export function parsePublicMetadataTags(tags, sourcePath, fnName, failures) {
  const fields = [
    ['ofsl.action', 'action'],
    ['ofsl.exposure', 'exposure'],
    ['ofsl.public_owner', 'publicOwner'],
    ['ofsl.public_subject', 'publicSubject'],
    ['ofsl.public_verb', 'publicVerb'],
    ['ofsl.c_symbol', 'cSymbol'],
    ['ofsl.public_method', 'publicMethod'],
    ['ofsl.async_public_method', 'asyncPublicMethod'],
    ['ofsl.generated_core_anchor', 'generatedCoreAnchor'],
  ];
  const metadata = {};
  for (const [tagName, fieldName] of fields) {
    const values = tags.get(tagName) ?? [];
    if (values.length === 0) continue;
    if (values.length !== 1 || !values[0].trim()) {
      failures.push(`${sourcePath}: ${fnName} @${tagName} must appear exactly once when declared`);
      continue;
    }
    const value = values[0].trim();
    if (value === 'null' && ['publicOwner', 'publicSubject', 'publicVerb', 'cSymbol', 'publicMethod'].includes(fieldName)) {
      metadata[fieldName] = null;
      continue;
    }
    metadata[fieldName] = value;
  }
  return metadata;
}

function parsePublicTypeMetadataTags(tags, sourcePath, typeName, failures) {
  const metadata = parsePublicMetadataTags(tags, sourcePath, typeName, failures);
  const resourceCapabilityValues = tags.get('ofsl.resource_capability') ?? [];
  if (resourceCapabilityValues.length > 0) {
    if (resourceCapabilityValues.length !== 1 || !resourceCapabilityValues[0].trim()) {
      failures.push(`${sourcePath}: ${typeName} @ofsl.resource_capability must appear exactly once when declared`);
    } else {
      metadata.resourceCapability = resourceCapabilityValues[0].trim();
    }
  }
  const threadSafe = parseBooleanTag(tags.get('ofsl.thread_safe') ?? [], 'ofsl.thread_safe', sourcePath, typeName, failures);
  if (threadSafe !== undefined) metadata.threadSafe = threadSafe;
  const rejectUnknownFields = parseBooleanTag(tags.get('ofsl.reject_unknown_fields') ?? [], 'ofsl.reject_unknown_fields', sourcePath, typeName, failures);
  if (rejectUnknownFields !== undefined) metadata.rejectUnknownFields = rejectUnknownFields;
  return metadata;
}

export function parseBooleanTag(values, tagName, sourcePath, fnName, failures) {
  if (values.length === 0) return undefined;
  if (values.length !== 1 || !['true', 'false'].includes(values[0])) {
    failures.push(`${sourcePath}: ${fnName} @${tagName} must be exactly true or false`);
    return undefined;
  }
  return values[0] === 'true';
}

export function hasModifier(node, kind) {
  return node.modifiers?.some((modifier) => modifier.kind === kind) === true;
}

export function getNodeDocText(node, sourceFileOrText) {
  const docs = node.jsDoc ?? [];
  if (docs.length === 0) {
    return '';
  }
  return docs
    .map((doc) => (ts.isSourceFile(sourceFileOrText) ? doc.getText(sourceFileOrText) : doc.getText()))
    .join('\n');
}

export function normalizeTypeToken(rawType) {
  return rawType.replace(/\s+/g, '');
}
