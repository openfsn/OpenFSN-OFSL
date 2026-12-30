# Network TCP package-first 示例

本示例从正式 `@openfsn/ofsl-network` 包导入 TCP façade，使用 loopback endpoint，
并要求 C++ consumer 通过 `OpenFSNOFSLNetwork` CMake package 链接 `ofsl_network_static`。

端口由 hermetic loopback fixture 提供；正式包、WASM、CMake target 或 fixture 任一缺失时，
统一 runner 返回 `3`，不会回退到仓库源码或手工编译链。
