// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-quic-unit
// network_quic Core Native Canonical JSON 编解码与 PAL 桥接实现。

#include "../../pal/network/network_native_runtime.hpp"
#include "../../pal/network/network_quic_provider.hpp"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_security_limits.h"
#include "../ofstd/ofstd_canonical_json.h"

#include <cstring>
#include <limits>
#include <memory>
#include <mutex>
#include <new>
#include <optional>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace ofsl::network_quic {
namespace {

using QuicListenerTable = runtime::l0::GenerationalHandleTable<
    std::shared_ptr<network::pal::NetworkQuicListenerProvider>, 16U>;
using QuicConnTable = runtime::l0::GenerationalHandleTable<
    std::shared_ptr<network::pal::NetworkQuicConnectionProvider>, 16U>;
using QuicStreamTable = runtime::l0::GenerationalHandleTable<
    std::shared_ptr<network::pal::NetworkQuicStreamProvider>, 16U>;

std::mutex& quicHandleMutex() noexcept {
  static std::mutex m;
  return m;
}

QuicListenerTable& quicListenerTable() noexcept {
  static QuicListenerTable table(
      runtime::l0::resolveHandleLimit(runtime::l0::HandleLimitProfile::OsIoDefault),
      QuicListenerTable::maxPlatformPointerGeneration());
  return table;
}

QuicConnTable& quicConnTable() noexcept {
  static QuicConnTable table(
      runtime::l0::resolveHandleLimit(runtime::l0::HandleLimitProfile::OsIoDefault),
      QuicConnTable::maxPlatformPointerGeneration());
  return table;
}

QuicStreamTable& quicStreamTable() noexcept {
  static QuicStreamTable table(
      runtime::l0::resolveHandleLimit(runtime::l0::HandleLimitProfile::OsIoDefault),
      QuicStreamTable::maxPlatformPointerGeneration());
  return table;
}

template <typename HandlePtr, typename Table, typename ProviderPtr>
[[nodiscard]] HandlePtr allocateQuicHandle(Table& table, ProviderPtr provider, const char* msg) {
  std::lock_guard lock(quicHandleMutex());
  const std::uint64_t id = table.allocate(std::move(provider));
  if (id == 0U) {
    throw network::pal::NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, msg);
  }
  return reinterpret_cast<HandlePtr>(static_cast<std::uintptr_t>(id));
}

template <typename ProviderPtr, typename Table, typename HandlePtr>
[[nodiscard]] ProviderPtr borrowQuicHandle(Table& table, HandlePtr handle) noexcept {
  const auto id = static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
  if (id == 0U) return {};
  std::lock_guard lock(quicHandleMutex());
  auto* slot = table.borrow(id);
  return slot != nullptr ? *slot : ProviderPtr{};
}

template <typename Table, typename HandlePtr, typename ProviderPtr>
[[nodiscard]] bool releaseQuicHandle(
    Table& table,
    HandlePtr handle,
    ProviderPtr* outProvider) noexcept {
  const auto id = static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
  if (id == 0U) return false;
  std::lock_guard lock(quicHandleMutex());
  return table.release(id, outProvider);
}

using ofsl::ofstd::ByteStorage;
using ofsl::ofstd::CanonicalJsonFieldDescriptor;
using ofsl::ofstd::CanonicalJsonTypeDescriptor;
using ofsl::ofstd::CanonicalJsonTypeKind;
using ofsl::ofstd::CanonicalJsonValue;

constexpr std::uint64_t kMaxQuicWireBytes = 16ULL * 1024ULL * 1024ULL;

inline constexpr std::int64_t kFamilyValues[] = {1, 2};
inline constexpr CanonicalJsonTypeDescriptor kFamilyDesc{
    CanonicalJsonTypeKind::enumeration, "IPFamilyWire", nullptr, nullptr, nullptr, nullptr, 0, kFamilyValues, 2};
inline constexpr CanonicalJsonTypeDescriptor kOptU32Desc{
    CanonicalJsonTypeKind::optional, "optional_u32", &ofsl::ofstd::kCanonicalJsonUInt32Descriptor};
inline constexpr CanonicalJsonTypeDescriptor kOptBoolDesc{
    CanonicalJsonTypeKind::optional, "optional_bool", &ofsl::ofstd::kCanonicalJsonBoolDescriptor};
inline constexpr CanonicalJsonTypeDescriptor kOptStringDesc{
    CanonicalJsonTypeKind::optional, "optional_str", &ofsl::ofstd::kCanonicalJsonStringDescriptor};
