// @aiep ofsl-cross-module-plan-0006-canonical-context-c-abi-cutover#feature/generator-canonical-abi
// @aiep ofsl-cross-module-plan-0006-canonical-context-c-abi-cutover#feature/generated-surface
// C ABI 方法体负责前置检查，并按 Core status 提交受管输出。
import { buildManagedCAbiGlueBody } from './managed-route.mjs';
import { buildContextPermissionChecks } from './context-permission-checks.mjs';
import { buildDeferredCoreInputStatements } from './deferred-operation-model.mjs';

export function buildCAbiGlueBody({ fn, cAbi, context }) {
  if (context.coreBinding !== 'generated_core_anchor' || typeof fn.generatedCoreAnchor !== 'string') {
    throw new Error(`${fn.name}: 当前 C ABI glue 只接受 IDL 声明的 generated_core_anchor`);
  }
  if (cAbi.requiresAuth && fn.attributes?.authorizationRoute === 'managed_r1') {
    return buildManagedCAbiGlueBody({ fn, cAbi, context,
      inputChecks: Object.values(buildCAbiInputLowering(cAbi)).filter(Boolean).join('\n'),
      outputChecks: buildCAbiOutputTransportGuards(cAbi),
    });
  }
  if (fn.attributes?.deferred === true) {
    return buildDeferredCoreCAbiGlueBody({ fn, cAbi, permissionChecks: buildContextPermissionChecks(cAbi.requires, { attributes: fn.attributes, definitions: context.idl?.permissionDefinitions }) });
  }
  return buildGeneratedCoreAnchorGlueBody({
    fn,
    cAbi,
    signature: cAbi.signature,
    permissionChecks: buildContextPermissionChecks(cAbi.requires, { attributes: fn.attributes, definitions: context.idl?.permissionDefinitions }),
  });
}

