export function buildFreshOfflineConsumerPlan({
  configuration,
  idls,
  errorRegistry = null,
  surfaces = [],
  vectors = {},
  targetThreadSupport = {},
  packageSpecs = [],
} = {}) {
  const units = [...(configuration?.contractUnits ?? [])];
  const failures = [];
  if (configuration?.module !== 'ofstd') failures.push('fresh/offline consumer 只接受 module=ofstd');
  if (units.length === 0 || new Set(units).size !== units.length) failures.push('OFSTD contractUnits 缺失或重复');
  if (!Array.isArray(configuration?.activeTargets) || configuration.activeTargets.length === 0) {
    failures.push('active target registry 缺失');
  }
  for (const unit of units) if (!idls?.[unit]) failures.push(`IDL 缺失：${unit}`);
  if (failures.length > 0) throw new Error(failures.join('; '));
  if (!Array.isArray(surfaces) || surfaces.length === 0) throw new Error('fresh/offline surface 必须由 materialize owner 显式提供');

  const functions = units.flatMap((unit) => Object.values(idls[unit].services ?? {})
    .flatMap((service) => Object.entries(service.functions ?? {})
      .map(([name, contract]) => ({ unit, name, contract }))));
  const resourceTypes = units.flatMap((unit) => Object.entries(idls[unit].types ?? {})
    .filter(([, definition]) => definition?.kind === 'resource')
    .map(([name]) => ({ unit, name })));
  const globalErrors = errorRegistry?.global ?? [];
  const moduleErrors = units.flatMap((unit) => idls[unit].errors?.values ?? [])
    .map((error) => ({ ...error }));
  const threadFunctions = functions.filter(({ name, contract }) => /thread/i.test(name)
    || JSON.stringify(contract).includes('"Thread"'));
  const foundationCapabilities = idls.foundation?.contract?.capabilities ?? [];
  const foundationVector = Array.isArray(vectors.foundation) ? vectors.foundation : [];
  const knownCapabilityVector = foundationVector.find((item) => item.id === 'capability-known');
  const unknownCapabilityVector = foundationVector.find((item) => item.id === 'capability-unknown');
  const knownErrorVector = foundationVector.find((item) => item.id === 'status-known');
  const unknownErrorVector = foundationVector.find((item) => item.id === 'status-unknown');
  const knownCapability = knownCapabilityVector?.capability ?? foundationCapabilities.find((item) => item.available)?.id;
  const unknownCapability = unknownCapabilityVector?.capability;
  const knownErrorCode = knownErrorVector?.status ?? globalErrors.find((error) => error.name === 'OFSN_ERR_INVALID_ARG')?.code;
  const unknownErrorCode = unknownErrorVector?.status;
  if (!Number.isInteger(knownCapability) || !Number.isInteger(unknownCapability)) throw new Error('fresh/offline capability vectors 缺少 known/unknown capability id');
  if (!Number.isInteger(knownErrorCode) || !Number.isInteger(unknownErrorCode)) throw new Error('fresh/offline executable vectors 缺少 known/unknown error code');
  const unsupportedError = globalErrors.find((error) => error.name === 'OFSN_ERR_NOT_SUPPORTED');
  if (!unsupportedError) throw new Error('registry 缺少 OFSN_ERR_NOT_SUPPORTED');
  const wasmUnsupportedUnits = new Set(Object.entries(vectors)
    .filter(([, items]) => Array.isArray(items) && items.some((item) => item?.expect?.error?.code === unsupportedError.code
      && !(item.skipAdapters ?? []).includes('wasm')))
    .map(([unit]) => unit));
  const threadType = resourceTypes.find(({ name }) => /thread/i.test(name));
  const threadCreate = threadType?.name && idls[threadType.unit].types?.[threadType.name]?.lifecycle?.create;
  const threadDestroy = threadType?.name && idls[threadType.unit].types?.[threadType.name]?.lifecycle?.destroy;
  const threadJoin = functions.find(({ name }) => /threadjoin/i.test(name))?.name ?? null;
  if (threadFunctions.length > 0 && (!threadType || !threadCreate || !threadDestroy || !unsupportedError)) {
    throw new Error('thread 契约缺少 IDL lifecycle 或 registry unsupported error');
  }
  const resourceChecks = resourceTypes.map(({ unit, name }) => {
    const lifecycle = idls[unit].types[name]?.lifecycle ?? {};
    const targetUnsupported = wasmUnsupportedUnits.has(unit)
      || (/thread/i.test(name) && targetThreadSupport.ts === 'unsupported');
    return {
      unit,
      type: name,
      create: lifecycle.create ?? null,
      destroy: lifecycle.destroy ?? null,
      tsStatus: targetUnsupported ? 'unsupported' : 'supported',
      unsupportedCode: targetUnsupported ? unsupportedError.code : null,
    };
  });
  const threadChecks = threadFunctions.length === 0 ? [] : (configuration.activeTargets ?? []).map((target) => ({
    target,
    method: threadCreate,
    destroy: threadDestroy,
    join: threadJoin,
    capability: foundationCapabilities.find((item) => item.name === 'PARALLEL_THREADS')?.id ?? null,
    unsupportedCode: unsupportedError.code,
    status: targetThreadSupport[target] ?? null,
  }));
  if (threadChecks.some((item) => !item.status || !Number.isInteger(item.capability))) {
    throw new Error('thread target support 必须由 registry/IDL/executable evidence 明示');
  }
  const capabilityFunctions = functions.filter(({ name }) => /capabil/i.test(name));
  const capabilityChecks = capabilityFunctions.map(({ unit, name }) => {
    const capability = foundationCapabilities.find((item) => item.available === true && item.name === unit.toUpperCase());
    if (!Number.isInteger(capability?.id)) throw new Error(`capability method 缺少 unit capability：${unit}/${name}`);
    return { unit, method: name, known: capability.id, unknown: unknownCapability, unknownErrorCode: knownErrorCode };
  });

  return {
    module: configuration.module,
    packageSpecs: structuredClone(packageSpecs),
    units,
    activeTargets: [...configuration.activeTargets],
    frozenTargets: [...(configuration.frozenTargets ?? [])],
    targetChecks: [...configuration.activeTargets],
    surfaces: [...new Set(surfaces)],
    requirements: {
      capability: {
        required: capabilityFunctions.length > 0 || foundationCapabilities.length > 0,
        units: unique(capabilityFunctions.map(({ unit }) => unit)),
        checks: [
          { unit: 'foundation', method: 'capabilityVersion', known: knownCapability, unknown: unknownCapability, unknownErrorCode: knownErrorCode },
          ...capabilityChecks,
        ],
      },
      error: {
        required: globalErrors.length > 0 || moduleErrors.length > 0,
        units: unique(moduleErrors.map((error) => error.module).filter(Boolean).concat(units.filter((unit) => (idls[unit].errors?.values ?? []).length > 0))),
        checks: [
          { method: 'statusName', known: knownErrorCode, unknown: unknownErrorCode, knownExpected: knownErrorVector?.expect?.name, unknownExpected: unknownErrorVector?.expect?.name, knownName: knownErrorVector?.expect?.name, unknownName: unknownErrorVector?.expect?.name, knownMessage: knownErrorVector?.expect?.message, unknownMessage: unknownErrorVector?.expect?.message },
          { method: 'statusMessage', known: knownErrorCode, unknown: unknownErrorCode, knownExpected: knownErrorVector?.expect?.message, unknownExpected: unknownErrorVector?.expect?.message, knownName: knownErrorVector?.expect?.name, unknownName: unknownErrorVector?.expect?.name, knownMessage: knownErrorVector?.expect?.message, unknownMessage: unknownErrorVector?.expect?.message },
        ],
      },
      resource: { required: resourceTypes.length > 0 || functions.some(({ contract }) => contract?.resource_result), types: resourceTypes, checks: resourceChecks },
      thread: {
        required: threadFunctions.length > 0 || resourceTypes.some(({ name }) => /thread/i.test(name)),
        functions: threadFunctions.map(({ unit, name }) => ({ unit, name })),
        checks: threadChecks,
      },
    },
  };
}

