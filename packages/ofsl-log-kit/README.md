# @openfsn/ofsl-log-kit

OpenFSN 零运行时依赖（`dependencies: {}`）的结构化诊断日志与 `DiagnosticBundle` 分析工具包。

## 核心能力

- **DiagnosticBundle v1 校验与构建**：强制敏感键脱敏（`token`、`password`、`secret`、`authorization`、`apiKey` → `[REDACTED]`），并在超限时自动保留关键故障与错误事件裁剪至 `<= 10 KB`（`10240` 字节）。
- **CI 失败摘要 (`summary`)**：聚合多实例诊断包生成严格 `<= 8 KB`（`8192` 字节）的 `diagnostic-summary.json`。
- **事件过滤 (`query`) 与调用链追踪 (`trace`)**：按日志级别、模块、错误码、关键字、时间窗过滤，并重建 `traceId` 关联的时间线与 Span 耗时视图。
- **基线比对 (`diff`)**：识别新增错误码、新增故障模块、失败 Span 回归与错误级别增量。

## 命令行 (`ofsl-log`)

```bash
ofsl-log summary --input bundle.json --out diagnostic-summary.json
ofsl-log trace   --input bundle.json --trace-id trace-001
ofsl-log query   --input bundle.json --level error --module logger
ofsl-log diff    --base base-bundle.json --target cand-bundle.json
ofsl-log bundle  --input events.ndjson --validate --out bundle.json
```

## 导出入口

- `@openfsn/ofsl-log-kit` → `./dist/index.js`（类型 `./dist/index.d.ts`）
- `@openfsn/ofsl-log-kit/cli` → `./dist/cli.js`（类型 `./dist/cli.d.ts`）
- `@openfsn/ofsl-log-kit/schema` → `./schema/diagnostic-bundle.v1.schema.json`
