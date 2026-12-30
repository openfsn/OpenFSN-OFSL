# @openfsn/ofsl-delivery-kit

OFSL 纯净三槽交付、四条件 `exports` 构造、Web 声明投影（`OfslWebUnsupported<Msg>`）与三槽纯净度校验包（`1.0.0`，`Apache-2.0`，Layer C）。

## 核心能力

- `buildFourConditionExport` / `projectPackageExportsForThreeSlot`：生成标准 `{ "ofsl-web", "browser", "openfsn-src", "default" }` 四条件导出映射。
- `relocateWasmUrls`：安全重定位 `new URL('.../*.wasm.js', import.meta.url)` 资产定位符。
- `buildUnsupportedMethodMap` / `transformDeclarationForWeb` / `projectWebDeclarationTree`：从 `types/default/` 确定性派生 `types/web/`，注入 `this: OfslWebUnsupported<Msg>` 编译期约束。
- `validateSdkPackagePurity`：校验 `ts/`、`js/`、`types/{default,web}/` 纯净度与四条件 `exports` 完整性。
