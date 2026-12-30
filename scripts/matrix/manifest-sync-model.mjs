// registry 字段由唯一 SSOT 覆盖，模块局部执行声明保持原样，避免同步时破坏消费者配置。
export function buildSyncedManifest(moduleName, profile, existing, matrixOverride = null) {
  const matrix = matrixOverride ?? profile.matrix;
  if (matrix?.vectorAdapterDeadlinesMs !== undefined && moduleName !== 'config') {
    throw new Error('vectorAdapterDeadlinesMs 目前仅允许 Config 矩阵');
  }
  const synced = {
    ...existing,
    module: moduleName,
    idl: profile.idl,
    tier1: matrix?.tier1 ?? [],
    tier2: matrix?.tier2 ?? [],
    suites: matrix?.suites ?? [],
    vectorCoverage: matrix?.vectorCoverage,
    build: profile.build ?? {},
  };
  if (matrixOverride === null) {
    synced.sdkSurface = profile.sdkSurface;
  } else {
    delete synced.sdkSurface;
  }
  if (synced.vectorCoverage === undefined) {
    delete synced.vectorCoverage;
  }
  if (matrix?.inputMaterializer === undefined) {
    delete synced.inputMaterializer;
  } else {
    synced.inputMaterializer = matrix.inputMaterializer;
  }
  if (matrix?.vectorAdapterDeadlinesMs === undefined) {
    delete synced.vectorAdapterDeadlinesMs;
  } else {
    synced.vectorAdapterDeadlinesMs = matrix.vectorAdapterDeadlinesMs;
  }
  // 旧 adapters 字段曾承载已退役 SDK，registry 同步时必须清除，防止 stale adapter 复活。
  delete synced.adapters;
  return synced;
}

export function pickComparableFields(manifest) {
  return {
    module: manifest.module,
    idl: manifest.idl,
    ...(Object.hasOwn(manifest, 'sdkSurface') ? { sdkSurface: manifest.sdkSurface } : {}),
    tier1: manifest.tier1 ?? [],
    tier2: manifest.tier2 ?? [],
    suites: manifest.suites ?? [],
    ...(Object.hasOwn(manifest, 'vectorCoverage') ? { vectorCoverage: manifest.vectorCoverage } : {}),
    ...(Object.hasOwn(manifest, 'inputMaterializer') ? { inputMaterializer: manifest.inputMaterializer } : {}),
    ...(Object.hasOwn(manifest, 'vectorAdapterDeadlinesMs') ? { vectorAdapterDeadlinesMs: manifest.vectorAdapterDeadlinesMs } : {}),
    build: manifest.build ?? {},
  };
}