inline constexpr CanonicalJsonTypeDescriptor kStringArrayDesc{
    CanonicalJsonTypeKind::array, "str_array", &ofsl::ofstd::kCanonicalJsonStringDescriptor};

inline constexpr std::int64_t kProviderValues[] = {1, 2, 3, 4, 5, 6, 7};
inline constexpr CanonicalJsonTypeDescriptor kProviderDesc{
    CanonicalJsonTypeKind::enumeration, "NetworkProviderModeWire", nullptr, nullptr, nullptr, nullptr, 0, kProviderValues, 7};
inline constexpr CanonicalJsonTypeDescriptor kOptProviderDesc{
    CanonicalJsonTypeKind::optional, "optional_provider", &kProviderDesc};

inline constexpr std::int64_t kTransportValues[] = {1, 2, 3, 4};
inline constexpr CanonicalJsonTypeDescriptor kTransportDesc{
    CanonicalJsonTypeKind::enumeration, "NetworkTransportSemanticsWire", nullptr, nullptr, nullptr, nullptr, 0, kTransportValues, 4};
inline constexpr CanonicalJsonTypeDescriptor kOptTransportDesc{
    CanonicalJsonTypeKind::optional, "optional_transport", &kTransportDesc};

inline constexpr std::int64_t kResourceStateValues[] = {1, 2, 3};
inline constexpr CanonicalJsonTypeDescriptor kResourceStateDesc{
    CanonicalJsonTypeKind::enumeration, "NetworkResourceStateWire", nullptr, nullptr, nullptr, nullptr, 0, kResourceStateValues, 3};

inline constexpr CanonicalJsonFieldDescriptor kAddrFields[] = {
    {"family", &kFamilyDesc},
    {"value", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"scopeId", &kOptU32Desc},
};
inline constexpr CanonicalJsonTypeDescriptor kAddrDesc{
    CanonicalJsonTypeKind::structure, "IPAddressWire", nullptr, nullptr, nullptr, kAddrFields, 3};

