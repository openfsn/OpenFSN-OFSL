# platform P001/P002/P025 source-free C++ 消费者

本示例只包含安装后物化的 `@openfsn/ofsl-platform` C++ SDK 公开入口，调用
`System.info`、`Runtime.info` 与 `Capability.list`（原 P005 `CPU.list` 与 P006 `RAM.info` 已迁入 `@openfsn/ofsl-hardware`）。
缺少相应 `platform.*.read` 权限时，调用必须优先返回 `-9`。

示例不生成、打包或物化 SDK，也不读取仓库源码作为 fallback；构建时必须通过
`PLATFORM_SDK_ROOT` 指向同一版本的物化 SDK 根目录。
