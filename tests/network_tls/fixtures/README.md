# Network TLS 测试材料

本目录仅保存 RFC-0022 本地 loopback 测试使用的公开测试 CA、服务器证书和测试私钥。
这些材料不对应任何真实服务、账户或环境，不得用于生产、部署或身份认证。

证书 `*.fixture` 使用 PEM，`localhost.test-only.key.der.fixture` 使用无明文标记的 PKCS#8 DER；后缀明确标记测试数据，避免被误认成可部署凭据。
`mismatched.test-only.key.der.fixture` 是与服务器证书不配对的测试 PKCS#8 DER，只用于启动失败负例。
`localhost.test-only.cert.fixture` 仅授权 `localhost`，以便测试可信正例与主机名不匹配负例。
`localhost.expired.test-only.cert.fixture` 固定过期于 2025-01-02，只用于材料有效期负例。
`ofsl-test-ca.cert.fixture` 用于显式 `trustRef` 注入；不修改系统信任库。
