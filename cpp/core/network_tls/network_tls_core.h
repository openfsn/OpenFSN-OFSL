// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1d-net-fs-tty-ipc-primitives
#ifndef OPENFSN_OFSL_CPP_CORE_NETWORK_TLS_NETWORK_TLS_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_NETWORK_TLS_NETWORK_TLS_CORE_H_

// network_tls 独立 TLS 客户端会话、STARTTLS 防注入升级与重定向 SSRF 校验核心声明。

#include "../../c_api/ofsn_network_tls.h"
#include "../ofstd/ofstd_storage.h"

#include <cstdint>

namespace ofsl::network_tls {

struct TlsConnectOptions final {
  ofsl::ofstd::TextStorage host;
  std::uint32_t port = 0U;
  ofsl::ofstd::TextStorage serverName;
  ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> alpnProtocols;
  ofsl::ofstd::TextStorage caBundlePem;
  ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> pinnedSha256List;
  ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> blockedCidrs;
  bool allowPrivateIp = false;
  ofsl::ofstd::TextStorage startTlsBannerPrefix;
  std::uint32_t timeoutMs = 0U;
};

struct TlsSessionInfo final {
  ofsl::ofstd::TextStorage protocolVersion;
  ofsl::ofstd::TextStorage cipherSuite;
  ofsl::ofstd::TextStorage negotiatedAlpn;
  ofsl::ofstd::TextStorage peerSha256Hex;
  ofsl::ofstd::TextStorage peerIp;
  bool startTlsUpgraded = false;
};

ofsn_status_t tlsConnect(
    const ofsn_context_t* context,
    const std::uint8_t* options,
    std::uint64_t options_len,
    ofsn_tls_session_t** out_handle) noexcept;

ofsn_status_t tlsGetInfo(
    const ofsn_context_t* context,
    ofsn_tls_session_t* session,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t tlsWrite(
    const ofsn_context_t* context,
    ofsn_tls_session_t* session,
    const std::uint8_t* data,
    std::uint64_t data_len,
    std::uint64_t* out_value) noexcept;

ofsn_status_t tlsRead(
    const ofsn_context_t* context,
    ofsn_tls_session_t* session,
    std::uint64_t max_bytes,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t tlsUpgradeStartTls(
    const ofsn_context_t* context,
    ofsn_tls_session_t* session,
    const char* server_name,
    std::uint64_t server_name_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t tlsClose(ofsn_tls_session_t* session) noexcept;

ofsn_status_t tlsOwnerCleanup() noexcept;

ofsn_status_t validateRedirectTarget(
    const char* target_url,
    std::uint64_t target_url_len,
    const std::uint8_t* blocked_cidrs,
    std::uint64_t blocked_cidrs_len,
    std::int32_t allow_private_ip,
    std::int32_t* out_value) noexcept;

}  // namespace ofsl::network_tls

#endif  // OPENFSN_OFSL_CPP_CORE_NETWORK_TLS_NETWORK_TLS_CORE_H_