export function validateFreshOfflineObservation(observation, plan) {
  const failures = [];
  assertExactArray(observation?.activeTargets, plan?.activeTargets ?? [], failures, 'active target');
  assertExactSet(Object.keys(observation?.targets ?? {}), plan?.targetChecks ?? [], failures, 'active target evidence');
  for (const target of plan?.targetChecks ?? []) {
    if (observation?.targets?.[target]?.status !== 'passed') failures.push(`active target ${target} 未通过实际 consumer smoke`);
  }
  assertExactSet(Object.keys(observation?.surfaces ?? {}), plan?.surfaces ?? [], failures, 'delivery surface');
  for (const surface of plan?.surfaces ?? []) {
    if (observation?.surfaces?.[surface]?.status !== 'passed') failures.push(`surface ${surface} 未通过实际 consumer smoke`);
  }

  failures.push(...validateFreshOfflinePackageMetadata(observation?.packages, plan?.packageSpecs));
  for (const pkg of observation?.packages ?? []) {
    if (plan?.frozenTargets?.includes(pkg?.target)) failures.push(`package metadata 启动 frozen target：${pkg.target}`);
    if (!pkg?.entry) failures.push(`package metadata 缺少 entry：${pkg?.name ?? 'unknown'}`);
    if (pkg?.typesRequired === true && !pkg?.types) failures.push(`package metadata 缺少 types：${pkg?.name ?? 'unknown'}`);
    if (pkg?.runtimeDependency !== null && pkg?.runtimeDependency !== undefined && !pkg.runtimeDependency) {
      failures.push(`package runtime dependency 不可为空：${pkg?.name ?? 'unknown'}`);
    }
  }

  for (const path of observation?.paths ?? []) {
    if (isAbsolutePath(path) || String(path).split(/[\\/]/).includes('..') || /(?:workspace|openfsn-ofsl|node_modules[\\/]\.\.[\\/])/i.test(String(path))) {
      failures.push(`consumer path 泄漏 workspace/绝对路径：${path}`);
    }
  }
  validateSmoke(observation?.smoke, plan?.requirements ?? {}, failures);
  return [...new Set(failures)];
}