function buildDeferredCoreCAbiGlueBody({ fn, cAbi, permissionChecks }) {
  if (cAbi.explicitOutParams.length !== 0) {
    throw new Error(`${fn.name}: deferred Core anchor 不接受显式 out 参数`);
  }
  if (!['bytes', 'string', 'utf8_json', 'scalar', 'resource', 'void'].includes(cAbi.returns.abiKind)) {
    throw new Error(`${fn.name}: deferred Core anchor 不支持 ${cAbi.returns.abiKind} 结果 carrier`);
  }
  const {
    inputTransportGuards,
    stringGuards,
    enumInputChecks,
    floatInputChecks,
  } = buildCAbiInputLowering(cAbi);
  const inputChecks = [inputTransportGuards, stringGuards, enumInputChecks, floatInputChecks]
    .filter(Boolean)
    .join('\n');
  const inputStatements = buildDeferredCoreInputStatements(cAbi.params);
  const outputTransportGuards = buildCAbiOutputTransportGuards(cAbi);
  const outputNames = declarationNames(cAbi.returns.cDecls);
  const outputPresent = outputNames.find((name) => name.endsWith('_present'));
  let outputHandling = '';
  if (['bytes', 'string', 'utf8_json'].includes(cAbi.returns.abiKind)) {
    const outputPointer = outputNames.find((name) => name.endsWith('_buf'));
    const outputCapacity = outputNames.find((name) => name.endsWith('_cap'));
    const outputLength = outputNames.find((name) => name.endsWith('_len'));
    if (!outputPointer || !outputCapacity || !outputLength) {
      throw new Error(`${fn.name}: deferred Core anchor 缺少 bytes 输出 carrier`);
    }
    outputHandling = `  *${outputLength} = invocation.resultPresent
      ? static_cast<std::uint64_t>(invocation.result.size())
      : 0;
${outputPresent ? `  *${outputPresent} = invocation.resultPresent ? 1 : 0;\n` : ''}  if (!invocation.resultPresent || (${outputPointer} == nullptr && ${outputCapacity} == 0)) return OFSN_OK;
  if (${outputCapacity} < invocation.result.size()) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (!invocation.result.empty()) std::memcpy(${outputPointer}, invocation.result.data(), invocation.result.size());
  return OFSN_OK;`;
  } else if (cAbi.returns.abiKind === 'scalar') {
    const outputValue = outputNames.find((name) => name === 'out_value');
    const valueType = cOutputType(cAbi.returns, fn.name);
    if (!outputValue) throw new Error(`${fn.name}: deferred scalar 缺少 out_value`);
    const enumGuard = cAbi.returns.enumModel
      ? `  if (invocation.resultPresent && !(${cAbi.returns.enumModel.cValues.map((item) => `deferred_result_value == ${item.cName}`).join(' || ') || 'false'})) return OFSN_ERR_INTERNAL;\n`
      : '';
    const boolGuard = cAbi.returns.scalarDescriptor?.name === 'bool'
      ? '  if (invocation.resultPresent && deferred_result_value != 0 && deferred_result_value != 1) return OFSN_ERR_INTERNAL;\n'
      : '';
    outputHandling = `  if (invocation.resultPresent && invocation.result.size() != sizeof(${valueType})) return OFSN_ERR_INTERNAL;
  ${valueType} deferred_result_value{};
  if (invocation.resultPresent) std::memcpy(&deferred_result_value, invocation.result.data(), sizeof(deferred_result_value));
${enumGuard}${boolGuard}  if (invocation.resultPresent) *${outputValue} = deferred_result_value;
${outputPresent ? `  *${outputPresent} = invocation.resultPresent ? 1 : 0;\n` : ''}  return OFSN_OK;`;
  } else if (cAbi.returns.abiKind === 'resource') {
    const declaration = cAbi.returns.cDecls.find((item) => /\*\*\s*out_handle\s*$/u.test(item));
    const match = /^\s*(.+?)\s*\*\*\s*out_handle\s*$/u.exec(String(declaration ?? ''));
    if (!match) throw new Error(`${fn.name}: deferred resource 缺少 typed out_handle`);
    const outputHandleType = `${match[1].trim()}*`;
    outputHandling = `  if (invocation.resultPresent && invocation.result.size() != sizeof(${outputHandleType})) return OFSN_ERR_INTERNAL;
  ${outputHandleType} deferred_result_handle = nullptr;
  if (invocation.resultPresent) std::memcpy(&deferred_result_handle, invocation.result.data(), sizeof(deferred_result_handle));
  if (invocation.resultPresent && deferred_result_handle == nullptr) return OFSN_ERR_INTERNAL;
  if (invocation.resultPresent) *out_handle = deferred_result_handle;
${outputPresent ? `  *${outputPresent} = invocation.resultPresent ? 1 : 0;\n` : ''}  return OFSN_OK;`;
  } else {
    outputHandling = `  if (!invocation.result.empty()) return OFSN_ERR_INTERNAL;
${outputPresent ? `  *${outputPresent} = invocation.resultPresent ? 1 : 0;\n` : ''}  return OFSN_OK;`;
  }
  return `${cAbi.signature} {
${inputChecks ? `${inputChecks}\n` : ''}${outputTransportGuards ? `${outputTransportGuards}\n` : ''}${permissionChecks ? `${permissionChecks}\n` : ''}  ofsl::runtime::DeferredCoreInvocation invocation{};
  invocation.phase = ofsl::runtime::DeferredCorePhase::synchronous;
${inputStatements}
  const auto core_status = ${fn.generatedCoreAnchor}(&invocation);
  if (core_status != OFSN_OK) return core_status;
${outputHandling}
}
`;
}

