// OFSL 本仓 10 个 TypeScript 生态包的唯一无环 DAG 拓扑与分层真源（RFC-0042 / Plan0051）。
// 供 scripts/tooling/build-packages.mjs 与 scripts/quality/check-package-ts-standard.mjs 共同消费；
// 保持零外部依赖与零子进程，满足生态包自举构建约束。

/** 10 个本仓包的唯一清单及 Layer 分层定义（Layer 0=A, 1=B, 2=C）。 */
export const PACKAGE_DAG_LAYERS = Object.freeze([
  // Layer A：零内部互赖基础层，不允许依赖任何本仓 @openfsn/* 包
  Object.freeze({ id: 'package-config', dir: 'packages/package-config', name: '@openfsn/package-config', layer: 0, layerName: 'Layer A' }),
  Object.freeze({ id: 'ofsl-runtime', dir: 'packages/ofsl-runtime', name: '@openfsn/ofsl-runtime', layer: 0, layerName: 'Layer A' }),
  Object.freeze({ id: 'codegen-kit', dir: 'packages/codegen-kit', name: '@openfsn/codegen-kit', layer: 0, layerName: 'Layer A' }),
  Object.freeze({ id: 'ofsl-log-kit', dir: 'packages/ofsl-log-kit', name: '@openfsn/ofsl-log-kit', layer: 0, layerName: 'Layer A' }),
  // Layer B：核心层，仅允许依赖 Layer A
  Object.freeze({ id: 'ofsl-dsl-compiler', dir: 'packages/ofsl-dsl-compiler', name: '@openfsn/ofsl-dsl-compiler', layer: 1, layerName: 'Layer B' }),
  Object.freeze({ id: 'ofsl-generator', dir: 'packages/ofsl-generator', name: '@openfsn/ofsl-generator', layer: 1, layerName: 'Layer B' }),
  // Layer C：交付与基础设施层，仅允许依赖 Layer A / Layer B
  Object.freeze({ id: 'ofsl-consumer-kit', dir: 'packages/ofsl-consumer-kit', name: '@openfsn/ofsl-consumer-kit', layer: 2, layerName: 'Layer C' }),
  Object.freeze({ id: 'ofsl-delivery-kit', dir: 'packages/ofsl-delivery-kit', name: '@openfsn/ofsl-delivery-kit', layer: 2, layerName: 'Layer C' }),
  Object.freeze({ id: 'ofsl-matrix-kit', dir: 'packages/ofsl-matrix-kit', name: '@openfsn/ofsl-matrix-kit', layer: 2, layerName: 'Layer C' }),
  Object.freeze({ id: 'ofsl-network-gateway', dir: 'packages/ofsl-network-gateway', name: '@openfsn/ofsl-network-gateway', layer: 2, layerName: 'Layer C' }),
]);

/** 10 包无环 DAG 拓扑构建顺序（由 PACKAGE_DAG_LAYERS 派生，禁止重复维护）。 */
export const PACKAGE_DAG_ORDER = Object.freeze(PACKAGE_DAG_LAYERS.map((entry) => entry.id));
