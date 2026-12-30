# @openfsn/ofsl-dsl-compiler

OFSL 受限 TypeScript `.ofsl.ts` 契约编译器核心 API 包（`1.0.0`，`Apache-2.0`，Layer B）。

## 核心能力

- `getClassDocText` 与 `parseTargetSupportTags`：精准提取默认抽象类紧邻 JSDoc 与 `@ofsl.target_support` 标签。
- `validateTargetSupport` / `validateTargetSupportObject` / `verifyIrDocument`：执行单次 VerifyIRPass 验证（含 `VIR-024`）。
- `compileDslUnit`：纯 TypeScript Compiler API 驱动的单单元 `.ofsl.ts` → IR → IDL 内存编译封装，不启动外部子进程。