function buildGeneratedCoreAnchorGlueBody({ fn, cAbi, signature, permissionChecks }) {
  const {
    inputTransportGuards,
    stringGuards,
    enumInputChecks,
    floatInputChecks,
  } = buildCAbiInputLowering(cAbi);
  const inputArgs = cAbi.params.flatMap((param) => declarationNames(param.cDecls));
  if (cAbi.requiresAuth) inputArgs.unshift('context');
  const stagedOutputCarriers = [
    ...cAbi.explicitOutParams.filter((param) => param.abiKind === 'scalar'),
    ...(cAbi.returns.enumModel ? [cAbi.returns] : []),
  ];
  const usedNames = new Set([
    ...inputArgs,
    ...cAbi.explicitOutParams.flatMap((param) => declarationNames(param.cDecls)),
    ...declarationNames(cAbi.returns.cDecls),
  ]);
  const stagedOutputs = stagedOutputCarriers.map((carrier) => {
    const outputName = declarationNames(carrier.cDecls)[0];
    if (!outputName) throw new Error(`${fn.name}: scalar 输出缺少 C ABI output slot`);
    return {
      carrier,
      outputName,
      candidateName: uniqueCIdentifier(`candidate_${outputName}`, usedNames),
      cType: carrier.enumModel?.cType ?? carrier.scalarDescriptor?.cType ?? cOutputType(carrier, fn.name),
      isOptionalReturn: carrier === cAbi.returns && carrier.isOptionalReturn === true,
    };
  });
  const optionalPresenceName = stagedOutputs.some(({ isOptionalReturn }) => isOptionalReturn)
    ? declarationNames(cAbi.returns.cDecls).at(-1)
    : null;
  const optionalPresenceCandidate = optionalPresenceName
    ? uniqueCIdentifier(`candidate_${optionalPresenceName}`, usedNames)
    : null;
  const outputCandidates = new Map(stagedOutputs.map(({ outputName, candidateName }) => [outputName, candidateName]));
  if (optionalPresenceName) outputCandidates.set(optionalPresenceName, optionalPresenceCandidate);
  const outputArgument = (name) => outputCandidates.has(name) ? `&${outputCandidates.get(name)}` : name;
  const args = [
    ...inputArgs,
    ...cAbi.explicitOutParams.flatMap((param) => declarationNames(param.cDecls).map(outputArgument)),
    ...declarationNames(cAbi.returns.cDecls).map(outputArgument),
  ].join(', ');
  const inputChecks = [inputTransportGuards, stringGuards, enumInputChecks, floatInputChecks]
    .filter(Boolean)
    .join('\n');
  const outputTransportGuards = buildCAbiOutputTransportGuards(cAbi);
  if (stagedOutputs.length > 0) {
    const candidateDeclarations = [
      ...stagedOutputs.map(({ cType, candidateName }) => `  ${cType} ${candidateName}{};`),
      ...(optionalPresenceCandidate ? [`  int32_t ${optionalPresenceCandidate}{};`] : []),
    ];
    const statusName = uniqueCIdentifier('generated_core_status', usedNames);
    const enumChecks = stagedOutputs.filter(({ carrier }) => carrier.enumModel).map(({ carrier, candidateName, isOptionalReturn }) => {
      const allowedValues = carrier.enumModel.cValues
        .map((value) => `${candidateName} == ${value.cName}`)
        .join(' || ') || 'false';
      const presentGuard = isOptionalReturn ? `${optionalPresenceCandidate} != 0 && ` : '';
      return `  if (${presentGuard}!(${allowedValues})) return OFSN_ERR_INTERNAL;`;
    });
    const presenceCheck = optionalPresenceCandidate
      ? `  if (${optionalPresenceCandidate} != 0 && ${optionalPresenceCandidate} != 1) return OFSN_ERR_INTERNAL;`
      : '';
    const commits = [
      ...stagedOutputs.map(({ outputName, candidateName, isOptionalReturn }) => (
        isOptionalReturn
          ? `  if (${optionalPresenceCandidate} != 0) *${outputName} = ${candidateName};`
          : `  *${outputName} = ${candidateName};`
      )),
      ...(optionalPresenceCandidate ? [`  *${optionalPresenceName} = ${optionalPresenceCandidate};`] : []),
    ];
    return [
      `${signature} {`,
      ...(inputChecks ? [inputChecks] : []),
      ...(outputTransportGuards ? [outputTransportGuards] : []),
      ...(permissionChecks ? [permissionChecks] : []),
      ...candidateDeclarations,
      `  const auto ${statusName} = ${fn.generatedCoreAnchor}(${args});`,
      `  if (${statusName} != OFSN_OK) return ${statusName};`,
      ...(presenceCheck ? [presenceCheck] : []),
      ...enumChecks,
      ...commits,
      '  return OFSN_OK;',
      '}',
      '',
    ].join('\n');
  }
  const anchored = `${signature} {
${inputChecks ? `${inputChecks}\n` : ''}${outputTransportGuards ? `${outputTransportGuards}\n` : ''}${permissionChecks ? `${permissionChecks}\n` : ''}  return ${fn.generatedCoreAnchor}(${args});
}
`;
  return anchored;
}

