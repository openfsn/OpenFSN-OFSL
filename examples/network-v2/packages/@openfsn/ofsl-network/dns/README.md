# Network DNS package-first 示例

本示例只消费正式 `@openfsn/ofsl-network` tgz、其中的 `network_dns.wasm`，以及
安装导出的 `OpenFSNOFSLNetwork` CMake package；不读取 OFSL 源码或 workspace link。

成功路径使用 loopback 名称 `localhost`，失败路径验证权限拒绝。缺少正式 tgz、WASM、
公开 CMake target 或 Native 工具链时，统一 runner 必须返回 `3`，不能用 mock 代替。
