# Network V2 Web/Native 聊天示例

本目录是 Network V2 的消费者集成示例。Native Server EXE 在同一进程拥有两个动态 loopback listener：HTTP listener 提供 `/chat/health`、`/chat/message`，WebSocket listener 提供 `/chat/ws`；Native client 和 Web client 都只连接这两个 listener。

协议 wire 固定为 `ofsl-chat@1` 的 UTF-8 文本：`JOIN <clientId>`、`MSG <messageId> <text>`、`ACK <messageId>`、`CHAT <clientId> <messageId> <text>`、`ERROR <code>`。协议向量唯一来源是 `tests/modules/network/vectors/network-v2-vectors.json`，Native 示例不会读取或解析 JSON manifest。

## Native Server

`server/cpp` 使用正式 `OpenFSNOFSLNetwork` CMake package 和 `ofsl_network_server_static`，不编译 OFSL 源码。启动参数为：

```text
ofsl_network_chat_server --ci-json --vector-id <id> --vector-digest <digest> --ready-file <temp/chat-ready.json> \
  --chat-max-message-bytes <bytes>
```

Server 创建好两个 listener 后，通过同目录临时文件加 `rename` 原子写入 ready receipt。ready 文件不写 stdout；stdin 收到 `LIMIT <bytes>` 可设置当前应用消息上限，收到 `STOP`、`DONE` 或 `QUIT` 后有界停止，并在 `--ci-json` 下只输出最终一个 JSON。

## Native client

`client/cpp` 使用正式 HTTP 与 WebSocket CMake package。runner 通过 argv 提供 `vectorId`、`vectorDigest`、动态 endpoint 和 case；通过 stdin 投影当前 case 的 `TRANSPORT`、`ROUTE`、`HEADER`、`WIRE`/`FRAME`、`HEX_FRAME`、`RAW`、`PERMISSIONS`、`DELAY_MS`、`HOLD_MS` 和 `END`。client 真实调用公开 `HTTP::execute` 或 `WebSocket::connect`，输出实际请求/响应 transcript。

Native client/server 的权限来自 descriptor 中的 Network 权限声明。示例不读取真实凭据、不托管静态文件，也不承担浏览器本地监听。

## 人工持续运行入口

若已经有 package-first 构建得到的两个 EXE，可启动一个持续运行的本机人工测试会话。`--build-root` 必须是同时包含固定名称 EXE 的绝对目录；启动器只绑定 `127.0.0.1`，不会构建或加载源码：

```powershell
node scripts/examples/network-v2/start-chat-manual.mjs `
  --release-version 2.8.0 `
  --server-exe D:\absolute\build\ofsl_network_chat_server.exe `
  --client-exe D:\absolute\build\ofsl_network_chat_client.exe `
  --build-root D:\absolute\build `
  --case-id NET-CHAT-WS-MSG-ACK-CHAT-001 `
  --ready-output temp/network-v2/chat-manual-ready.json
```

启动器 stdout 会输出一条 `ofsl-network-chat-manual-ready@1` JSON，包含 `pageUrl`、Native HTTP/WS endpoints、两个 EXE 绝对路径、Server PID、`runRoot` 和停止指令。打开 `pageUrl` 后可手工执行 health、JOIN、MSG 和 close；页面 URL 会预填本次动态 endpoints，但不自动运行向量。Native client 的独立 stdin 投影见 `client/cpp/README.md`。

在启动器终端输入 `STOP` 或按 `Ctrl+C` 才会停止本次会话。启动器只停止自己创建的 Native Server 子进程；页面资源服务只托管测试资产，`/chat/*` 始终由 Native Server 处理。

## package-first 构建

从已安装的 package 前缀配置 CMake；HTTP/WS client 需要分别提供两个公开 package 前缀：

```text
cmake -S client/cpp -B <build> -G Ninja -DCMAKE_BUILD_TYPE=Release \
  -DOFSL_NETWORK_HTTP_PREFIX=<network_http_cpp> \
  -DOFSL_NETWORK_WEBSOCKET_PREFIX=<network_websocket_cpp>
cmake --build <build> --config Release
```

Server 对应设置 `OFSL_NETWORK_SERVER_PREFIX`。构建产物名分别为 `ofsl_network_chat_client` 和 `ofsl_network_chat_server`（Windows 下带 `.exe`）。

2.8.0 消费者必须使用同版本四包和 runtime。family/chat/manual/browser runner 均要求显式 `--release-version`；脚本会校验包版本及物化摘要，缺新包不能退回 2.7.0。该版本仍在实施验收，以上入口不代表候选已通过。

Windows 消费项目在 `add_executable` 后调用公开 `ofsl_network_copy_runtime_dll(<target>)`，将包内共享 Network runtime 放到 EXE 旁；本目录 CMake 已接入该 helper。四包共用相同的 runtime，消费者无需自行链接 libuv、libcurl 或 CivetWeb。