function uniqueCIdentifier(preferred, usedNames) {
  let candidate = preferred;
  let suffix = 2;
  while (usedNames.has(candidate)) candidate = `${preferred}_${suffix++}`;
  usedNames.add(candidate);
  return candidate;
}

function cOutputType(carrier, fnName) {
  const declaration = (carrier.cDecls ?? []).find((item) => String(item).includes('*'));
  const match = String(declaration ?? '').match(/^\s*(.+?)\s*\*\s*[A-Za-z_][A-Za-z0-9_]*\s*$/);
  if (!match) throw new Error(`${fnName}: scalar 输出缺少可暂存的 C 类型`);
  return match[1].trim();
}

function declarationNames(declarations = []) {
  return declarations.map((declaration) => {
    const match = String(declaration).match(/([A-Za-z_][A-Za-z0-9_]*)$/);
    return match?.[1] ?? '';
  }).filter(Boolean);
}

function buildCAbiOutputTransportGuards(cAbi) {
  const carriers = [...cAbi.explicitOutParams, cAbi.returns]
    .filter((carrier) => carrier && carrier.abiKind !== 'void');
  const guards = [];
  const seen = new Set();
  for (const carrier of carriers) {
    const declarations = carrier.cDecls ?? [];
    const names = declarationNames(declarations);
    const nameSet = new Set(names);
    for (let index = 0; index < declarations.length; index += 1) {
      const declaration = String(declarations[index]);
      const name = names[index];
      if (!name || !declaration.includes('*')) continue;
      const capacityName = name.endsWith('_buf') ? `${name.slice(0, -4)}_cap` : null;
      const guard = capacityName && nameSet.has(capacityName)
        ? `  if (${name} == nullptr && ${capacityName} != 0) return OFSN_ERR_NULL_PTR;`
        : `  if (${name} == nullptr) return OFSN_ERR_NULL_PTR;`;
      if (!seen.has(guard)) {
        seen.add(guard);
        guards.push(guard);
      }
    }
  }
  return guards.join('\n');
}

export function buildCAbiInputLowering(cAbi) {
  const bufferParams = cAbi.params.filter((item) => item.marshalKind === 'string' || item.marshalKind === 'buffer');
  const jsonParams = cAbi.params.filter((item) => item.abiKind === 'utf8_json');
  const stringParams = cAbi.params.filter((item) => item.marshalKind === 'string');
  const resourceGuards = cAbi.params
    .filter((item) => item.abiKind === 'resource')
    .map((param) => `  if (${param.cName} == nullptr) return OFSN_ERR_NOT_INITIALIZED;`);
  const bufferGuards = (params) => params.map((param) => `  if (${param.cName} == nullptr && ${param.cName}_len != 0) return OFSN_ERR_NULL_PTR;
  if (${param.cName}_len > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) return OFSN_ERR_RESOURCE_EXHAUSTED;`).join('\n');
  const inputTransportParams = [...new Map([...bufferParams, ...jsonParams]
    .map((param) => [param.cName, param])).values()];
  const inputTransportGuards = [...resourceGuards, bufferGuards(inputTransportParams)]
    .filter(Boolean)
    .join('\n');
  const stringGuards = stringParams.map((param) => `  if (!ofsl::runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(${param.cName}), ${param.cName}_len)) return OFSN_ERR_INVALID_ARG;`).join('\n');
  const enumInputChecks = cAbi.params.filter((param) => param.enumModel)
    .map((param) => `  if (!(${param.enumModel.cValues.map((value) => `${param.cName} == ${value.cName}`).join(' || ')})) return OFSN_ERR_INVALID_ARG;`).join('\n');
  const floatInputChecks = cAbi.params.filter((param) => param.scalarDescriptor?.float)
    .map((param) => `  if (!std::isfinite(${param.cName})) return OFSN_ERR_INVALID_ARG;`).join('\n');
  return { inputTransportGuards, stringGuards, enumInputChecks, floatInputChecks };
}
