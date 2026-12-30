import { toPascalCase } from './common.mjs';

// 读取受限 TS 头部元数据标签，校验必要项并补齐 since 默认值，尽量保持旧脚本行为一致。
export function readMetadata(sourcePath, tags, failures) {
  const metadata = {
    module: readRequiredTag(tags, 'ofsl.file.idlModule', sourcePath, failures),
    namespace: readRequiredTag(tags, 'ofsl.file.module', sourcePath, failures),
    since: tags.get('ofsl.file.version')?.[0] ?? '1.0.0',
    contractKind: tags.get('ofsl.file.contractKind')?.[0] ?? 'module',
    generatedCoreAnchorNamespace: tags.get('ofsl.file.generated_core_anchor_namespace')?.[0] ?? null,
  };

  if (metadata.contractKind !== 'module' && metadata.contractKind !== 'foundation') {
    failures.push(`${sourcePath}: @ofsl.file.contractKind must be module or foundation`);
  }
  if (metadata.contractKind === 'foundation' && metadata.module !== 'foundation') {
    failures.push(`${sourcePath}: reserved foundation contract kind is only allowed for foundation`);
  }
  if (metadata.module === 'foundation' && metadata.contractKind !== 'foundation') {
    failures.push(`${sourcePath}: foundation must declare @ofsl.file.contractKind foundation`);
  }
  if (metadata.contractKind !== 'foundation' && tags.has('ofsl.foundation.symbol')) {
    failures.push(`${sourcePath}: @ofsl.foundation.symbol is only allowed on the reserved foundation contract`);
  }
  if (metadata.contractKind !== 'foundation' && tags.has('ofsl.foundation.capability')) {
    failures.push(`${sourcePath}: @ofsl.foundation.capability is only allowed on the reserved foundation contract`);
  }
  if (metadata.contractKind !== 'foundation' && tags.has('ofsl.foundation.error')) {
    failures.push(`${sourcePath}: @ofsl.foundation.error is only allowed on the reserved foundation contract`);
  }

  if (metadata.namespace !== `ofsl.${metadata.module}`) {
    failures.push(`${sourcePath}: @ofsl.file.module must equal ofsl.${metadata.module}`);
  }
  if (metadata.generatedCoreAnchorNamespace !== null
      && metadata.generatedCoreAnchorNamespace !== `ofsl::${metadata.module}`) {
    failures.push(`${sourcePath}: @ofsl.file.generated_core_anchor_namespace must equal ofsl::${metadata.module}`);
  }
  if (sourcePath.replaceAll('\\', '/') !== `ofsl/dsl/modules/${metadata.module}/${metadata.module}.ofsl.ts`) {
    failures.push(
      `${sourcePath}: source path must be ofsl/dsl/modules/${metadata.module}/${metadata.module}.ofsl.ts`,
    );
  }

  return {
    ...metadata,
    canonicalServiceName: toPascalCase(metadata.module),
  };
}

export function readRequiredTag(tags, key, sourcePath, failures) {
  const value = tags.get(key)?.[0];
  if (!value) {
    failures.push(`${sourcePath}: missing @${key}`);
    return '';
  }
  return value;
}