inline constexpr CanonicalJsonFieldDescriptor kEndpointFields[] = {
    {"address", &kAddrDesc},
    {"port", &ofsl::ofstd::kCanonicalJsonUInt32Descriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kEndpointDesc{
    CanonicalJsonTypeKind::structure, "IPEndpointWire", nullptr, nullptr, nullptr, kEndpointFields, 2};

inline constexpr CanonicalJsonFieldDescriptor kConnectFields[] = {
    {"sniHostname", &kOptStringDesc},
    {"alpnProtocols", &kStringArrayDesc},
    {"trustRef", &kOptStringDesc},
    {"clientCertificateRef", &kOptStringDesc},
    {"clientPrivateKeyRef", &kOptStringDesc},
    {"pinnedCertSha256Hex", &kOptStringDesc},
    {"pinnedSpkiSha256Base64", &kOptStringDesc},
    {"idleTimeoutMs", &kOptU32Desc},
    {"maxDatagramFrameSize", &kOptU32Desc},
    {"rejectPrivateIp", &kOptBoolDesc},
    {"timeoutMs", &kOptU32Desc},
    {"provider", &kOptProviderDesc},
};
inline constexpr CanonicalJsonTypeDescriptor kConnectDesc{
    CanonicalJsonTypeKind::structure, "QuicConnectOptions", nullptr, nullptr, nullptr, kConnectFields, 12};

inline constexpr CanonicalJsonFieldDescriptor kListenFields[] = {
    {"endpoint", &kEndpointDesc},
    {"certificateRef", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"privateKeyRef", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"clientTrustRef", &kOptStringDesc},
    {"requireClientCert", &kOptBoolDesc},
    {"alpnProtocols", &kStringArrayDesc},
    {"enableAddressValidation", &kOptBoolDesc},
    {"idleTimeoutMs", &kOptU32Desc},
    {"maxConnections", &kOptU32Desc},
    {"maxDatagramFrameSize", &kOptU32Desc},
    {"provider", &kOptProviderDesc},
};
inline constexpr CanonicalJsonTypeDescriptor kListenDesc{
    CanonicalJsonTypeKind::structure, "QuicListenOptions", nullptr, nullptr, nullptr, kListenFields, 11};

inline constexpr CanonicalJsonFieldDescriptor kProviderIdentityFields[] = {
    {"mode", &kProviderDesc},
    {"name", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"version", &kOptStringDesc},
    {"capabilities", &kStringArrayDesc},
    {"limitations", &kStringArrayDesc},
    {"transportSemantics", &kOptTransportDesc},
};
inline constexpr CanonicalJsonTypeDescriptor kProviderIdentityDesc{
    CanonicalJsonTypeKind::structure, "NetworkProviderIdentityWire", nullptr, nullptr, nullptr, kProviderIdentityFields, 6};

inline constexpr CanonicalJsonFieldDescriptor kConnInfoFields[] = {
    {"local", &kEndpointDesc},
    {"peer", &kEndpointDesc},
    {"alpn", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"addressValidated", &ofsl::ofstd::kCanonicalJsonBoolDescriptor},
    {"peerAuthenticated", &ofsl::ofstd::kCanonicalJsonBoolDescriptor},
    {"peerCertSha256Hex", &kOptStringDesc},
    {"peerSpkiSha256Base64", &kOptStringDesc},
    {"maxDatagramPayloadBytes", &ofsl::ofstd::kCanonicalJsonUInt32Descriptor},
    {"provider", &kProviderIdentityDesc},
    {"state", &kResourceStateDesc},
};
inline constexpr CanonicalJsonTypeDescriptor kConnInfoDesc{
    CanonicalJsonTypeKind::structure, "QuicConnectionInfo", nullptr, nullptr, nullptr, kConnInfoFields, 10};

inline constexpr CanonicalJsonFieldDescriptor kStreamReadMetaFields[] = {
    {"fin", &ofsl::ofstd::kCanonicalJsonBoolDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kStreamReadMetaDesc{
    CanonicalJsonTypeKind::structure, "QuicStreamReadResultMetadata", nullptr, nullptr, nullptr, kStreamReadMetaFields, 1};

[[nodiscard]] ByteStorage makeCarrier(const std::uint8_t* data, std::uint64_t len) {
  if (len > kMaxQuicWireBytes || len > static_cast<std::uint64_t>((std::numeric_limits<std::size_t>::max)())) {
    throw network::pal::NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "QUIC JSON 输入过大");
  }
  ByteStorage out;
  if (len != 0U) out.assign(data, data + static_cast<std::size_t>(len));
  return out;
}

[[nodiscard]] network::pal::QuicEndpoint lowerEndpoint(const CanonicalJsonValue& value) {
  const auto& addr = ofsl::ofstd::canonicalJsonMember(value, "address");
  network::pal::QuicEndpoint ep;
  ep.family = static_cast<network::pal::QuicAddressFamily>(
      ofsl::ofstd::canonicalJsonMember(addr, "family").signedValue);
  ep.address = ofsl::ofstd::canonicalJsonMember(addr, "value").stringValue;
  const auto& scope = ofsl::ofstd::canonicalJsonMember(addr, "scopeId");
  if (scope.kind != CanonicalJsonValue::Kind::null_value) {
    if (scope.unsignedValue > (std::numeric_limits<std::uint32_t>::max)()) {
      throw std::invalid_argument("QUIC scopeId 越界");
    }
    ep.scopeId = static_cast<std::uint32_t>(scope.unsignedValue);
  }
  const auto port = ofsl::ofstd::canonicalJsonMember(value, "port").unsignedValue;
  if (port > (std::numeric_limits<std::uint16_t>::max)()) {
    throw std::invalid_argument("QUIC port 越界");
  }
  ep.port = static_cast<std::uint16_t>(port);
  return ep;
}

[[nodiscard]] std::optional<std::string> optStr(const CanonicalJsonValue& v) {
  return v.kind == CanonicalJsonValue::Kind::null_value ? std::nullopt : std::optional<std::string>(v.stringValue);
}

[[nodiscard]] std::optional<std::uint32_t> optU32(const CanonicalJsonValue& v) {
  if (v.kind == CanonicalJsonValue::Kind::null_value) return std::nullopt;
  if (v.unsignedValue > (std::numeric_limits<std::uint32_t>::max)()) {
    throw std::invalid_argument("QUIC uint32 越界");
  }
  return static_cast<std::uint32_t>(v.unsignedValue);
}

[[nodiscard]] std::optional<std::uint32_t> decodeTimeoutMs(
    const std::uint8_t* raw,
    std::uint64_t len) {
  if (raw == nullptr || len == 0U) return std::nullopt;
  const auto val = ofsl::ofstd::decodeCanonicalJsonValue(makeCarrier(raw, len), kOptU32Desc);
  return optU32(val);
}

[[nodiscard]] CanonicalJsonValue raiseEndpoint(const network::pal::QuicEndpoint& ep) {
  return CanonicalJsonValue::object({
      {"address", CanonicalJsonValue::object({
          {"family", CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(ep.family))},
          {"scopeId", ep.scopeId.has_value()
              ? CanonicalJsonValue::unsignedInteger(*ep.scopeId) : CanonicalJsonValue{}},
          {"value", CanonicalJsonValue::string(ep.address)},
      })},
      {"port", CanonicalJsonValue::unsignedInteger(ep.port)},
  });
}

[[nodiscard]] CanonicalJsonValue raiseStrings(const std::vector<std::string>& items) {
  std::vector<CanonicalJsonValue> els;
  els.reserve(items.size());
  for (const auto& s : items) els.push_back(CanonicalJsonValue::string(s));
  return CanonicalJsonValue::array(std::move(els));
}

[[nodiscard]] CanonicalJsonValue raiseProvider(const network::pal::NetworkProviderIdentity& p) {
  return CanonicalJsonValue::object({
      {"capabilities", raiseStrings(p.capabilities)},
      {"limitations", raiseStrings(p.limitations)},
      {"mode", CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(p.mode))},
      {"name", CanonicalJsonValue::string(p.name)},
      {"transportSemantics", p.transportSemantics.has_value()
          ? CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(*p.transportSemantics))
          : CanonicalJsonValue{}},
      {"version", p.version.has_value()
          ? CanonicalJsonValue::string(*p.version) : CanonicalJsonValue{}},
  });
}

