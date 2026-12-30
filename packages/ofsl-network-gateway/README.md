# @openfsn/ofsl-network-gateway

OpenFSN OFSL Network Server 的受控 Standard Web Gateway 基础设施（`2.5.0`，`Apache-2.0`）。

## 定位与安全边界

- 仅作为服务端受控 WebSocket 隧道与策略门禁基础设施，不形成第二套公开 Network SDK 或 Core。
- 独立校验 `secretRef`、`listenerAllowlist`、`destinationRules`、DNS 重绑定与 SSRF 私网地址防护。
- 零第三方运行依赖（Node.js `>=22` 内置模块）。

## 公开导出

- `createNetworkGateway(config, dependencies)`：创建并启停受控 Gateway 实例，提供 `/health` 鉴权端点与 `/v1/tunnel` WebSocket 隧道。
- `validateGatewayDestination(policy, host, port, resolvedAddresses)`：校验目标地址、端口、DNS 解析结果与 allowlist。
