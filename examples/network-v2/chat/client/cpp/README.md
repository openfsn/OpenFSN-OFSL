# Native C++ Chat Client

这是一个 package-first/source-free Native C++ consumer。CMake 只通过 `find_package(OpenFSNOFSLNetwork CONFIG REQUIRED)` 找到公开 package，并链接 `ofsl_network_http_static` 与 `ofsl_network_websocket_static`；源文件只包含 `OpenFSN/OFSL/HTTP.hpp`、`OpenFSN/OFSL/WebSocket.hpp`。

## 运行

```text
ofsl_network_chat_client --ci-json --vector-id <id> --vector-digest <digest> \
  --transport websocket --ws-endpoint ws://127.0.0.1:<port>
```

stdin 使用稳定文本投影，不是 JSON：

```text
CASE NET-CHAT-WS-MSG-ACK-CHAT-001
TRANSPORT websocket
ROUTE /chat/ws
FRAME JOIN alice
FRAME MSG m-002 hello
END
```

HTTP case 使用 `METHOD`、`ROUTE`、`HEADER` 和 `WIRE`；`HEX_FRAME <hex>` 将 stdin 字节真实解码为 WebSocket text frame，`RAW <hex>` 用于 Native/public-client UTF-8 preflight，`PERMISSIONS []` 用于验证公开 API 的权限拒绝。`DELAY_MS` 延迟每个 frame，`HOLD_MS` 在 JOIN 后保持并接收其他 session 的广播。`--ci-json` stdout 只有最终 JSON，诊断文案写 stderr。