[[nodiscard]] ofsn_status_t copyOutBytes(
    std::span<const std::uint8_t> src,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  if (outLen == nullptr) return OFSN_ERR_NULL_PTR;
  *outLen = static_cast<std::uint64_t>(src.size());
  if (outCap < *outLen || (outBuf == nullptr && *outLen != 0U)) {
    return OFSN_ERR_BUFFER_TOO_SMALL;
  }
  if (!src.empty()) std::memcpy(outBuf, src.data(), src.size());
  return OFSN_OK;
}

template <typename Fn>
ofsn_status_t translate(Fn&& fn) noexcept {
  try {
    fn();
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (const std::invalid_argument&) {
    return OFSN_ERR_INVALID_ARG;
  } catch (const network::pal::NetworkProviderError& e) {
    return e.status();
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

}  // namespace

ofsn_status_t connect(
    const ofsn_context_t* context,
    const std::uint8_t* endpoint,
    std::uint64_t endpoint_len,
    const std::uint8_t* options,
    std::uint64_t options_len,
    ofsn_quic_connection_t** out_handle) noexcept {
  if (out_handle == nullptr) return OFSN_ERR_NULL_PTR;
  *out_handle = nullptr;
  if ((endpoint == nullptr && endpoint_len != 0U)
      || (options == nullptr && options_len != 0U)) {
    return OFSN_ERR_NULL_PTR;
  }
  return translate([&] {
    network::pal::requireNetworkRuntimeIdentity();
    if (endpoint_len == 0U || options_len == 0U) {
      throw std::invalid_argument("QUIC connect 缺少 endpoint 或 options");
    }
    const auto epVal = ofsl::ofstd::decodeCanonicalJsonValue(makeCarrier(endpoint, endpoint_len), kEndpointDesc);
    const auto optVal = ofsl::ofstd::decodeCanonicalJsonValue(makeCarrier(options, options_len), kConnectDesc);
    const auto ep = lowerEndpoint(epVal);
    if (ep.port == 0U) throw std::invalid_argument("QUIC connect port 必须非零");

    network::pal::QuicConnectOptions opts;
    opts.sniHostname = optStr(ofsl::ofstd::canonicalJsonMember(optVal, "sniHostname"));
    for (const auto& el : ofsl::ofstd::canonicalJsonMember(optVal, "alpnProtocols").elements) {
      opts.alpnProtocols.push_back(el.stringValue);
    }
    opts.trustRef = optStr(ofsl::ofstd::canonicalJsonMember(optVal, "trustRef"));
    opts.clientCertificateRef = optStr(ofsl::ofstd::canonicalJsonMember(optVal, "clientCertificateRef"));
    opts.clientPrivateKeyRef = optStr(ofsl::ofstd::canonicalJsonMember(optVal, "clientPrivateKeyRef"));
    opts.pinnedCertSha256Hex = optStr(ofsl::ofstd::canonicalJsonMember(optVal, "pinnedCertSha256Hex"));
    opts.pinnedSpkiSha256Base64 = optStr(ofsl::ofstd::canonicalJsonMember(optVal, "pinnedSpkiSha256Base64"));
    opts.idleTimeoutMs = optU32(ofsl::ofstd::canonicalJsonMember(optVal, "idleTimeoutMs")).value_or(30000U);
    opts.maxDatagramFrameSize = optU32(ofsl::ofstd::canonicalJsonMember(optVal, "maxDatagramFrameSize")).value_or(1200U);
    const auto& rejectPriv = ofsl::ofstd::canonicalJsonMember(optVal, "rejectPrivateIp");
    if (rejectPriv.kind != CanonicalJsonValue::Kind::null_value) opts.rejectPrivateIp = rejectPriv.booleanValue;
    opts.timeoutMs = optU32(ofsl::ofstd::canonicalJsonMember(optVal, "timeoutMs")).value_or(30000U);
    const auto& prov = ofsl::ofstd::canonicalJsonMember(optVal, "provider");
    if (prov.kind != CanonicalJsonValue::Kind::null_value) {
      opts.provider = static_cast<network::pal::NetworkProviderMode>(prov.signedValue);
    }
    ofsl::runtime::ContextLease lease(context);
    if (!lease) throw network::pal::NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "QUIC context 无效");
    network::pal::enforceSsrfPolicyForContext(context, opts.rejectPrivateIp);
    auto provider = network::pal::connectNativeQUIC(lease, ep, opts);
    *out_handle = allocateQuicHandle<ofsn_quic_connection_t*>(
        quicConnTable(),
        std::shared_ptr<network::pal::NetworkQuicConnectionProvider>(std::move(provider)),
        "QUIC connection 句柄超过实例限额");
  });
}

ofsn_status_t listen(
    const ofsn_context_t* context,
    const std::uint8_t* options,
    std::uint64_t options_len,
    ofsn_quic_listener_t** out_handle) noexcept {
  if (out_handle == nullptr) return OFSN_ERR_NULL_PTR;
  *out_handle = nullptr;
  if (options == nullptr && options_len != 0U) return OFSN_ERR_NULL_PTR;
  return translate([&] {
    network::pal::requireNetworkRuntimeIdentity();
    if (options_len == 0U) throw std::invalid_argument("QUIC listen options 不能为空");
    const auto optVal = ofsl::ofstd::decodeCanonicalJsonValue(makeCarrier(options, options_len), kListenDesc);
    network::pal::QuicListenOptions opts;
    opts.endpoint = lowerEndpoint(ofsl::ofstd::canonicalJsonMember(optVal, "endpoint"));
    opts.certificateRef = ofsl::ofstd::canonicalJsonMember(optVal, "certificateRef").stringValue;
    opts.privateKeyRef = ofsl::ofstd::canonicalJsonMember(optVal, "privateKeyRef").stringValue;
    opts.clientTrustRef = optStr(ofsl::ofstd::canonicalJsonMember(optVal, "clientTrustRef"));
    const auto& reqClient = ofsl::ofstd::canonicalJsonMember(optVal, "requireClientCert");
    if (reqClient.kind != CanonicalJsonValue::Kind::null_value) opts.requireClientCert = reqClient.booleanValue;
    for (const auto& el : ofsl::ofstd::canonicalJsonMember(optVal, "alpnProtocols").elements) {
      opts.alpnProtocols.push_back(el.stringValue);
    }
    const auto& addrVal = ofsl::ofstd::canonicalJsonMember(optVal, "enableAddressValidation");
    if (addrVal.kind != CanonicalJsonValue::Kind::null_value) opts.enableAddressValidation = addrVal.booleanValue;
    opts.idleTimeoutMs = optU32(ofsl::ofstd::canonicalJsonMember(optVal, "idleTimeoutMs")).value_or(30000U);
    opts.maxConnections = optU32(ofsl::ofstd::canonicalJsonMember(optVal, "maxConnections")).value_or(1024U);
    opts.maxDatagramFrameSize = optU32(ofsl::ofstd::canonicalJsonMember(optVal, "maxDatagramFrameSize")).value_or(1200U);
    const auto& prov = ofsl::ofstd::canonicalJsonMember(optVal, "provider");
    if (prov.kind != CanonicalJsonValue::Kind::null_value) {
      opts.provider = static_cast<network::pal::NetworkProviderMode>(prov.signedValue);
    }
    ofsl::runtime::ContextLease lease(context);
    if (!lease) throw network::pal::NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "QUIC context 无效");
    auto provider = network::pal::listenNativeQUIC(lease, opts);
    *out_handle = allocateQuicHandle<ofsn_quic_listener_t*>(
        quicListenerTable(),
        std::shared_ptr<network::pal::NetworkQuicListenerProvider>(std::move(provider)),
        "QUIC listener 句柄超过实例限额");
  });
}