export function validateFreshOfflinePackageMetadata(packages, packageSpecs) {
  const failures = [];
  if (!Array.isArray(packages) || packages.length === 0) return ['缺少 package metadata smoke'];
  if (!Array.isArray(packageSpecs) || packageSpecs.length === 0) return ['缺少受信 packageSpecs，无法绑定 package metadata'];
  const specs = new Map(packageSpecs.map((spec) => [spec.name, spec]));
  if (specs.size !== packageSpecs.length) failures.push('受信 packageSpecs name 重复');
  const names = packages.map((pkg) => pkg?.name);
  if (new Set(names).size !== names.length) failures.push('package metadata name 缺失或重复');
  assertExactSet(names, [...specs.keys()], failures, 'package metadata');
  for (const pkg of packages) {
    const spec = specs.get(pkg?.name);
    if (!spec) continue;
    if (!spec.version || pkg.version !== spec.version) failures.push(`package metadata version 未绑定受信 spec：${pkg.name}`);
    const expected = spec.dependencies ?? {};
    const actual = pkg.dependencies ?? (pkg.runtimeDependency ? { '@openfsn/ofsl-runtime': pkg.runtimeDependency } : {});
    const entries = (value) => Object.entries(value).filter(([name]) => name.startsWith('@openfsn/ofsl-') || name === '@openfsn/ofstd').sort(([left], [right]) => left.localeCompare(right));
    if (JSON.stringify(entries(actual)) !== JSON.stringify(entries(expected))) failures.push(`package metadata dependency 未绑定受信范围：${pkg.name}`);
    if ((pkg.runtimeDependency ?? null) !== (expected['@openfsn/ofsl-runtime'] ?? null)) failures.push(`package runtime dependency 未绑定受信范围：${pkg.name}`);
  }
  return failures;
}

