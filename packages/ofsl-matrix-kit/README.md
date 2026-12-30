# @openfsn/ofsl-matrix-kit

OFSL 跨语言矩阵测试契约模型、确定性向量解码断言与 `ofsl-log-kit` 摘要适配器（`1.0.0`，`Apache-2.0`，Layer C）。

## 核心能力

- `normalizeExecutionTarget` / `vectorMatchesExecutionTarget` / `assertRequiredEvidenceRows`：目标矩阵过滤与证据行闭环检查。
- `decodeInput` / `decodeTypedValue` / `encodeTypedValue`：确定性向量输入编解码，支持 `$ofslU64`/`$ofslI64`/`$ofslBytesHex`。
- `assertExpect`：比对 `error`、`bytes`、`json`、`value` 与 `null` 五类断言。
- `formatMatrixSummaryForLogKit`：生成严格满足 `<= 8 KB` 预算的 `ofsl-diagnostic-summary@1` 摘要。
