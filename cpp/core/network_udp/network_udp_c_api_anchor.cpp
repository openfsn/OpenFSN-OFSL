// @aiep ofsl-network-v2-2-core-transport-plan#feature/network-udp-unit
#include "network_udp_core.h"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_security_limits.h"
#include "../ofstd/ofstd_canonical_json.h"

#include <cstring>
#include <limits>
#include <mutex>
#include <new>
#include <stdexcept>
#include <utility>

namespace ofsl::network_udp {
namespace {

using UdpSocketTable = runtime::l0::GenerationalHandleTable<std::shared_ptr<UDPSocketCore>, 16U>;

std::mutex& udpHandleMutex() noexcept {
  static std::mutex m;
  return m;
}

UdpSocketTable& udpHandleTable() noexcept {
  static UdpSocketTable table(
      runtime::l0::resolveHandleLimit(runtime::l0::HandleLimitProfile::OsIoDefault),
      UdpSocketTable::maxPlatformPointerGeneration());
  return table;
}

[[nodiscard]] ofsn_udp_socket_t* allocateUdpHandle(std::shared_ptr<UDPSocketCore> core) {
  std::lock_guard lock(udpHandleMutex());
  const std::uint64_t id = udpHandleTable().allocate(std::move(core));
  if (id == 0U) {
    throw network::pal::NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "UDP socket 句柄超过实例限额");
  }
  return reinterpret_cast<ofsn_udp_socket_t*>(static_cast<std::uintptr_t>(id));
}

[[nodiscard]] std::shared_ptr<UDPSocketCore> borrowUdpHandle(ofsn_udp_socket_t* handle) noexcept {
  const auto id = static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
  if (id == 0U) return {};
  std::lock_guard lock(udpHandleMutex());
  auto* slot = udpHandleTable().borrow(id);
  return slot != nullptr ? *slot : std::shared_ptr<UDPSocketCore>{};
}

[[nodiscard]] bool releaseUdpHandle(
    ofsn_udp_socket_t* handle,
    std::shared_ptr<UDPSocketCore>* outCore) noexcept {
  const auto id = static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
  if (id == 0U) return false;
  std::lock_guard lock(udpHandleMutex());
  return udpHandleTable().release(id, outCore);
}

using ofsl::ofstd::CanonicalJsonFieldDescriptor;
using ofsl::ofstd::CanonicalJsonTypeDescriptor;
using ofsl::ofstd::CanonicalJsonTypeKind;
using ofsl::ofstd::CanonicalJsonValue;

constexpr std::uint64_t kMaxJsonBytes = 1024ULL * 1024ULL;
constexpr std::uint64_t kMaxDatagramBytes = 65507ULL;
inline constexpr std::int64_t kIPFamilyValues[] = {1, 2};
inline constexpr CanonicalJsonTypeDescriptor kIPFamilyDescriptor{
    CanonicalJsonTypeKind::enumeration, "IPFamilyWire", nullptr, nullptr, nullptr,
    nullptr, 0, kIPFamilyValues, 2};
inline constexpr CanonicalJsonTypeDescriptor kOptionalScopeDescriptor{
    CanonicalJsonTypeKind::optional, "scopeId", &ofsl::ofstd::kCanonicalJsonUInt32Descriptor};
inline constexpr CanonicalJsonFieldDescriptor kIPAddressFields[] = {
    {"family", &kIPFamilyDescriptor},
    {"value", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"scopeId", &kOptionalScopeDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kIPAddressDescriptor{
    CanonicalJsonTypeKind::structure, "IPAddressWire", nullptr, nullptr, nullptr,
    kIPAddressFields, 3};
inline constexpr CanonicalJsonFieldDescriptor kEndpointFields[] = {
    {"address", &kIPAddressDescriptor},
    {"port", &ofsl::ofstd::kCanonicalJsonUInt32Descriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kEndpointDescriptor{
    CanonicalJsonTypeKind::structure, "IPEndpointWire", nullptr, nullptr, nullptr,
    kEndpointFields, 2};
inline constexpr std::int64_t kProviderModeValues[] = {1, 2, 3, 4, 5, 6, 7};
inline constexpr CanonicalJsonTypeDescriptor kProviderModeDescriptor{
    CanonicalJsonTypeKind::enumeration, "NetworkProviderModeWire", nullptr, nullptr, nullptr,
    nullptr, 0, kProviderModeValues, 7};
inline constexpr CanonicalJsonTypeDescriptor kOptionalProviderDescriptor{
    CanonicalJsonTypeKind::optional, "provider", &kProviderModeDescriptor};
inline constexpr CanonicalJsonTypeDescriptor kOptionalUInt32Descriptor{
    CanonicalJsonTypeKind::optional, "uint32", &ofsl::ofstd::kCanonicalJsonUInt32Descriptor};
inline constexpr CanonicalJsonTypeDescriptor kOptionalBoolDescriptor{
    CanonicalJsonTypeKind::optional, "bool", &ofsl::ofstd::kCanonicalJsonBoolDescriptor};
inline constexpr CanonicalJsonFieldDescriptor kOperationOptionsFields[] = {
    {"timeoutMs", &kOptionalUInt32Descriptor},
    {"provider", &kOptionalProviderDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kOperationOptionsDescriptor{
    CanonicalJsonTypeKind::structure, "NetworkOperationOptionsWire", nullptr, nullptr, nullptr,
    kOperationOptionsFields, 2};
inline constexpr CanonicalJsonTypeDescriptor kOptionalOperationOptionsDescriptor{
    CanonicalJsonTypeKind::optional, "OptionalNetworkOperationOptionsWire", &kOperationOptionsDescriptor};
inline constexpr CanonicalJsonFieldDescriptor kBindOptionsFields[] = {
    {"timeoutMs", &kOptionalUInt32Descriptor},
    {"provider", &kOptionalProviderDescriptor},
    {"reuseAddress", &kOptionalBoolDescriptor},
    {"broadcast", &kOptionalBoolDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kBindOptionsDescriptor{
    CanonicalJsonTypeKind::structure, "UDPBindOptions", nullptr, nullptr, nullptr,
    kBindOptionsFields, 4};
inline constexpr CanonicalJsonTypeDescriptor kOptionalBindOptionsDescriptor{
    CanonicalJsonTypeKind::optional, "OptionalUDPBindOptions", &kBindOptionsDescriptor};
inline constexpr std::int64_t kTransportValues[] = {1, 2, 3, 4};
inline constexpr CanonicalJsonTypeDescriptor kTransportDescriptor{
    CanonicalJsonTypeKind::enumeration, "NetworkTransportSemanticsWire", nullptr, nullptr, nullptr,
    nullptr, 0, kTransportValues, 4};
inline constexpr CanonicalJsonTypeDescriptor kOptionalTransportDescriptor{
    CanonicalJsonTypeKind::optional, "transportSemantics", &kTransportDescriptor};
inline constexpr CanonicalJsonTypeDescriptor kOptionalStringDescriptor{
    CanonicalJsonTypeKind::optional, "string", &ofsl::ofstd::kCanonicalJsonStringDescriptor};
inline constexpr CanonicalJsonTypeDescriptor kStringArrayDescriptor{
    CanonicalJsonTypeKind::array, "strings", &ofsl::ofstd::kCanonicalJsonStringDescriptor};
inline constexpr CanonicalJsonFieldDescriptor kProviderFields[] = {
    {"mode", &kProviderModeDescriptor},
    {"name", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"version", &kOptionalStringDescriptor},
    {"capabilities", &kStringArrayDescriptor},
    {"limitations", &kStringArrayDescriptor},
    {"transportSemantics", &kOptionalTransportDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kProviderDescriptor{
    CanonicalJsonTypeKind::structure, "NetworkProviderIdentityWire", nullptr, nullptr, nullptr,
    kProviderFields, 6};
inline constexpr std::int64_t kResourceStateValues[] = {1, 2, 3};
inline constexpr CanonicalJsonTypeDescriptor kResourceStateDescriptor{
    CanonicalJsonTypeKind::enumeration, "NetworkResourceStateWire", nullptr, nullptr, nullptr,
    nullptr, 0, kResourceStateValues, 3};
inline constexpr CanonicalJsonFieldDescriptor kSocketInfoFields[] = {
    {"local", &kEndpointDescriptor},
    {"provider", &kProviderDescriptor},
    {"state", &kResourceStateDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kSocketInfoDescriptor{
    CanonicalJsonTypeKind::structure, "UDPSocketInfo", nullptr, nullptr, nullptr,
    kSocketInfoFields, 3};
inline constexpr CanonicalJsonFieldDescriptor kDatagramMetadataFields[] = {
    {"peer", &kEndpointDescriptor},
    {"truncated", &ofsl::ofstd::kCanonicalJsonBoolDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kDatagramMetadataDescriptor{
    CanonicalJsonTypeKind::structure, "UDPDatagramWireMetadata", nullptr, nullptr, nullptr,
    kDatagramMetadataFields, 2};

[[nodiscard]] ofsl::ofstd::ByteStorage jsonCarrier(
    const std::uint8_t* input, std::uint64_t length) {
  if (length > kMaxJsonBytes
      || length > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    throw network::pal::NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "UDP JSON carrier 超过受管上限");
  }
  ofsl::ofstd::ByteStorage result;
  if (length != 0) result.assign(input, input + static_cast<std::size_t>(length));
  return result;
}

[[nodiscard]] IPEndpointWire decodeEndpoint(
    const std::uint8_t* input, std::uint64_t length) {
  const auto value = ofsl::ofstd::decodeCanonicalJsonValue(jsonCarrier(input, length), kEndpointDescriptor);
  const auto& address = ofsl::ofstd::canonicalJsonMember(value, "address");
  IPEndpointWire result;
  result.address.family = static_cast<IPFamilyWire>(
      ofsl::ofstd::canonicalJsonMember(address, "family").signedValue);
  result.address.value = ofsl::ofstd::canonicalJsonMember(address, "value").stringValue;
  const auto& scope = ofsl::ofstd::canonicalJsonMember(address, "scopeId");
  if (scope.kind != CanonicalJsonValue::Kind::null_value) {
    result.address.scopeId = static_cast<std::uint32_t>(scope.unsignedValue);
  }
  const auto port = ofsl::ofstd::canonicalJsonMember(value, "port").unsignedValue;
  if (port > std::numeric_limits<std::uint16_t>::max()) throw std::invalid_argument("UDP port 越界");
  result.port = static_cast<std::uint16_t>(port);
  return result;
}

void lowerOperationOptions(const CanonicalJsonValue& value, NetworkOperationOptions& result) {
  const auto& timeout = ofsl::ofstd::canonicalJsonMember(value, "timeoutMs");
  if (timeout.kind != CanonicalJsonValue::Kind::null_value) {
    result.timeoutMs = static_cast<std::uint32_t>(timeout.unsignedValue);
  }
  const auto& provider = ofsl::ofstd::canonicalJsonMember(value, "provider");
  if (provider.kind != CanonicalJsonValue::Kind::null_value) {
    result.provider = static_cast<NetworkProviderMode>(provider.signedValue);
  }
}

[[nodiscard]] NetworkOperationOptions decodeOperationOptions(
    const std::uint8_t* input, std::uint64_t length) {
  NetworkOperationOptions result;
  if (length == 0) return result;
  const auto value = ofsl::ofstd::decodeCanonicalJsonValue(
      jsonCarrier(input, length), kOptionalOperationOptionsDescriptor);
  if (value.kind != CanonicalJsonValue::Kind::null_value) lowerOperationOptions(value, result);
  return result;
}

[[nodiscard]] UDPBindOptions decodeBindOptions(
    const std::uint8_t* input, std::uint64_t length) {
  UDPBindOptions result;
  if (length == 0) return result;
  const auto value = ofsl::ofstd::decodeCanonicalJsonValue(
      jsonCarrier(input, length), kOptionalBindOptionsDescriptor);
  if (value.kind == CanonicalJsonValue::Kind::null_value) return result;
  lowerOperationOptions(value, result);
  const auto& reuseAddress = ofsl::ofstd::canonicalJsonMember(value, "reuseAddress");
  if (reuseAddress.kind != CanonicalJsonValue::Kind::null_value) {
    result.reuseAddress = reuseAddress.booleanValue;
  }
  const auto& broadcast = ofsl::ofstd::canonicalJsonMember(value, "broadcast");
  if (broadcast.kind != CanonicalJsonValue::Kind::null_value) result.broadcast = broadcast.booleanValue;
  return result;
}

[[nodiscard]] CanonicalJsonValue encodeEndpoint(const IPEndpointWire& endpoint) {
  return CanonicalJsonValue::object({
      {"address", CanonicalJsonValue::object({
          {"family", CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(endpoint.address.family))},
          {"scopeId", endpoint.address.scopeId.has_value()
              ? CanonicalJsonValue::unsignedInteger(*endpoint.address.scopeId) : CanonicalJsonValue{}},
          {"value", CanonicalJsonValue::string(endpoint.address.value)},
      })},
      {"port", CanonicalJsonValue::unsignedInteger(endpoint.port)},
  });
}

[[nodiscard]] CanonicalJsonValue encodeStrings(const std::vector<std::string>& input) {
  std::vector<CanonicalJsonValue> values;
  values.reserve(input.size());
  for (const auto& item : input) values.push_back(CanonicalJsonValue::string(item));
  return CanonicalJsonValue::array(std::move(values));
}

[[nodiscard]] CanonicalJsonValue encodeProvider(const NetworkProviderIdentityWire& provider) {
  return CanonicalJsonValue::object({
      {"capabilities", encodeStrings(provider.capabilities)},
      {"limitations", encodeStrings(provider.limitations)},
      {"mode", CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(provider.mode))},
      {"name", CanonicalJsonValue::string(provider.name)},
      {"transportSemantics", provider.transportSemantics.has_value()
          ? CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(*provider.transportSemantics))
          : CanonicalJsonValue{}},
      {"version", provider.version.has_value()
          ? CanonicalJsonValue::string(*provider.version) : CanonicalJsonValue{}},
  });
}

[[nodiscard]] ofsl::ofstd::ByteStorage encodeInfo(const UDPSocketInfo& info) {
  return ofsl::ofstd::encodeCanonicalJsonValue(CanonicalJsonValue::object({
      {"local", encodeEndpoint(info.local)},
      {"provider", encodeProvider(info.provider)},
      {"state", CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(info.state))},
  }), kSocketInfoDescriptor);
}

[[nodiscard]] ofsl::ofstd::ByteStorage encodeDatagramMetadata(const UDPDatagram& datagram) {
  return ofsl::ofstd::encodeCanonicalJsonValue(CanonicalJsonValue::object({
      {"peer", encodeEndpoint(datagram.peer)},
      {"truncated", CanonicalJsonValue::boolean(datagram.truncated)},
  }), kDatagramMetadataDescriptor);
}

template <typename Function>
ofsn_status_t translateAnchor(Function&& function) noexcept {
  try {
    function();
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (const std::invalid_argument&) {
    return OFSN_ERR_INVALID_ARG;
  } catch (const network::pal::NetworkProviderError& error) {
    return error.status();
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

}  // namespace

ofsn_status_t bind(
    const ofsn_context_t* auth,
    const std::uint8_t* endpoint,
    std::uint64_t endpointLength,
    const std::uint8_t* options,
    std::uint64_t optionsLength,
    ofsn_udp_socket_t** outHandle) noexcept {
  if (outHandle == nullptr) return OFSN_ERR_NULL_PTR;
  *outHandle = nullptr;
  if ((endpoint == nullptr && endpointLength != 0)
      || (options == nullptr && optionsLength != 0)) {
    return OFSN_ERR_NULL_PTR;
  }
  return translateAnchor([&] {
    auto core = UDPCore{}.bind(
        auth, decodeEndpoint(endpoint, endpointLength),
        decodeBindOptions(options, optionsLength));
    *outHandle = allocateUdpHandle(std::shared_ptr<UDPSocketCore>(std::move(core)));
  });
}

ofsn_status_t read(
    const ofsn_context_t* auth,
    ofsn_udp_socket_t* socket,
    std::uint32_t maxBytes,
    const std::uint8_t* options,
    std::uint64_t optionsLength,
    std::uint8_t* infoOutput,
    std::uint64_t infoCapacity,
    std::uint64_t* infoLength,
    std::uint8_t* payloadOutput,
    std::uint64_t payloadCapacity,
    std::uint64_t* payloadLength) noexcept {
  if (socket == nullptr || infoOutput == nullptr || infoLength == nullptr
      || payloadOutput == nullptr || payloadLength == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  *infoLength = 0;
  *payloadLength = 0;
  if (options == nullptr && optionsLength != 0) return OFSN_ERR_NULL_PTR;
  return translateAnchor([&] {
    const auto core = borrowUdpHandle(socket);
    if (!core) throw network::pal::NetworkProviderError(
        OFSN_ERR_NOT_INITIALIZED, "UDP socket handle 已释放");
    const auto datagram = core->read(
        auth, maxBytes, decodeOperationOptions(options, optionsLength));
    const auto metadata = encodeDatagramMetadata(datagram);
    *infoLength = static_cast<std::uint64_t>(metadata.size());
    *payloadLength = static_cast<std::uint64_t>(datagram.payload.size());
    if (infoCapacity < *infoLength || payloadCapacity < *payloadLength) {
      throw network::pal::NetworkProviderError(
          OFSN_ERR_BUFFER_TOO_SMALL, "UDP datagram 输出缓冲不足");
    }
    if (!metadata.empty()) std::memcpy(infoOutput, metadata.data(), metadata.size());
    if (!datagram.payload.empty()) {
      std::memcpy(payloadOutput, datagram.payload.data(), datagram.payload.size());
    }
  });
}

ofsn_status_t write(
    const ofsn_context_t* auth,
    ofsn_udp_socket_t* socket,
    const std::uint8_t* peer,
    std::uint64_t peerLength,
    const std::uint8_t* payload,
    std::uint64_t payloadLength,
    const std::uint8_t* options,
    std::uint64_t optionsLength,
    std::uint64_t* outValue) noexcept {
  if (socket == nullptr || outValue == nullptr) return OFSN_ERR_NULL_PTR;
  *outValue = 0;
  if ((peer == nullptr && peerLength != 0)
      || (payload == nullptr && payloadLength != 0)
      || (options == nullptr && optionsLength != 0)) {
    return OFSN_ERR_NULL_PTR;
  }
  if (payloadLength > kMaxDatagramBytes
      || payloadLength > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  return translateAnchor([&] {
    const auto core = borrowUdpHandle(socket);
    if (!core) throw network::pal::NetworkProviderError(
        OFSN_ERR_NOT_INITIALIZED, "UDP socket handle 已释放");
    const auto* bytes = reinterpret_cast<const std::byte*>(payload);
    *outValue = core->write(
        auth, decodeEndpoint(peer, peerLength),
        std::span<const std::byte>(bytes, static_cast<std::size_t>(payloadLength)),
        decodeOperationOptions(options, optionsLength));
  });
}

ofsn_status_t info(
    const ofsn_context_t* auth,
    ofsn_udp_socket_t* socket,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept {
  if (socket == nullptr || outLength == nullptr) return OFSN_ERR_NULL_PTR;
  *outLength = 0;
  return translateAnchor([&] {
    const auto core = borrowUdpHandle(socket);
    if (!core) throw network::pal::NetworkProviderError(
        OFSN_ERR_NOT_INITIALIZED, "UDP socket handle 已释放");
    const auto encoded = encodeInfo(core->info(auth));
    *outLength = static_cast<std::uint64_t>(encoded.size());
    if (outBuffer == nullptr && outCapacity == 0) return;
    if (outBuffer == nullptr) {
      throw network::pal::NetworkProviderError(OFSN_ERR_NULL_PTR, "UDP info 输出缓冲为空");
    }
    if (outCapacity < *outLength) {
      throw network::pal::NetworkProviderError(OFSN_ERR_BUFFER_TOO_SMALL, "UDP info 输出缓冲不足");
    }
    if (!encoded.empty()) std::memcpy(outBuffer, encoded.data(), encoded.size());
  });
}

ofsn_status_t dispose(ofsn_udp_socket_t* socket) noexcept {
  if (socket == nullptr) return OFSN_ERR_NULL_PTR;
  std::shared_ptr<UDPSocketCore> released;
  if (!releaseUdpHandle(socket, &released)) {
    return OFSN_ERR_NOT_INITIALIZED;
  }
  return translateAnchor([&] {
    if (released) released->dispose();
  });
}

namespace {

ofsn_status_t multicastMembership(
    const ofsn_context_t* auth,
    ofsn_udp_socket_t* socket,
    const std::uint8_t* input,
    std::uint64_t length,
    bool join) noexcept {
  if (socket == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (input == nullptr && length != 0U) return OFSN_ERR_NULL_PTR;
  const auto core = borrowUdpHandle(socket);
  if (!core) return OFSN_ERR_NOT_INITIALIZED;
  if (length > kMaxJsonBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
#if defined(__EMSCRIPTEN__)
  (void)auth;
  (void)join;
  return OFSN_ERR_NOT_SUPPORTED;
#else
  UDPMulticastGroup group;
  const auto status = generatedCanonicalDecodeUDPMulticastGroup(input, length, &group);
  if (status != OFSN_OK) return status;
  network::pal::MulticastSettings settings;
  if (group.ttl.has_value()) settings.ttl = static_cast<std::uint32_t>(*group.ttl);
  settings.loopback = group.loopback;
  return translateAnchor([&] {
    core->multicast(
        auth,
        &group.groupAddress,
        group.interfaceAddress.has_value() ? &*group.interfaceAddress : nullptr,
        join,
        settings);
  });
#endif
}

}  // namespace

ofsn_status_t joinMulticast(
    const ofsn_context_t* auth,
    ofsn_udp_socket_t* socket,
    const std::uint8_t* input,
    std::uint64_t length) noexcept {
  return multicastMembership(auth, socket, input, length, true);
}

ofsn_status_t leaveMulticast(
    const ofsn_context_t* auth,
    ofsn_udp_socket_t* socket,
    const std::uint8_t* input,
    std::uint64_t length) noexcept {
  return multicastMembership(auth, socket, input, length, false);
}

ofsn_status_t configureMulticast(
    const ofsn_context_t* auth,
    ofsn_udp_socket_t* socket,
    const std::uint8_t* ttl,
    std::uint64_t ttlLength,
    const std::uint8_t* loop,
    std::uint64_t loopLength) noexcept {
  if (socket == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if ((ttl == nullptr && ttlLength != 0U) || (loop == nullptr && loopLength != 0U)) {
    return OFSN_ERR_NULL_PTR;
  }
  const auto core = borrowUdpHandle(socket);
  if (!core) return OFSN_ERR_NOT_INITIALIZED;
  if (ttlLength > kMaxJsonBytes || loopLength > kMaxJsonBytes) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
#if defined(__EMSCRIPTEN__)
  (void)auth;
  return OFSN_ERR_NOT_SUPPORTED;
#else
  ofsl::ofstd::Optional<std::uint8_t> decodedTtl;
  if (ttlLength != 0U) {
    const auto status = generatedCanonicalDecodeConfigureMulticastTtl(ttl, ttlLength, &decodedTtl);
    if (status != OFSN_OK) return status;
  }
  ofsl::ofstd::Optional<bool> decodedLoop;
  if (loopLength != 0U) {
    const auto status = generatedCanonicalDecodeConfigureMulticastLoopback(loop, loopLength, &decodedLoop);
    if (status != OFSN_OK) return status;
  }
  // Canonical JSON 中显式 null 会以 4 字节负载传入，解码后两者均为空即属空操作非法参数。
  if (!decodedTtl.has_value() && !decodedLoop.has_value()) {
    return OFSN_ERR_INVALID_ARG;
  }
  network::pal::MulticastSettings settings;
  if (decodedTtl.has_value()) settings.ttl = static_cast<std::uint32_t>(*decodedTtl);
  settings.loopback = decodedLoop;
  return translateAnchor([&] {
    core->multicast(auth, nullptr, nullptr, false, settings);
  });
#endif
}

}  // namespace ofsl::network_udp
