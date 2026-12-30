// @aiep ofsl-network-v2-5-server-gateway-plan#feature/network-server-package
#include "network_server_core.h"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_security_limits.h"
#include "../ofstd/ofstd_canonical_json.h"
#include <cstring>
#include <limits>
#include <memory>
#include <mutex>
#include <new>
#include <span>
#include <stdexcept>
#include <string_view>
namespace ofsl::network_server {
struct ListenerQueueState;
namespace handle_registry {
struct ListenerHandleEntry final {
  std::shared_ptr<NetworkListenerCore> value;
  std::mutex queueMutex;
  std::shared_ptr<ListenerQueueState> queue;
};
using ServerListenerTable =
    runtime::l0::GenerationalHandleTable<std::shared_ptr<ListenerHandleEntry>, 16U>;
using ServerSessionTable =
    runtime::l0::GenerationalHandleTable<std::shared_ptr<NetworkSessionCore>, 16U>;

inline std::mutex& serverHandleMutex() noexcept {
  static std::mutex m;
  return m;
}
inline ServerListenerTable& serverListenerTable() noexcept {
  static ServerListenerTable table(
      runtime::l0::resolveHandleLimit(runtime::l0::HandleLimitProfile::OsIoDefault),
      ServerListenerTable::maxPlatformPointerGeneration());
  return table;
}
inline ServerSessionTable& serverSessionTable() noexcept {
  static ServerSessionTable table(
      runtime::l0::resolveHandleLimit(runtime::l0::HandleLimitProfile::OsIoDefault),
      ServerSessionTable::maxPlatformPointerGeneration());
  return table;
}
[[nodiscard]] inline ofsn_server_listener_t* allocateListenerHandle(
    std::shared_ptr<NetworkListenerCore> value) {
  auto entry = std::make_shared<ListenerHandleEntry>();
  entry->value = std::move(value);
  std::lock_guard lock(serverHandleMutex());
  const std::uint64_t id = serverListenerTable().allocate(std::move(entry));
  if (id == 0U) {
    throw network::pal::NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "Server listener 句柄超过实例限额");
  }
  return reinterpret_cast<ofsn_server_listener_t*>(static_cast<std::uintptr_t>(id));
}
[[nodiscard]] inline std::shared_ptr<ListenerHandleEntry> borrowListenerHandle(
    ofsn_server_listener_t* handle) noexcept {
  const auto id = static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
  if (id == 0U) return {};
  std::lock_guard lock(serverHandleMutex());
  auto* slot = serverListenerTable().borrow(id);
  return slot != nullptr ? *slot : std::shared_ptr<ListenerHandleEntry>{};
}
[[nodiscard]] inline bool releaseListenerHandle(
    ofsn_server_listener_t* handle,
    std::shared_ptr<ListenerHandleEntry>* outEntry) noexcept {
  const auto id = static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
  if (id == 0U) return false;
  std::lock_guard lock(serverHandleMutex());
  return serverListenerTable().release(id, outEntry);
}
[[nodiscard]] inline ofsn_server_session_t* allocateSessionHandle(
    std::shared_ptr<NetworkSessionCore> value) {
  std::lock_guard lock(serverHandleMutex());
  const std::uint64_t id = serverSessionTable().allocate(std::move(value));
  if (id == 0U) {
    throw network::pal::NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "Server session 句柄超过实例限额");
  }
  return reinterpret_cast<ofsn_server_session_t*>(static_cast<std::uintptr_t>(id));
}
[[nodiscard]] inline std::shared_ptr<NetworkSessionCore> borrowSessionHandle(
    ofsn_server_session_t* handle) noexcept {
  const auto id = static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
  if (id == 0U) return {};
  std::lock_guard lock(serverHandleMutex());
  auto* slot = serverSessionTable().borrow(id);
  return slot != nullptr ? *slot : std::shared_ptr<NetworkSessionCore>{};
}
[[nodiscard]] inline bool releaseSessionHandle(
    ofsn_server_session_t* handle,
    std::shared_ptr<NetworkSessionCore>* outSession) noexcept {
  const auto id = static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
  if (id == 0U) return false;
  std::lock_guard lock(serverHandleMutex());
  return serverSessionTable().release(id, outSession);
}
}  // namespace handle_registry
}  // namespace ofsl::network_server