ofsn_status_t accept(
    const ofsn_context_t* context,
    ofsn_quic_listener_t* listener,
    const std::uint8_t* timeout_ms,
    std::uint64_t timeout_ms_len,
    ofsn_quic_connection_t** out_handle) noexcept {
  if (out_handle == nullptr) return OFSN_ERR_NULL_PTR;
  *out_handle = nullptr;
  const auto listenerProvider = borrowQuicHandle<
      std::shared_ptr<network::pal::NetworkQuicListenerProvider>>(quicListenerTable(), listener);
  if (!listenerProvider) return OFSN_ERR_NOT_INITIALIZED;
  if (timeout_ms == nullptr && timeout_ms_len != 0U) return OFSN_ERR_NULL_PTR;
  return translate([&] {
    ofsl::runtime::ContextLease lease(context);
    if (!lease) throw network::pal::NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "QUIC context 无效");
    auto provider = listenerProvider->accept(lease, decodeTimeoutMs(timeout_ms, timeout_ms_len));
    *out_handle = allocateQuicHandle<ofsn_quic_connection_t*>(
        quicConnTable(),
        std::shared_ptr<network::pal::NetworkQuicConnectionProvider>(std::move(provider)),
        "QUIC connection 句柄超过实例限额");
  });
}

ofsn_status_t getConnectionInfo(
    const ofsn_context_t* context,
    ofsn_quic_connection_t* connection,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  (void)context;
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0U;
  const auto connProvider = borrowQuicHandle<
      std::shared_ptr<network::pal::NetworkQuicConnectionProvider>>(quicConnTable(), connection);
  if (!connProvider) return OFSN_ERR_NOT_INITIALIZED;
  return translate([&] {
    const auto info = connProvider->info();
    const auto doc = CanonicalJsonValue::object({
        {"addressValidated", CanonicalJsonValue::boolean(info.addressValidated)},
        {"alpn", CanonicalJsonValue::string(info.alpn)},
        {"local", raiseEndpoint(info.local)},
        {"maxDatagramPayloadBytes", CanonicalJsonValue::unsignedInteger(info.maxDatagramPayloadBytes)},
        {"peer", raiseEndpoint(info.peer)},
        {"peerAuthenticated", CanonicalJsonValue::boolean(info.peerAuthenticated)},
        {"peerCertSha256Hex", info.peerCertSha256Hex.has_value()
            ? CanonicalJsonValue::string(*info.peerCertSha256Hex) : CanonicalJsonValue{}},
        {"peerSpkiSha256Base64", info.peerSpkiSha256Base64.has_value()
            ? CanonicalJsonValue::string(*info.peerSpkiSha256Base64) : CanonicalJsonValue{}},
        {"provider", raiseProvider(info.provider)},
        {"state", CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(info.state))},
    });
    const auto encoded = ofsl::ofstd::encodeCanonicalJsonValue(doc, kConnInfoDesc);
    const auto st = copyOutBytes(encoded, out_buf, out_cap, out_len);
    if (st != OFSN_OK) throw network::pal::NetworkProviderError(st, "QUIC info 输出缓冲不足");
  });
}

