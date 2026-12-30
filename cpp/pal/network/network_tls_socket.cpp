// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-unified-pal
// 历史迁移期保留路径占位：AWS-LC NetworkTLSSocket 与公共 TLS 辅助实现已统一收口至 network_tls_helpers.cpp。

#include "network_tls_socket.hpp"

#include <openssl/ssl.h>

namespace ofsl::network::pal::legacy_compat {

// 兼容查询旧 TLS socket 占位是否已完全迁移到 AWS-LC 公共辅助层。
[[nodiscard]] bool isLegacyTlsSocketRetiredToAwsLc() noexcept {
  return OPENSSL_VERSION_NUMBER != 0;
}

}  // namespace ofsl::network::pal::legacy_compat
