# OFSL 包与库最小使用示例

本目录供使用者直接复制文件。完整说明见 [v3.0.0 C ABI 与零异常 C++ SDK 消费说明](../../docs/_tooling/universal/0002-ofsc-v3-c-abi-consumer-guide.md) 与[项目说明](../../README.zh-CN.md)，无需阅读 Compiler、Generator 或 Core 实现。

## Node ESM / WASM

先将实际收到的 `openfsn-ofstd-2.0.0.tgz`、`openfsn-ofsl-runtime-2.0.0.tgz` 放入消费者项目 `vendor`，在该项目执行：

```powershell
npm init -y
npm install --offline --ignore-scripts --save-exact ./vendor/openfsn-ofstd-2.0.0.tgz ./vendor/openfsn-ofsl-runtime-2.0.0.tgz
node version.mjs
```

执行前把本目录的 `version.mjs` 复制到消费者项目根；不能从仓库路径运行该文件并假设它会使用其他目录的 node_modules。需要支持 ESM、`import.meta.resolve`、bigint 和 WebAssembly 的 Node 环境。其他项目依赖也须有离线来源；registry 安装以维护者已发布对应精确版本为前提。

本轮从 S48 A 原始两份 tarball 解包建立隔离查验副本，实际运行了与 `version.mjs` 相同的代码，退出 0，输出 `281474976710656`。这是该候选公开 `Version.get()` 返回值的十进制字符串，不能把它按 npm 产品版本 `2.0.0` 解码或当作所有版本的固定结果。包缺失、WASM 加载失败或 SDK 报错会非零退出，不吞掉错误。

## C++ / Native

`native/main.cpp`、`native/CMakeLists.txt` 是手册相同代码的可复制文件。把它们放入消费者项目，设置 `OFSL_OFSTD_PREFIX=<OFSTD SDK>/compositions/ofstd/cpp`、`OFSL_CRYPTO_PREFIX=<crypto SDK>/modules/crypto/cpp`；用正式包生成的 `find_package(OFSL 2.0.0 EXACT CONFIG REQUIRED COMPONENTS ...)`、`OFSL::ofstd`、`OFSL::crypto` 和 `ofsl_copy_runtime_dependencies`，不编译 OFSL 源或手拼库/DLL。

示例只调用无需授权的 Version 和分块 SHA256，摘要须符合 `abc` 已知向量，错误非零退出。本轮从新建 crypto/OFSTD 正式 profile 复制这两个源码文件，在独立消费者中构建运行通过，输出 `281474976710656` 与 `ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad`，12 个运行 DLL 自动复制。两包均为本次固定兼容组合 `2.0.0`，C ABI `1.0.0` 单独核对；不要求以后各包版本同步。现有配置只提供 shared Core，wrapper archive 不等于 static Core；CRT 与编译器按收到的交付事实匹配。

旧 S48 制品不会被回写；如果所收 SDK 没有 `OFSLConfig.cmake`，应要求提供相容的新包。受保护 filesystem 的 context/URI 借用示例保留在手册中，本轮不把未执行的文件授权操作算作通过。

## 维护与发布

- 文档代码块与本目录文件须同步核对；主张来自同版包的 exports、声明、头文件和 manifest。
- 本轮源码分发新增手册与示例，不回写冻结 `.tgz`。正式发布前，包 owner 还须把所需消费者文档、示例、LICENSE 和适用 notices 纳入自己的既有打包链并验证包内链接闭包。
- 可复用结构见[消费者文档模板](../../docs/_tooling/universal/0001-package-consumer-documentation-template.md)。