ofsn_status_t openStream(
    const ofsn_context_t* context,
    ofsn_quic_connection_t* connection,
    std::int32_t bidirectional,
    ofsn_quic_stream_t** out_handle) noexcept {
  (void)context;
  if (out_handle == nullptr) return OFSN_ERR_NULL_PTR;
  *out_handle = nullptr;
  const auto connProvider = borrowQuicHandle<
      std::shared_ptr<network::pal::NetworkQuicConnectionProvider>>(quicConnTable(), connection);
  if (!connProvider) return OFSN_ERR_NOT_INITIALIZED;
  return translate([&] {
    auto stream = connProvider->openStream(bidirectional != 0);
    *out_handle = allocateQuicHandle<ofsn_quic_stream_t*>(
        quicStreamTable(),
        std::shared_ptr<network::pal::NetworkQuicStreamProvider>(std::move(stream)),
        "QUIC stream 句柄超过实例限额");
  });
}

ofsn_status_t acceptStream(
    const ofsn_context_t* context,
    ofsn_quic_connection_t* connection,
    const std::uint8_t* timeout_ms,
    std::uint64_t timeout_ms_len,
    ofsn_quic_stream_t** out_handle) noexcept {
  (void)context;
  if (out_handle == nullptr) return OFSN_ERR_NULL_PTR;
  *out_handle = nullptr;
  const auto connProvider = borrowQuicHandle<
      std::shared_ptr<network::pal::NetworkQuicConnectionProvider>>(quicConnTable(), connection);
  if (!connProvider) return OFSN_ERR_NOT_INITIALIZED;
  if (timeout_ms == nullptr && timeout_ms_len != 0U) return OFSN_ERR_NULL_PTR;
  return translate([&] {
    auto stream = connProvider->acceptStream(decodeTimeoutMs(timeout_ms, timeout_ms_len));
    *out_handle = allocateQuicHandle<ofsn_quic_stream_t*>(
        quicStreamTable(),
        std::shared_ptr<network::pal::NetworkQuicStreamProvider>(std::move(stream)),
        "QUIC stream 句柄超过实例限额");
  });
}

