# Network Server package-first 示例

本示例从正式 `@openfsn/ofsl-network-server` 与 exact 核心 Network 包导入 Server façade，
在 loopback 临时端口创建 TCP listener，检查 listener info 后显式 dispose。

C++ 只 include `Server.hpp` 并链接 `ofsl_network_server_static`；缺少包、WASM、CMake target
或 Gateway/local provider 时统一 runner 返回 `3`，不伪造 Gateway 或 TLS 凭据。
