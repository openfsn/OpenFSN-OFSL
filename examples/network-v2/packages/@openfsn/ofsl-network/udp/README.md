# Network UDP package-first 示例

本示例从正式 `@openfsn/ofsl-network` 包导入 UDP façade，在 loopback 上绑定临时端口，
并通过 package config 的 `ofsl_network_static` target 消费 Native 库。

正式 tgz、WASM、CMake package、公开头或 Native target 缺失时，统一 runner 必须 fail-closed，
返回码为 `3`，不编译 OFSL 源码、不使用第三方 UDP 客户端。
