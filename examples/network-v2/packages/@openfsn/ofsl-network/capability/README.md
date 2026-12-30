# Network Capability package-first 示例

本示例只消费 `@openfsn/ofsl-network` 的正式 tgz 与其 manifest WASM，并验证
`network_capability` 的能力快照、Provider identity、授权拒绝和 Context dispose。

## 运行边界

- TypeScript 入口只从 package root 导入 `Network`，运行时加载安装包内的真实 `network_capability.wasm`。
- C++ 入口只 include `OpenFSN/OFSL/Network.hpp`，通过 `OpenFSNOFSLNetwork` CMake package 链接 aggregate target `ofsl_network_static`。
- 缺少 tgz、WASM、public header、CMake package 或可用 C++ 工具链时，runner 返回 `3`（blocked）。
- 示例不打包、不物化、不编译 OFSL 源码，也不读取凭据、系统代理或 workspace/Junction。
