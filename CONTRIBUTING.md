# 贡献指南（Contributing to OFSL）

感谢你关注并愿意参与 **OpenFSN Standard Library (OFSL)** 的共建！在提交 Issue 或 Pull Request 前，请阅读以下核心工程约定。

## 核心架构红线

1. **契约先行（`.ofsl.ts` 单一书写面）**
   - 所有对外模块接口只在 `ofsl/dsl/modules/<module>/<module>.ofsl.ts` 中定义；
   - **严禁手改**自动生成的 `ofsl/ir/**`、`ofsl/idl/**`、`cpp/c_api/**` 及各 SDK 生成文件；修改契约后请使用 `npm run emit:compiler` 与 `npm run emit:generator` 重新生成并运行校验。
2. **Core 单一语义层 + Native / WASM 双轨一致**
   - 算法与核心行为只在 `cpp/core/`（及受控平台适配层 `cpp/pal/`）实现；TS / C++ SDK 仅做薄封装，不在 SDK 重写核心逻辑；
   - 同一输入向量下，Native C++ Core 与 TypeScript/WASM SDK 的可观察行为必须一致（P5）。
3. **严禁修改 `third_party/` 上游源码**
   - `third_party/` 目录仅保持上游源码只读同源性；任何适配、裁剪与封装必须在自有 `cpp/{core,pal}/` 与 `cmake/` 层完成；
   - 新增或替换第三方依赖必须提前提 RFC 并遵循 Apache-2.0 兼容原则（禁止引入 GPL/AGPL，LGPL 须严格动态隔离）。
4. **敏感权限必须在契约层显式声明**
   - 涉及权限边界的方法必须在 `.ofsl.ts` 中声明 `attributes.requires`，禁止在 Core 或 SDK 事后补丁式绕过或追加。
5. **命名与代码风格**
   - 公开 SDK 类型使用 `PascalCase`（缩写全大写，如 `SHA256`、`AES256GCM`），内部 C ABI 符号使用 `ofsn_` + `snake_case`；
   - 新增模块/单元/包按职责域命名，禁止 `_ext` 后缀及在自有源码文件名/命名空间中夹带产品小版本号；
   - 新文本文件使用 UTF-8（无 BOM）与 LF 换行符；提交中不得包含真实密钥、令牌、口令或本机绝对路径。

## 本地开发与验证流程

### 环境前置

- **Node.js**：`>= 22`（npm `>= 10`）
- **Native 构建（可选）**：CMake `>= 3.24`、Ninja、C++20 编译器（Windows MSVC / Linux GCC 13+ / Clang）
- **WASM 构建（可选）**：Emscripten SDK

### 常用校验命令

```bash
# 1. 安装依赖并构建工作区包
npm install
npm run build:packages

# 2. 校验 Schema、DSL 编译器与 Generator 确定性
npm run validate:schema
npm run check:compiler
npm run check:generator

# 3. 运行核心契约测试与工具链 CI
npm run test
npm run ci:tooling

# 4. 校验包元数据、版本同步与架构矩阵
npm run check:package-metadata
npm run check:sdk-target-registry
npm run check:module-dependency-dag
```

若修改涉及 C++ Core、PAL 或 Native/WASM 构建链，请在提交前同步运行对应模块的 Native/WASM 构建与矩阵测试（如 `npm run build:profiles`、`npm run test:matrix`）。

## 提交与 Pull Request 规范

- 请使用清晰的提交信息（推荐 Conventional Commits，如 `feat(crypto): ...`、`fix(network): ...`、`docs: ...`）；
- 每个 PR 聚焦单一明确的问题或提案，附上真实运行的验证命令及结果摘要；
- 涉及白名单外新模块、模块依赖边变更、ABI 破坏性变更、全局错误码或 Runtime/PAL 公共面变更，请先通过 Issue / RFC 讨论达成共识后再实现。

## 开源许可与贡献条款

本项目采用 **Apache License 2.0**（见 `LICENSE`）。依据 Apache-2.0 第 5 条，你向本仓库有意提交的任何 Contribution 将默认按 Apache-2.0 许可授权（包含第 3 条专利授权及对等终止条款），无需附加额外协议。

如有安全漏洞，请勿提交公开 Issue，详见 [SECURITY.md](SECURITY.md) 并联系 `ofsl@openfsn.org`。