namespace ofsl::network_server {
namespace {
using ofsl::ofstd::ByteStorage;
using ofsl::ofstd::CanonicalJsonFieldDescriptor;
using ofsl::ofstd::CanonicalJsonTypeDescriptor;
using ofsl::ofstd::CanonicalJsonTypeKind;
using ofsl::ofstd::CanonicalJsonValue;
inline constexpr std::int64_t kProviderValues[] = {1,2,3,4,5,6,7};
inline constexpr std::int64_t kTransportValues[] = {1,2,3,4};
inline constexpr std::int64_t kFamilyValues[] = {1,2};
inline constexpr std::int64_t kProtocolValues[] = {1,2,3,4,5,6};
inline constexpr std::int64_t kPlacementValues[] = {1,2,3};
inline constexpr std::int64_t kTlsValues[] = {1,2};
inline constexpr std::int64_t kListenerStateValues[] = {1,2,3};
inline constexpr std::int64_t kSessionStateValues[] = {1,2,3,4,5};
#define OFSL_ENUM_DESCRIPTOR(name, title, values) \
inline constexpr CanonicalJsonTypeDescriptor name{CanonicalJsonTypeKind::enumeration, title, nullptr, nullptr, nullptr, nullptr, 0, values, sizeof(values) / sizeof(values[0])}
OFSL_ENUM_DESCRIPTOR(kProvider, "NetworkProviderModeWire", kProviderValues);
OFSL_ENUM_DESCRIPTOR(kTransport, "NetworkTransportSemanticsWire", kTransportValues);
OFSL_ENUM_DESCRIPTOR(kFamily, "IPFamilyWire", kFamilyValues);
OFSL_ENUM_DESCRIPTOR(kProtocol, "NetworkServerProtocol", kProtocolValues);
OFSL_ENUM_DESCRIPTOR(kPlacement, "NetworkServerPlacement", kPlacementValues);
OFSL_ENUM_DESCRIPTOR(kTlsMode, "ServerTLSMode", kTlsValues);
OFSL_ENUM_DESCRIPTOR(kListenerState, "NetworkListenerState", kListenerStateValues);
OFSL_ENUM_DESCRIPTOR(kSessionState, "NetworkSessionState", kSessionStateValues);
#undef OFSL_ENUM_DESCRIPTOR
inline constexpr CanonicalJsonTypeDescriptor kOptionalU32{CanonicalJsonTypeKind::optional, "optional_uint32", &ofsl::ofstd::kCanonicalJsonUInt32Descriptor};
inline constexpr CanonicalJsonTypeDescriptor kOptionalU64{CanonicalJsonTypeKind::optional, "optional_uint64", &ofsl::ofstd::kCanonicalJsonUInt64Descriptor};
inline constexpr CanonicalJsonTypeDescriptor kOptionalProvider{CanonicalJsonTypeKind::optional, "optional_provider", &kProvider};
inline constexpr CanonicalJsonTypeDescriptor kOptionalTransport{CanonicalJsonTypeKind::optional, "optional_transport", &kTransport};
inline constexpr CanonicalJsonTypeDescriptor kOptionalPlacement{CanonicalJsonTypeKind::optional, "optional_placement", &kPlacement};
inline constexpr CanonicalJsonTypeDescriptor kOptionalString{CanonicalJsonTypeKind::optional, "optional_string", &ofsl::ofstd::kCanonicalJsonStringDescriptor};
inline constexpr CanonicalJsonFieldDescriptor kHeaderFields[] = {{"name", &ofsl::ofstd::kCanonicalJsonStringDescriptor}, {"value", &ofsl::ofstd::kCanonicalJsonStringDescriptor}};
inline constexpr CanonicalJsonTypeDescriptor kHeader{CanonicalJsonTypeKind::structure, "NetworkHeaderWire", nullptr, nullptr, nullptr, kHeaderFields, 2};
inline constexpr CanonicalJsonTypeDescriptor kHeaderArray{CanonicalJsonTypeKind::array, "NetworkHeaderWireArray", &kHeader};
inline constexpr CanonicalJsonFieldDescriptor kHeadersFields[] = {{"entries", &kHeaderArray}};
inline constexpr CanonicalJsonTypeDescriptor kHeaders{CanonicalJsonTypeKind::structure, "NetworkHeadersWire", nullptr, nullptr, nullptr, kHeadersFields, 1};
inline constexpr CanonicalJsonTypeDescriptor kOptionalHeaders{CanonicalJsonTypeKind::optional, "optional_headers", &kHeaders};
inline constexpr CanonicalJsonTypeDescriptor kStringArray{CanonicalJsonTypeKind::array, "string_array", &ofsl::ofstd::kCanonicalJsonStringDescriptor};
inline constexpr CanonicalJsonFieldDescriptor kProviderFields[] = {
    {"mode", &kProvider}, {"name", &ofsl::ofstd::kCanonicalJsonStringDescriptor}, {"version", &kOptionalString},
    {"capabilities", &kStringArray}, {"limitations", &kStringArray}, {"transportSemantics", &kOptionalTransport},
};
inline constexpr CanonicalJsonTypeDescriptor kProviderIdentity{CanonicalJsonTypeKind::structure, "NetworkProviderIdentityWire", nullptr, nullptr, nullptr, kProviderFields, 6};
inline constexpr CanonicalJsonFieldDescriptor kAddressFields[] = {
    {"family", &kFamily}, {"value", &ofsl::ofstd::kCanonicalJsonStringDescriptor}, {"scopeId", &kOptionalU32},
};
inline constexpr CanonicalJsonTypeDescriptor kAddress{CanonicalJsonTypeKind::structure, "IPAddressWire", nullptr, nullptr, nullptr, kAddressFields, 3};
inline constexpr CanonicalJsonFieldDescriptor kEndpointFields[] = {{"address", &kAddress}, {"port", &ofsl::ofstd::kCanonicalJsonUInt32Descriptor}};
inline constexpr CanonicalJsonTypeDescriptor kEndpoint{CanonicalJsonTypeKind::structure, "IPEndpointWire", nullptr, nullptr, nullptr, kEndpointFields, 2};
inline constexpr CanonicalJsonFieldDescriptor kTlsFields[] = {
    {"mode", &kTlsMode}, {"certificateRef", &kOptionalString}, {"privateKeyRef", &kOptionalString},
};
inline constexpr CanonicalJsonTypeDescriptor kTls{CanonicalJsonTypeKind::structure, "ServerTLSOptions", nullptr, nullptr, nullptr, kTlsFields, 3};
inline constexpr CanonicalJsonTypeDescriptor kOptionalTls{CanonicalJsonTypeKind::optional, "optional_tls", &kTls};
inline constexpr CanonicalJsonFieldDescriptor kLimitsFields[] = {
    {"maxSessions", &kOptionalU32}, {"maxFrameBytes", &kOptionalU64}, {"idleTimeoutMs", &kOptionalU32}, {"acceptTimeoutMs", &kOptionalU32},
};
inline constexpr CanonicalJsonTypeDescriptor kLimits{CanonicalJsonTypeKind::structure, "NetworkServerLimits", nullptr, nullptr, nullptr, kLimitsFields, 4};
inline constexpr CanonicalJsonTypeDescriptor kOptionalLimits{CanonicalJsonTypeKind::optional, "optional_limits", &kLimits};
inline constexpr CanonicalJsonFieldDescriptor kListenFields[] = {
    {"protocol", &kProtocol}, {"endpoint", &kEndpoint}, {"placement", &kOptionalPlacement},
    {"tls", &kOptionalTls}, {"provider", &kOptionalProvider}, {"limits", &kOptionalLimits},
};
inline constexpr CanonicalJsonTypeDescriptor kListen{CanonicalJsonTypeKind::structure, "NetworkListenOptions", nullptr, nullptr, nullptr, kListenFields, 6};
inline constexpr CanonicalJsonFieldDescriptor kOperationFields[] = {{"timeoutMs", &kOptionalU32}, {"provider", &kOptionalProvider}};
inline constexpr CanonicalJsonTypeDescriptor kOperation{CanonicalJsonTypeKind::structure, "NetworkOperationOptionsWire", nullptr, nullptr, nullptr, kOperationFields, 2};
inline constexpr CanonicalJsonTypeDescriptor kOptionalOperation{CanonicalJsonTypeKind::optional, "optional_operation", &kOperation};
inline constexpr CanonicalJsonFieldDescriptor kReadFields[] = {{"maxBytes", &ofsl::ofstd::kCanonicalJsonUInt32Descriptor}, {"timeoutMs", &kOptionalU32}};
inline constexpr CanonicalJsonTypeDescriptor kRead{CanonicalJsonTypeKind::structure, "NetworkServerReadOptions", nullptr, nullptr, nullptr, kReadFields, 2};
inline constexpr CanonicalJsonTypeDescriptor kOptionalRead{CanonicalJsonTypeKind::optional, "optional_read", &kRead};
inline constexpr CanonicalJsonFieldDescriptor kMessageFields[] = {{"kind", &ofsl::ofstd::kCanonicalJsonStringDescriptor}};
inline constexpr CanonicalJsonTypeDescriptor kMessage{CanonicalJsonTypeKind::structure, "NetworkMessageWire", nullptr, nullptr, nullptr, kMessageFields, 1};
inline constexpr CanonicalJsonFieldDescriptor kFrameDiscriminatorFields[] = {{"kind", &ofsl::ofstd::kCanonicalJsonStringDescriptor}};
inline constexpr CanonicalJsonTypeDescriptor kFrameDiscriminator{CanonicalJsonTypeKind::structure, "NetworkServerFrameDiscriminator", nullptr, nullptr, nullptr, kFrameDiscriminatorFields, 1};
inline constexpr CanonicalJsonFieldDescriptor kFrameWebSocketDiscriminatorFields[] = {
    {"kind", &ofsl::ofstd::kCanonicalJsonStringDescriptor}, {"message", &kMessage},
};
inline constexpr CanonicalJsonTypeDescriptor kFrameWebSocketDiscriminator{CanonicalJsonTypeKind::structure, "NetworkServerFrameWebSocketDiscriminator", nullptr, nullptr, nullptr, kFrameWebSocketDiscriminatorFields, 2};
inline constexpr CanonicalJsonFieldDescriptor kFrameTcpFields[] = {
    {"end", &ofsl::ofstd::kCanonicalJsonBoolDescriptor}, {"kind", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kFrameTcp{CanonicalJsonTypeKind::structure, "NetworkTCPFrameWire", nullptr, nullptr, nullptr, kFrameTcpFields, 2};
inline constexpr CanonicalJsonFieldDescriptor kFrameHttpRequestFields[] = {
    {"end", &ofsl::ofstd::kCanonicalJsonBoolDescriptor}, {"headers", &kHeaders}, {"kind", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"method", &ofsl::ofstd::kCanonicalJsonStringDescriptor}, {"requestId", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"target", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kFrameHttpRequest{CanonicalJsonTypeKind::structure, "NetworkHTTPRequestFrameWire", nullptr, nullptr, nullptr, kFrameHttpRequestFields, 6};
inline constexpr CanonicalJsonFieldDescriptor kFrameHttpResponseFields[] = {
    {"end", &ofsl::ofstd::kCanonicalJsonBoolDescriptor}, {"headers", &kHeaders}, {"kind", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"requestId", &ofsl::ofstd::kCanonicalJsonStringDescriptor}, {"status", &ofsl::ofstd::kCanonicalJsonUInt32Descriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kFrameHttpResponse{CanonicalJsonTypeKind::structure, "NetworkHTTPResponseFrameWire", nullptr, nullptr, nullptr, kFrameHttpResponseFields, 5};
inline constexpr CanonicalJsonFieldDescriptor kMessageTextFields[] = {{"kind", &ofsl::ofstd::kCanonicalJsonStringDescriptor}};
inline constexpr CanonicalJsonTypeDescriptor kMessageText{CanonicalJsonTypeKind::structure, "NetworkTextMessageWire", nullptr, nullptr, nullptr, kMessageTextFields, 1};
inline constexpr CanonicalJsonFieldDescriptor kMessageBinaryFields[] = {{"kind", &ofsl::ofstd::kCanonicalJsonStringDescriptor}};
inline constexpr CanonicalJsonTypeDescriptor kMessageBinary{CanonicalJsonTypeKind::structure, "NetworkBinaryMessageWire", nullptr, nullptr, nullptr, kMessageBinaryFields, 1};
inline constexpr CanonicalJsonFieldDescriptor kFrameWebSocketTextFields[] = {
    {"kind", &ofsl::ofstd::kCanonicalJsonStringDescriptor}, {"message", &kMessageText},
};
inline constexpr CanonicalJsonTypeDescriptor kFrameWebSocketText{CanonicalJsonTypeKind::structure, "NetworkWebSocketTextFrameWire", nullptr, nullptr, nullptr, kFrameWebSocketTextFields, 2};
inline constexpr CanonicalJsonFieldDescriptor kFrameWebSocketBinaryFields[] = {
    {"kind", &ofsl::ofstd::kCanonicalJsonStringDescriptor}, {"message", &kMessageBinary},
};
inline constexpr CanonicalJsonTypeDescriptor kFrameWebSocketBinary{CanonicalJsonTypeKind::structure, "NetworkWebSocketBinaryFrameWire", nullptr, nullptr, nullptr, kFrameWebSocketBinaryFields, 2};
inline constexpr CanonicalJsonFieldDescriptor kListenerInfoFields[] = {
    {"protocol", &kProtocol}, {"endpoint", &kEndpoint}, {"requestedPlacement", &kPlacement},
    {"actualPlacement", &kPlacement}, {"provider", &kProviderIdentity}, {"state", &kListenerState},
};
inline constexpr CanonicalJsonTypeDescriptor kListenerInfo{CanonicalJsonTypeKind::structure, "NetworkListenerInfo", nullptr, nullptr, nullptr, kListenerInfoFields, 6};
inline constexpr CanonicalJsonFieldDescriptor kSessionInfoFields[] = {
    {"protocol", &kProtocol}, {"peer", &kEndpoint}, {"local", &kEndpoint}, {"placement", &kPlacement},
    {"provider", &kProviderIdentity}, {"state", &kSessionState},
};
inline constexpr CanonicalJsonTypeDescriptor kSessionInfo{CanonicalJsonTypeKind::structure, "NetworkSessionInfo", nullptr, nullptr, nullptr, kSessionInfoFields, 6};

[[nodiscard]] ByteStorage carrier(const std::uint8_t* data, std::uint64_t length) {
  if (length > 64ULL * 1024ULL * 1024ULL || length > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) throw network::pal::NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "Server raw carrier 过大");
  if (length == 0) return {};
  return {data, data + static_cast<std::size_t>(length)};
}
template <typename T>
[[nodiscard]] T requiredUnsigned(const CanonicalJsonValue& value) {
  if (value.kind != CanonicalJsonValue::Kind::unsigned_integer
      || value.unsignedValue > static_cast<std::uint64_t>(std::numeric_limits<T>::max())) {
    throw std::invalid_argument("Server canonical integer 越界");
  }
  return static_cast<T>(value.unsignedValue);
}
template <typename T>
[[nodiscard]] std::optional<T> optionalUnsigned(const CanonicalJsonValue& value) {
  if (value.kind == CanonicalJsonValue::Kind::null_value) return std::nullopt;
  return requiredUnsigned<T>(value);
}
template <typename T>
[[nodiscard]] std::optional<T> optionalEnum(const CanonicalJsonValue& value) {
  if (value.kind == CanonicalJsonValue::Kind::null_value) return std::nullopt;
  return static_cast<T>(value.signedValue);
}
[[nodiscard]] NetworkHeadersWire lowerHeaders(const CanonicalJsonValue& value) {
  NetworkHeadersWire result;
  for (const auto& item : ofsl::ofstd::canonicalJsonMember(value, "entries").elements) result.entries.push_back({ofsl::ofstd::canonicalJsonMember(item, "name").stringValue, ofsl::ofstd::canonicalJsonMember(item, "value").stringValue});
  return result;
}
[[nodiscard]] IPAddressWire lowerAddress(const CanonicalJsonValue& value) {
  return {static_cast<IPFamilyWire>(ofsl::ofstd::canonicalJsonMember(value, "family").signedValue),
          ofsl::ofstd::canonicalJsonMember(value, "value").stringValue,
          optionalUnsigned<std::uint32_t>(ofsl::ofstd::canonicalJsonMember(value, "scopeId"))};
}
[[nodiscard]] IPEndpointWire lowerEndpoint(const CanonicalJsonValue& value) {
  return {lowerAddress(ofsl::ofstd::canonicalJsonMember(value, "address")),
          optionalUnsigned<std::uint16_t>(ofsl::ofstd::canonicalJsonMember(value, "port")).value_or(0)};
}
[[nodiscard]] NetworkOperationOptionsWire lowerOperation(const CanonicalJsonValue& value) {
  return {optionalUnsigned<std::uint32_t>(ofsl::ofstd::canonicalJsonMember(value, "timeoutMs")).value_or(30000U),
          optionalEnum<network::pal::NetworkProviderMode>(ofsl::ofstd::canonicalJsonMember(value, "provider")).value_or(network::pal::NetworkProviderMode::Auto)};
}
[[nodiscard]] NetworkOperationOptionsWire decodeOperation(const std::uint8_t* data, std::uint64_t length) {
  if (length == 0) return {};
  const auto value = ofsl::ofstd::decodeCanonicalJsonValue(carrier(data, length), kOptionalOperation);
  return value.kind == CanonicalJsonValue::Kind::null_value ? NetworkOperationOptionsWire{} : lowerOperation(value);
}
[[nodiscard]] NetworkServerReadOptions lowerRead(const CanonicalJsonValue& value) {
  return {static_cast<std::uint32_t>(ofsl::ofstd::canonicalJsonMember(value, "maxBytes").unsignedValue),
          optionalUnsigned<std::uint32_t>(ofsl::ofstd::canonicalJsonMember(value, "timeoutMs")).value_or(30000U)};
}
[[nodiscard]] NetworkServerReadOptions decodeRead(const std::uint8_t* data, std::uint64_t length) {
  if (length == 0) return {};
  const auto value = ofsl::ofstd::decodeCanonicalJsonValue(carrier(data, length), kOptionalRead);
  return value.kind == CanonicalJsonValue::Kind::null_value ? NetworkServerReadOptions{} : lowerRead(value);
}
#include "network_server_unified_lowerings.inc"
[[nodiscard]] NetworkListenOptions lowerListen(const CanonicalJsonValue& value) {
  NetworkListenOptions result;
  result.protocol = static_cast<NetworkServerProtocolWire>(ofsl::ofstd::canonicalJsonMember(value, "protocol").signedValue);
  result.endpoint = lowerEndpoint(ofsl::ofstd::canonicalJsonMember(value, "endpoint"));
  result.placement = optionalEnum<NetworkServerPlacementWire>(ofsl::ofstd::canonicalJsonMember(value, "placement")).value_or(NetworkServerPlacementWire::Auto);
  const auto& tls = ofsl::ofstd::canonicalJsonMember(value, "tls");
  if (tls.kind != CanonicalJsonValue::Kind::null_value) {
    result.tls.mode = static_cast<ServerTLSModeWire>(ofsl::ofstd::canonicalJsonMember(tls, "mode").signedValue);
    result.tls.certificateRef = [&] { const auto& item = ofsl::ofstd::canonicalJsonMember(tls, "certificateRef"); return item.kind == CanonicalJsonValue::Kind::null_value ? std::optional<std::string>{} : std::optional<std::string>{item.stringValue}; }();
    result.tls.privateKeyRef = [&] { const auto& item = ofsl::ofstd::canonicalJsonMember(tls, "privateKeyRef"); return item.kind == CanonicalJsonValue::Kind::null_value ? std::optional<std::string>{} : std::optional<std::string>{item.stringValue}; }();
  }
  result.provider = optionalEnum<network::pal::NetworkProviderMode>(ofsl::ofstd::canonicalJsonMember(value, "provider")).value_or(network::pal::NetworkProviderMode::Auto);
  const auto& limits = ofsl::ofstd::canonicalJsonMember(value, "limits");
  if (limits.kind != CanonicalJsonValue::Kind::null_value) {
    result.limits.maxSessions = optionalUnsigned<std::uint32_t>(ofsl::ofstd::canonicalJsonMember(limits, "maxSessions")).value_or(1024U);
    result.limits.maxFrameBytes = optionalUnsigned<std::uint64_t>(ofsl::ofstd::canonicalJsonMember(limits, "maxFrameBytes")).value_or(16777216ULL);
    result.limits.idleTimeoutMs = optionalUnsigned<std::uint32_t>(ofsl::ofstd::canonicalJsonMember(limits, "idleTimeoutMs")).value_or(300000U);
    result.limits.acceptTimeoutMs = optionalUnsigned<std::uint32_t>(ofsl::ofstd::canonicalJsonMember(limits, "acceptTimeoutMs")).value_or(30000U);
  }
  lowerServerV217ListenExtensions(value, result);
  return result;
}
[[nodiscard]] NetworkListenOptions decodeListen(const std::uint8_t* data, std::uint64_t length) {
  if (length == 0) throw std::invalid_argument("Server listen options 不能为空");
  return lowerListen(ofsl::ofstd::decodeCanonicalJsonValue(carrier(data, length), kListen));
}
[[nodiscard]] NetworkServerFrameWire lowerFrame(const CanonicalJsonValue& value, const std::uint8_t* payload, std::uint64_t payloadLength) {
  const auto& kind = ofsl::ofstd::canonicalJsonMember(value, "kind").stringValue;
  const auto bytes = std::span<const std::byte>(reinterpret_cast<const std::byte*>(payload), static_cast<std::size_t>(payloadLength));
  if (kind == "tcp") return NetworkTCPFrameWire{NetworkBytesWire(bytes.begin(), bytes.end()), ofsl::ofstd::canonicalJsonMember(value, "end").booleanValue};
  if (kind == "http_request") return NetworkHTTPRequestFrameWire{
      ofsl::ofstd::canonicalJsonMember(value, "requestId").stringValue,
      ofsl::ofstd::canonicalJsonMember(value, "method").stringValue,
      ofsl::ofstd::canonicalJsonMember(value, "target").stringValue,
      lowerHeaders(ofsl::ofstd::canonicalJsonMember(value, "headers")),
      NetworkBytesWire(bytes.begin(), bytes.end()),
      ofsl::ofstd::canonicalJsonMember(value, "end").booleanValue};
  if (kind == "http_response") return NetworkHTTPResponseFrameWire{
      ofsl::ofstd::canonicalJsonMember(value, "requestId").stringValue,
      requiredUnsigned<std::uint16_t>(ofsl::ofstd::canonicalJsonMember(value, "status")),
      lowerHeaders(ofsl::ofstd::canonicalJsonMember(value, "headers")),
      NetworkBytesWire(bytes.begin(), bytes.end()),
      ofsl::ofstd::canonicalJsonMember(value, "end").booleanValue};
  if (kind == "websocket") {
    const auto& message = ofsl::ofstd::canonicalJsonMember(value, "message");
    const auto& messageKind = ofsl::ofstd::canonicalJsonMember(message, "kind").stringValue;
    if (messageKind == "text") return NetworkWebSocketFrameWire{NetworkTextMessageWire{std::string(reinterpret_cast<const char*>(payload), static_cast<std::size_t>(payloadLength))}};
    if (messageKind == "binary") return NetworkWebSocketFrameWire{NetworkBinaryMessageWire{NetworkBytesWire(bytes.begin(), bytes.end())}};
  }
  throw std::invalid_argument("Server frame kind 非法");
}
[[nodiscard]] CanonicalJsonValue decodeFrameMetadata(const ByteStorage& value) {
  const auto discriminator = ofsl::ofstd::decodeCanonicalJsonValue(value, kFrameDiscriminator);
  const auto& kind = ofsl::ofstd::canonicalJsonMember(discriminator, "kind").stringValue;
  if (kind == "tcp") return ofsl::ofstd::decodeCanonicalJsonValue(value, kFrameTcp);
  if (kind == "http_request") return ofsl::ofstd::decodeCanonicalJsonValue(value, kFrameHttpRequest);
  if (kind == "http_response") return ofsl::ofstd::decodeCanonicalJsonValue(value, kFrameHttpResponse);
  if (kind == "websocket") {
    const auto websocketDiscriminator =
        ofsl::ofstd::decodeCanonicalJsonValue(value, kFrameWebSocketDiscriminator);
    const auto& message = ofsl::ofstd::canonicalJsonMember(websocketDiscriminator, "message");
    const auto& messageKind = ofsl::ofstd::canonicalJsonMember(message, "kind").stringValue;
    if (messageKind == "text") return ofsl::ofstd::decodeCanonicalJsonValue(value, kFrameWebSocketText);
    if (messageKind == "binary") return ofsl::ofstd::decodeCanonicalJsonValue(value, kFrameWebSocketBinary);
  }
  throw std::invalid_argument("Server frame kind 非法");
}
[[nodiscard]] CanonicalJsonValue strings(const std::vector<std::string>& values) {
  std::vector<CanonicalJsonValue> result;
  for (const auto& value : values) result.push_back(CanonicalJsonValue::string(value));
  return CanonicalJsonValue::array(std::move(result));
}
[[nodiscard]] CanonicalJsonValue raiseProvider(const NetworkProviderIdentityWire& value) {
  return CanonicalJsonValue::object({{"capabilities", strings(value.capabilities)}, {"limitations", strings(value.limitations)}, {"mode", CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(value.mode))}, {"name", CanonicalJsonValue::string(value.name)}, {"transportSemantics", value.transportSemantics ? CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(*value.transportSemantics)) : CanonicalJsonValue{}}, {"version", value.version ? CanonicalJsonValue::string(*value.version) : CanonicalJsonValue{}}});
}
[[nodiscard]] CanonicalJsonValue raiseAddress(const IPAddressWire& value) {
  return CanonicalJsonValue::object({{"family", CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(value.family))}, {"scopeId", value.scopeId ? CanonicalJsonValue::unsignedInteger(*value.scopeId) : CanonicalJsonValue{}}, {"value", CanonicalJsonValue::string(value.value)}});
}
[[nodiscard]] CanonicalJsonValue raiseEndpoint(const IPEndpointWire& value) {
  return CanonicalJsonValue::object({{"address", raiseAddress(value.address)}, {"port", CanonicalJsonValue::unsignedInteger(value.port)}});
}
[[nodiscard]] ByteStorage encodeListenerInfo(const NetworkListenerInfo& value) {
  return ofsl::ofstd::encodeCanonicalJsonValue(CanonicalJsonValue::object({{"actualPlacement", CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(value.actualPlacement))}, {"endpoint", raiseEndpoint(value.endpoint)}, {"protocol", CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(value.protocol))}, {"provider", raiseProvider(value.provider)}, {"requestedPlacement", CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(value.requestedPlacement))}, {"state", CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(value.state))}}), kListenerInfo);
}
[[nodiscard]] ByteStorage encodeSessionInfo(const NetworkSessionInfo& value) {
  return ofsl::ofstd::encodeCanonicalJsonValue(CanonicalJsonValue::object({{"local", raiseEndpoint(value.local)}, {"peer", raiseEndpoint(value.peer)}, {"placement", CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(value.placement))}, {"protocol", CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(value.protocol))}, {"provider", raiseProvider(value.provider)}, {"state", CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(value.state))}}), kSessionInfo);
}
[[nodiscard]] CanonicalJsonValue raiseHeaders(const NetworkHeadersWire& value);
[[nodiscard]] ByteStorage encodeFrame(const NetworkServerFrameWire& value) {
  CanonicalJsonValue metadata;
  if (const auto* tcp = std::get_if<NetworkTCPFrameWire>(&value)) metadata = CanonicalJsonValue::object({{"end", CanonicalJsonValue::boolean(tcp->end)}, {"kind", CanonicalJsonValue::string("tcp")}});
  else if (const auto* request = std::get_if<NetworkHTTPRequestFrameWire>(&value)) metadata = CanonicalJsonValue::object({{"end", CanonicalJsonValue::boolean(request->end)}, {"headers", raiseHeaders(request->headers)}, {"kind", CanonicalJsonValue::string("http_request")}, {"method", CanonicalJsonValue::string(request->method)}, {"requestId", CanonicalJsonValue::string(request->requestId)}, {"target", CanonicalJsonValue::string(request->target)}});
  else if (const auto* response = std::get_if<NetworkHTTPResponseFrameWire>(&value)) metadata = CanonicalJsonValue::object({{"end", CanonicalJsonValue::boolean(response->end)}, {"headers", raiseHeaders(response->headers)}, {"kind", CanonicalJsonValue::string("http_response")}, {"requestId", CanonicalJsonValue::string(response->requestId)}, {"status", CanonicalJsonValue::unsignedInteger(response->status)}});
  else {
    const auto& socket = std::get<NetworkWebSocketFrameWire>(value).message;
    metadata = CanonicalJsonValue::object({{"kind", CanonicalJsonValue::string("websocket")}, {"message", CanonicalJsonValue::object({{"kind", CanonicalJsonValue::string(std::holds_alternative<NetworkTextMessageWire>(socket) ? "text" : "binary")}})}});
  }
  if (std::holds_alternative<NetworkTCPFrameWire>(value)) return ofsl::ofstd::encodeCanonicalJsonValue(metadata, kFrameTcp);
  if (std::holds_alternative<NetworkHTTPRequestFrameWire>(value)) return ofsl::ofstd::encodeCanonicalJsonValue(metadata, kFrameHttpRequest);
  if (std::holds_alternative<NetworkHTTPResponseFrameWire>(value)) return ofsl::ofstd::encodeCanonicalJsonValue(metadata, kFrameHttpResponse);
  const auto& socket = std::get<NetworkWebSocketFrameWire>(value).message;
  return ofsl::ofstd::encodeCanonicalJsonValue(metadata,
      std::holds_alternative<NetworkTextMessageWire>(socket) ? kFrameWebSocketText : kFrameWebSocketBinary);
}
[[nodiscard]] std::span<const std::byte> framePayload(const NetworkServerFrameWire& value) {
  if (const auto* tcp = std::get_if<NetworkTCPFrameWire>(&value)) return tcp->data;
  if (const auto* request = std::get_if<NetworkHTTPRequestFrameWire>(&value)) return request->data;
  if (const auto* response = std::get_if<NetworkHTTPResponseFrameWire>(&value)) return response->data;
  const auto& message = std::get<NetworkWebSocketFrameWire>(value).message;
  if (const auto* text = std::get_if<NetworkTextMessageWire>(&message)) return {reinterpret_cast<const std::byte*>(text->text.data()), text->text.size()};
  return std::get<NetworkBinaryMessageWire>(message).data;
}
[[nodiscard]] CanonicalJsonValue raiseHeaders(const NetworkHeadersWire& value) {
  std::vector<CanonicalJsonValue> result;
  for (const auto& header : value.entries) result.push_back(CanonicalJsonValue::object({{"name", CanonicalJsonValue::string(header.name)}, {"value", CanonicalJsonValue::string(header.value)}}));
  return CanonicalJsonValue::object({{"entries", CanonicalJsonValue::array(std::move(result))}});
}
[[nodiscard]] ofsn_status_t copy(std::span<const std::byte> value, std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept {
  if (length == nullptr) return OFSN_ERR_NULL_PTR;
  *length = static_cast<std::uint64_t>(value.size());
  if (capacity < *length || (output == nullptr && *length != 0)) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (!value.empty()) std::memcpy(output, value.data(), value.size());
  return OFSN_OK;
}
template <typename F> ofsn_status_t translate(F&& function) noexcept {
  try { function(); return OFSN_OK; }
  catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (const std::invalid_argument&) { return OFSN_ERR_INVALID_ARG; }
  catch (const network::pal::NetworkProviderError& error) { return error.status(); }
  catch (...) { return OFSN_ERR_INTERNAL; }
}
[[nodiscard]] std::optional<std::uint16_t> closeCode(const std::uint8_t* data, std::uint64_t length) {
  if (length == 0) return std::nullopt;
  const auto value = ofsl::ofstd::decodeCanonicalJsonValue(carrier(data, length), kOptionalU32);
  return optionalUnsigned<std::uint16_t>(value);
}
[[nodiscard]] std::string decodeCloseReason(const std::uint8_t* data, std::uint64_t length) {
  if (length == 0) return {};
  const auto value = ofsl::ofstd::decodeCanonicalJsonValue(carrier(data, length), kOptionalString);
  return value.kind == CanonicalJsonValue::Kind::null_value ? std::string{} : value.stringValue;
}
}  // namespace