ofsn_status_t streamRead(
    const ofsn_context_t* context,
    ofsn_quic_stream_t* stream,
    std::uint32_t max_bytes,
    const std::uint8_t* timeout_ms,
    std::uint64_t timeout_ms_len,
    std::uint8_t* out_info,
    std::uint64_t out_info_capacity,
    std::uint64_t* out_info_length,
    std::uint8_t* out_payload,
    std::uint64_t out_payload_capacity,
    std::uint64_t* out_payload_length) noexcept {
  (void)context;
  if (out_info_length == nullptr || out_payload_length == nullptr) return OFSN_ERR_NULL_PTR;
  *out_info_length = 0U;
  *out_payload_length = 0U;
  const auto streamProvider = borrowQuicHandle<
      std::shared_ptr<network::pal::NetworkQuicStreamProvider>>(quicStreamTable(), stream);
  if (!streamProvider) return OFSN_ERR_NOT_INITIALIZED;
  if (timeout_ms == nullptr && timeout_ms_len != 0U) return OFSN_ERR_NULL_PTR;
  return translate([&] {
    const auto effectiveMax = (out_payload != nullptr && out_payload_capacity > 0U
        && out_payload_capacity < static_cast<std::uint64_t>(max_bytes))
        ? static_cast<std::uint32_t>(out_payload_capacity)
        : max_bytes;
    const auto res = streamProvider->read(effectiveMax, decodeTimeoutMs(timeout_ms, timeout_ms_len));
    const auto meta = ofsl::ofstd::encodeCanonicalJsonValue(
        CanonicalJsonValue::object({{"fin", CanonicalJsonValue::boolean(res.fin)}}),
        kStreamReadMetaDesc);
    const auto metaSt = copyOutBytes(meta, out_info, out_info_capacity, out_info_length);
    if (metaSt != OFSN_OK) {
      streamProvider->unread(res.data);
      throw network::pal::NetworkProviderError(metaSt, "QUIC streamRead info 缓冲不足");
    }
    const std::span<const std::uint8_t> payloadSpan(
        reinterpret_cast<const std::uint8_t*>(res.data.data()), res.data.size());
    const auto dataSt = copyOutBytes(payloadSpan, out_payload, out_payload_capacity, out_payload_length);
    if (dataSt != OFSN_OK) {
      streamProvider->unread(res.data);
      throw network::pal::NetworkProviderError(dataSt, "QUIC streamRead payload 缓冲不足");
    }
  });
}

ofsn_status_t streamWrite(
    const ofsn_context_t* context,
    ofsn_quic_stream_t* stream,
    const std::uint8_t* data,
    std::uint64_t data_len,
    std::int32_t fin,
    const std::uint8_t* timeout_ms,
    std::uint64_t timeout_ms_len,
    std::uint32_t* out_value) noexcept {
  (void)context;
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  *out_value = 0U;
  const auto streamProvider = borrowQuicHandle<
      std::shared_ptr<network::pal::NetworkQuicStreamProvider>>(quicStreamTable(), stream);
  if (!streamProvider) return OFSN_ERR_NOT_INITIALIZED;
  if ((data == nullptr && data_len != 0U) || (timeout_ms == nullptr && timeout_ms_len != 0U)) {
    return OFSN_ERR_NULL_PTR;
  }
  return translate([&] {
    if (data_len > kMaxQuicWireBytes || data_len > (std::numeric_limits<std::uint32_t>::max)()) {
      throw network::pal::NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "QUIC streamWrite 数据过大");
    }
    const std::span<const std::byte> bytes(
        reinterpret_cast<const std::byte*>(data), static_cast<std::size_t>(data_len));
    *out_value = streamProvider->write(bytes, fin != 0, decodeTimeoutMs(timeout_ms, timeout_ms_len));
  });
}

