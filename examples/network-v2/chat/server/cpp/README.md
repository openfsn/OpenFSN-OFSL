# Native C++ Chat Server

这是唯一拥有聊天 listener 的 Native C++ Server consumer。它只链接公开 `ofsl_network_server_static`，在同一进程分别创建 `HTTP` 和 `WEBSOCKET` 两个动态 loopback listener，不使用静态站点 `documentRoot` 或业务文件服务。

## 运行

```text
ofsl_network_chat_server --ci-json --vector-id <id> --vector-digest <digest> \
  --ready-file <project>/temp/network-v2/chat-ready.json \
  --chat-max-message-bytes <bytes>
```

ready receipt 包含 `schemaVersion`、`vectorId`、`vectorDigest`、`httpEndpoint` 和 `wsEndpoint`。Server 使用同目录临时文件加原子 `rename` 写入，避免 runner 读取半份 receipt。启动后保持监听，stdin 收到 `STOP`、`DONE` 或 `QUIT` 时停止；`LIMIT <bytes>` 设置应用层 `chatMaxMessageBytes`。

Server 维护固定单 room 的 join、message-id 去重、ACK 和 broadcast 状态机。正常应用错误以 `ERROR CHAT_*` 返回；非法 endpoint、权限和 Native UTF-8 preflight 由 client 的公开 API 层报告，不在 Server 中伪造错误。