ofsn_status_t listen(const ofsn_context_t* auth, const std::uint8_t* options, std::uint64_t optionsLength, ofsn_server_listener_t** outHandle) noexcept {
  if (outHandle == nullptr) return OFSN_ERR_NULL_PTR; *outHandle = nullptr;
  if (options == nullptr && optionsLength != 0) return OFSN_ERR_NULL_PTR;
  return translate([&] {
    auto value = ServerCore{}.listen(auth, decodeListen(options, optionsLength));
    *outHandle = handle_registry::allocateListenerHandle(std::shared_ptr<NetworkListenerCore>(std::move(value)));
  });
}
ofsn_status_t accept(const ofsn_context_t* auth, ofsn_server_listener_t* listener, const std::uint8_t* options, std::uint64_t optionsLength, ofsn_server_session_t** outHandle) noexcept {
  if (listener == nullptr || outHandle == nullptr) return OFSN_ERR_NULL_PTR; *outHandle = nullptr;
  if (options == nullptr && optionsLength != 0) return OFSN_ERR_NULL_PTR;
  return translate([&] {
    const auto entry = handle_registry::borrowListenerHandle(listener);
    if (!entry || !entry->value) throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server listener 已释放");
    auto value = entry->value->accept(auth, decodeOperation(options, optionsLength));
    *outHandle = handle_registry::allocateSessionHandle(std::shared_ptr<NetworkSessionCore>(std::move(value)));
  });
}
ofsn_status_t listenerInfo(const ofsn_context_t* auth, ofsn_server_listener_t* listener, std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept {
  if (listener == nullptr || length == nullptr) return OFSN_ERR_NULL_PTR; *length = 0;
  return translate([&] { const auto entry = handle_registry::borrowListenerHandle(listener); if (!entry || !entry->value) throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server listener 已释放"); const auto encoded = encodeListenerInfo(entry->value->info(auth)); if (auto status = copy({reinterpret_cast<const std::byte*>(encoded.data()), encoded.size()}, output, capacity, length); status != OFSN_OK) throw network::pal::NetworkProviderError(status, "Server listener info 输出不足"); });
}
ofsn_status_t read(const ofsn_context_t* auth, ofsn_server_session_t* session, const std::uint8_t* options, std::uint64_t optionsLength, std::uint8_t* outFrameInfo, std::uint64_t outFrameInfoCapacity, std::uint64_t* outFrameInfoLength, std::uint8_t* outPayload, std::uint64_t outPayloadCapacity, std::uint64_t* outPayloadLength) noexcept {
  if (session == nullptr || outFrameInfoLength == nullptr || outPayloadLength == nullptr) return OFSN_ERR_NULL_PTR; *outFrameInfoLength = 0; *outPayloadLength = 0;
  if (options == nullptr && optionsLength != 0) return OFSN_ERR_NULL_PTR;
  return translate([&] { const auto core = handle_registry::borrowSessionHandle(session); if (!core) throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server session 已释放"); const auto frame = core->read(auth, decodeRead(options, optionsLength)); const auto metadata = encodeFrame(frame); if (auto status = copy({reinterpret_cast<const std::byte*>(metadata.data()), metadata.size()}, outFrameInfo, outFrameInfoCapacity, outFrameInfoLength); status != OFSN_OK) throw network::pal::NetworkProviderError(status, "Server frame metadata 输出不足"); if (auto status = copy(framePayload(frame), outPayload, outPayloadCapacity, outPayloadLength); status != OFSN_OK) throw network::pal::NetworkProviderError(status, "Server frame payload 输出不足"); });
}
ofsn_status_t write(const ofsn_context_t* auth, ofsn_server_session_t* session, const std::uint8_t* frameInfo, std::uint64_t frameInfoLength, const std::uint8_t* payload, std::uint64_t payloadLength, const std::uint8_t* options, std::uint64_t optionsLength) noexcept {
  if (session == nullptr) return OFSN_ERR_NULL_PTR;
  if ((frameInfo == nullptr && frameInfoLength != 0) || (payload == nullptr && payloadLength != 0) || (options == nullptr && optionsLength != 0)) return OFSN_ERR_NULL_PTR;
  return translate([&] { const auto core = handle_registry::borrowSessionHandle(session); if (!core || frameInfoLength == 0) throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server frame metadata 不可用"); const auto metadataBytes = carrier(frameInfo, frameInfoLength); const auto metadata = decodeFrameMetadata(metadataBytes); core->write(auth, lowerFrame(metadata, payload, payloadLength), decodeOperation(options, optionsLength)); });
}
ofsn_status_t sessionInfo(const ofsn_context_t* auth, ofsn_server_session_t* session, std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept {
  if (session == nullptr || length == nullptr) return OFSN_ERR_NULL_PTR; *length = 0;
  return translate([&] { const auto core = handle_registry::borrowSessionHandle(session); if (!core) throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server session 已释放"); const auto encoded = encodeSessionInfo(core->info(auth)); if (auto status = copy({reinterpret_cast<const std::byte*>(encoded.data()), encoded.size()}, output, capacity, length); status != OFSN_OK) throw network::pal::NetworkProviderError(status, "Server session info 输出不足"); });
}
ofsn_status_t close(const ofsn_context_t* auth, ofsn_server_session_t* session, const std::uint8_t* code, std::uint64_t codeLength, const std::uint8_t* reason, std::uint64_t reasonLength) noexcept {
  if (session == nullptr) return OFSN_ERR_NULL_PTR;
  if ((code == nullptr && codeLength != 0) || (reason == nullptr && reasonLength != 0)) return OFSN_ERR_NULL_PTR;
  return translate([&] { const auto core = handle_registry::borrowSessionHandle(session); if (!core) throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server session 已释放"); core->close(auth, closeCode(code, codeLength), decodeCloseReason(reason, reasonLength)); });
}
ofsn_status_t listenerDispose(ofsn_server_listener_t* listener) noexcept { if (listener == nullptr) return OFSN_ERR_NULL_PTR; std::shared_ptr<handle_registry::ListenerHandleEntry> released; if (!handle_registry::releaseListenerHandle(listener, &released)) return OFSN_ERR_NOT_INITIALIZED; if (released && released->value) released->value->dispose(); return OFSN_OK; }
ofsn_status_t sessionDispose(ofsn_server_session_t* session) noexcept { if (session == nullptr) return OFSN_ERR_NULL_PTR; std::shared_ptr<NetworkSessionCore> released; if (!handle_registry::releaseSessionHandle(session, &released)) return OFSN_ERR_NOT_INITIALIZED; if (released) released->dispose(); return OFSN_OK; }
ofsn_status_t drain(const ofsn_context_t* context, ofsn_server_listener_t* listener, const std::uint8_t* timeout_ms, std::uint64_t timeout_ms_len) noexcept {
  if (listener == nullptr) return OFSN_ERR_NULL_PTR;
  if (timeout_ms == nullptr && timeout_ms_len != 0) return OFSN_ERR_NULL_PTR;
  return translate([&] {
    const auto entry = handle_registry::borrowListenerHandle(listener);
    if (!entry || !entry->value) throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server listener 已释放");
    std::optional<std::uint32_t> timeout;
    if (timeout_ms_len != 0) {
      const auto decoded = ofsl::ofstd::decodeCanonicalJsonValue(carrier(timeout_ms, timeout_ms_len), kOptionalU32);
      timeout = optionalUnsigned<std::uint32_t>(decoded);
    }
    entry->value->drain(context, timeout);
  });
}
}  // namespace ofsl::network_server
#include "network_server_requests.inc"