function validateSmoke(smoke, requirements, failures) {
  for (const [kind, requirement] of Object.entries(requirements)) {
    if (!requirement?.required) continue;
    const item = smoke?.[kind];
    if (!item) {
      failures.push(`缺少 ${kind} smoke`);
      continue;
    }
    if (kind === 'thread') {
      if (!['passed', 'fail-closed'].includes(item.status) || !item.reason) failures.push('thread smoke 必须通过或显式 fail-closed');
      for (const check of requirement.checks ?? []) {
        const observation = (item.observations ?? []).find((candidate) => candidate.target === check.target);
        const unsupportedCodeMatches = check.status === 'unsupported'
          ? observation?.unsupportedCode === check.unsupportedCode
          : observation?.unsupportedCode === null;
        if (!observation || observation.method !== check.method || observation.join !== check.join || !unsupportedCodeMatches || observation.status !== check.status) {
          failures.push(`thread smoke 未覆盖 ${check.target}/${check.method} 的具体 target 结果`);
        }
      }
      continue;
    }
    if (item.status !== 'passed') failures.push(`${kind} smoke 未通过`);
    if (kind !== 'resource' && (item.known !== true || item.unknown !== 'fail-closed')) failures.push(`${kind} smoke 必须覆盖 known 与 unknown fail-closed`);
    if (kind === 'capability') {
      for (const check of requirement.checks ?? []) {
        const observations = item.observations ?? [];
        if (!observations.some((observation) => observation.unit === check.unit && observation.method === check.method && observation.value === check.known)) {
          failures.push(`capability smoke 缺少 ${check.unit}/${check.method} known=${check.known}`);
        }
        if (!observations.some((observation) => observation.unit === check.unit && observation.method === check.method && observation.value === check.unknown && observation.errorCode === check.unknownErrorCode)) {
          failures.push(`capability smoke 缺少 ${check.unit}/${check.method} unknown=${check.unknown} fail-closed`);
        }
      }
    }
    if (kind === 'error') {
      for (const check of requirement.checks ?? []) {
        const observations = item.observations ?? [];
        if (!observations.some((observation) => observation.method === check.method && observation.code === check.known && observation.value === check.knownExpected)) failures.push(`error smoke 缺少 ${check.method} known=${check.known}`);
        if (!observations.some((observation) => observation.method === check.method && observation.code === check.unknown && observation.value === check.unknownExpected && observation.failClosed === true)) failures.push(`error smoke 缺少 ${check.method} unknown=${check.unknown} fail-closed`);
      }
    }
    if (kind === 'resource') {
      const created = new Set(item.created ?? []);
      const destroyed = new Set(item.destroyed ?? []);
      const observations = item.observations ?? [];
      for (const check of requirement.checks ?? []) {
        const identity = `${check.unit}:${check.type}`;
        const observation = observations.find((candidate) => candidate.unit === check.unit && candidate.type === check.type
          && candidate.create === check.create && candidate.destroy === check.destroy);
        if (!check.create || !check.destroy) {
          failures.push(`resource ${check.type} 缺少 IDL lifecycle`);
        } else if (check.tsStatus === 'unsupported') {
          if (created.has(identity) || destroyed.has(identity) || observation?.createResult !== 'unsupported'
            || observation?.destroyResult !== 'not-applicable' || observation?.unsupportedCode !== check.unsupportedCode) {
            failures.push(`resource smoke 缺少 ${check.type} 的 target-specific unsupported 证据`);
          }
        } else if (!created.has(identity) || !destroyed.has(identity)) {
          failures.push(`resource smoke 缺少实际 ${check.type} create/destroy 结果`);
        } else if (observation?.createResult !== 'passed' || observation?.destroyResult !== 'passed') {
          failures.push(`resource smoke 缺少 ${check.type}/${check.create}/${check.destroy}`);
        }
      }
    }
  }
}

function assertExactArray(actual, expected, failures, label) {
  if (JSON.stringify(actual ?? []) !== JSON.stringify(expected ?? [])) failures.push(`${label} 未精确覆盖 registry`);
}

function assertExactSet(actual, expected, failures, label) {
  assertExactArray([...(actual ?? [])].sort(), [...(expected ?? [])].sort(), failures, label);
}

function isAbsolutePath(value) {
  return /^[A-Za-z]:[\\/]/.test(String(value)) || /^[/\\]/.test(String(value));
}

function unique(values) {
  return [...new Set(values)];
}