ofsn_status_t streamDispose(ofsn_quic_stream_t* stream) noexcept {
  std::shared_ptr<network::pal::NetworkQuicStreamProvider> released;
  if (!releaseQuicHandle(quicStreamTable(), stream, &released)) {
    return OFSN_ERR_NOT_INITIALIZED;
  }
  if (released) released->dispose();
  return OFSN_OK;
}

ofsn_status_t sendDatagram(
    const ofsn_context_t* context,
    ofsn_quic_connection_t* connection,
    const std::uint8_t* data,
    std::uint64_t data_len) noexcept {
  (void)context;
  const auto connProvider = borrowQuicHandle<
      std::shared_ptr<network::pal::NetworkQuicConnectionProvider>>(quicConnTable(), connection);
  if (!connProvider) return OFSN_ERR_NOT_INITIALIZED;
  if (data == nullptr && data_len != 0U) return OFSN_ERR_NULL_PTR;
  return translate([&] {
    if (data_len > kMaxQuicWireBytes) {
      throw network::pal::NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "QUIC sendDatagram 数据过大");
    }
    const std::span<const std::byte> bytes(
        reinterpret_cast<const std::byte*>(data), static_cast<std::size_t>(data_len));
    connProvider->sendDatagram(bytes);
  });
}

ofsn_status_t receiveDatagram(
    const ofsn_context_t* context,
    ofsn_quic_connection_t* connection,
    const std::uint8_t* timeout_ms,
    std::uint64_t timeout_ms_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  (void)context;
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0U;
  const auto connProvider = borrowQuicHandle<
      std::shared_ptr<network::pal::NetworkQuicConnectionProvider>>(quicConnTable(), connection);
  if (!connProvider) return OFSN_ERR_NOT_INITIALIZED;
  if (timeout_ms == nullptr && timeout_ms_len != 0U) return OFSN_ERR_NULL_PTR;
  return translate([&] {
    const auto dgram = connProvider->receiveDatagram(decodeTimeoutMs(timeout_ms, timeout_ms_len));
    const std::span<const std::uint8_t> span(
        reinterpret_cast<const std::uint8_t*>(dgram.data()), dgram.size());
    const auto st = copyOutBytes(span, out_buf, out_cap, out_len);
    if (st != OFSN_OK) {
      connProvider->unreadDatagram(dgram);
      throw network::pal::NetworkProviderError(st, "QUIC receiveDatagram 缓冲不足");
    }
  });
}

ofsn_status_t connectionClose(
    const ofsn_context_t* context,
    ofsn_quic_connection_t* connection,
    std::uint64_t app_error_code,
    const std::uint8_t* reason,
    std::uint64_t reason_len) noexcept {
  (void)context;
  const auto connProvider = borrowQuicHandle<
      std::shared_ptr<network::pal::NetworkQuicConnectionProvider>>(quicConnTable(), connection);
  if (!connProvider) return OFSN_ERR_NOT_INITIALIZED;
  if (reason == nullptr && reason_len != 0U) return OFSN_ERR_NULL_PTR;
  return translate([&] {
    std::optional<std::string> reasonStr;
    if (reason != nullptr && reason_len > 0U) {
      const auto val = ofsl::ofstd::decodeCanonicalJsonValue(makeCarrier(reason, reason_len), kOptStringDesc);
      reasonStr = optStr(val);
    }
    std::optional<std::string_view> reasonView;
    if (reasonStr.has_value()) reasonView = *reasonStr;
    connProvider->close(app_error_code, reasonView);
  });
}

ofsn_status_t connectionDispose(ofsn_quic_connection_t* connection) noexcept {
  std::shared_ptr<network::pal::NetworkQuicConnectionProvider> released;
  if (!releaseQuicHandle(quicConnTable(), connection, &released)) {
    return OFSN_ERR_NOT_INITIALIZED;
  }
  if (released) released->dispose();
  return OFSN_OK;
}

ofsn_status_t listenerDispose(ofsn_quic_listener_t* listener) noexcept {
  std::shared_ptr<network::pal::NetworkQuicListenerProvider> released;
  if (!releaseQuicHandle(quicListenerTable(), listener, &released)) {
    return OFSN_ERR_NOT_INITIALIZED;
  }
  if (released) released->dispose();
  return OFSN_OK;
}

}  // namespace ofsl::network_quic
