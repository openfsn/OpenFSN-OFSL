# Network HTTP package-first 示例

本示例从正式 `@openfsn/ofsl-network-http` 和 exact `@openfsn/ofsl-network` 包导入 HTTP
façade，在 loopback fixture 上验证 bounded 与 streaming 两条路径。

C++ 仅通过 `OpenFSNOFSLNetwork` CMake package 链接 `ofsl_network_http_static`；缺少任何
正式 tgz、WASM、公开 target 或 fixture 时统一 runner 返回 `3`。
