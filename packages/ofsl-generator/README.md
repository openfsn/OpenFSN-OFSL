# @openfsn/ofsl-generator

OFSL 代码生成器核心契约与元数据模型包（`1.0.0`，`Apache-2.0`，Layer B）。

## 核心能力

- `expandTemplatesForModule` / `resolveOutputPath`：按 `sdk-targets.json` 与 `idlc-schema-map.json` 展开模块输出模板清单。
- `validateTemplateContracts`：验证模板路径、输出映射与 `templateGroups` 闭合性。
- `resolveTsSdkDisposeKind`：依据 RFC-0042 / RFC-0046 O2 决策分派 `'async' | 'sync' | null`。
- `readV2TsSdkRuntimeArtifactPlan` / `validateV2TsSdkRuntimeArtifacts`：校验 `owner-parts` 布局在平铺或三槽下的派生产物完整性。
