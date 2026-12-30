## 变更摘要

请简述本 PR 解决的问题、改动范围及核心思路。

关联 Issue / RFC：#

## 变更类型

- [ ] Bug 修复（`fix`）
- [ ] 新功能 / 契约扩展（`feat`）
- [ ] 重构 / 性能优化（`refactor` / `perf`）
- [ ] 构建 / CI / 工具链（`build` / `ci`）
- [ ] 文档 / 合规（`docs`）

## 架构与合规自检

- [ ] 若改动公开 API：已仅修改 `ofsl/dsl/modules/<m>/<m>.ofsl.ts` 并通过 `emit:compiler` / `emit:generator` 生成 IR/IDL/SDK，未手改生成物
- [ ] 未修改 `third_party/` 下任何上游第三方源码
- [ ] 敏感操作已在 `.ofsl.ts` 声明 `attributes.requires`（如适用）
- [ ] 变更不包含真实密钥、令牌、口令、私服地址或本机私有路径
- [ ] 改动涉及跨轨道行为时已补充/核对 Native 与 WASM 一致性向量（如适用）

## 验证记录

请列出实际运行的验证命令及结果摘要（例如 `npm run validate:schema`、`npm run check:compiler`、`npm run check:generator`、`npm run test`、`npm run ci:tooling`）：

```text
# 在此填写验证命令与摘要
```
