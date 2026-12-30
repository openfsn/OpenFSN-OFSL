# Network WebSocket package-first 示例

本示例从正式 `@openfsn/ofsl-network-websocket` 与 exact 核心 Network 包导入类型，连接
loopback echo fixture，验证 text message、读回和协议 close 与资源 dispose 的分离。

C++ 只 include `WebSocket.hpp`，通过 `OpenFSNOFSLNetwork` CMake package 链接统一 Native
库；缺少包、WASM、fixture 或公开 target 时统一 runner 返回 `3`。
