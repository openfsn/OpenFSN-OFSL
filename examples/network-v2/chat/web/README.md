# Network V2 Web 聊天示例

这是 `network_chat` 的浏览器 TS/WASM client。页面只托管测试资产，聊天协议由外部 Native C++ Server 提供；浏览器不创建 listener，也不提供 `/chat/*` 的文件或接口服务。

## 启动

1. 先按 `examples/network-v2/chat/server/cpp/README.md` 构建 Native Server 和 client EXE。
2. 使用 `scripts/examples/network-v2/start-chat-manual.mjs` 启动持续运行的本机人工会话；它提供受控 asset server 和 `pageUrl`。
3. 打开 receipt 中的 `pageUrl`，页面会预填 `httpEndpoint` 和 `wsEndpoint`，再执行 health、JOIN、MSG、close 操作。
4. 自动化 harness 仍通过 `?autoRun=1` 和注入配置运行向量；向量来源必须是 `tests/modules/network/vectors/network-v2-vectors.json`。

浏览器端只加载正式 `@openfsn/ofsl-runtime`、`@openfsn/ofsl-network`、`@openfsn/ofsl-network-http` 和 `@openfsn/ofsl-network-websocket` 制品及 WASM。页面中的 endpoint 是 runner 从 Native Server `ready-file` 投影得到的运行时值，不应写入源码或 descriptor。

## 边界

- `index.html`、`main.ts` 和生成/打包后的 WASM/JavaScript 是唯一资产服务内容。
- `/chat/health`、`/chat/message`、`/chat/ws` 必须连接 Native Server；asset server 不得处理这些路由。
- Web client 使用 Standard Web Provider；`Server.listen`、`placement=local`、Native C++ API 和本地 WebSocket listener 均不属于浏览器路径。
- 跨源 HTTP 请求由 Native Server 对受控 loopback asset origin 提供最小 CORS 响应；不启用通配来源或凭据共享。
- WebSocket 只发送 `ofsl-chat@1` 文本投影，业务状态机仍由 Native Server 维护。
- 人工入口的 asset server 是本机测试资源服务，不是静态站点发布服务；它不会处理 `/chat/*`，也不会成为浏览器 local server。

## 交付与测试

本示例不自带第二份向量清单、不解析或生成 JSON chat frame。运行时证据由 runner 汇总 Native client、Native Server 与浏览器 harness 的实际 transcript，并保留 `vectorId`、`vectorDigest`、provider 和 endpoint receipt。
