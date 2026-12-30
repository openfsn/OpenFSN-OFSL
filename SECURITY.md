# 安全政策（Security Policy）

## 支持的版本

| 版本 | 安全更新支持 |
|---|---|
| `2.25.x`（当前最新） | 支持 |
| `< 2.25.0` | 不再维护，请升级至最新 `2.25.x` |

## 漏洞报告方式

**请勿通过公开 GitHub Issue、Pull Request 或公开讨论区披露未修复的安全漏洞。**

请将漏洞详情发送至安全联系邮箱：**`ofsl@openfsn.org`**（邮件标题建议注明 `[SECURITY][OFSL]`），并在报告中尽量包含：

- 受影响的版本号、目标平台（Windows / Linux / Web WASM 等）与模块名称；
- 漏洞类型（如内存安全、沙箱/权限逃逸、加密误用、SSRF/路径穿越、ABI 边界越界等）；
- 最小复现步骤、输入向量或概念验证（PoC）；
- 潜在影响评估及（如有）修复建议。

## 响应时间线

- **确认收到**：我们将在 **3 个工作日** 内确认收到报告；
- **初步评估**：在 **7 个工作日** 内给出复现结果与严重程度评估；
- **修复与披露**：根据严重程度制定修复与发布计划，并在补丁发布后协同公开安全公告。

## 安全架构边界说明

OFSL 遵循零信任最小权限与安全默认原则（详见 `docs/_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md`）：

- 敏感资源访问（文件系统、数据库、网络、硬件/密钥库、进程/IPC 等）必须在 `.ofsl.ts` 契约层声明 `attributes.requires` 权限，并经可信 Runtime 绑定的 `ofsn_context_t` 逐操作校验；
- 不暴露底层第三方库（如 Botan、AWS-LC、libcurl、SQLite、SOCI、libuv 等）的私有句柄、弱算法或危险开关；
- 托管/MiniApp 模式下强制执行 SSRF 防护、路径边界校验、内存/深度上限及跨语言分配器隔离（禁止混用 host/WASM allocator 与 C++ `new/delete`）；
- 本仓库 `third_party/` 下的第三方测试证书与测试向量仅用于上游源码同源性与单元测试，绝不构成生产凭据。
