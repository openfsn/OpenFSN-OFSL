// @aiep ofsl-network-v2-2-core-transport-plan#feature/network-tcp-unit
#include "network_tcp_core.h"
#include "../../pal/network/network_native_runtime.hpp"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_security_limits.h"
#include "../ofstd/ofstd_canonical_json.h"

#include <algorithm>
#include <cctype>
#include <cstring>
#include <limits>
#include <mutex>
#include <new>
#include <stdexcept>
#include <string_view>
#include <utility>
#include "network_tcp_tls_helpers.inc"

namespace ofsl::network_tcp {
namespace {

using TcpSocketTable = runtime::l0::GenerationalHandleTable<std::shared_ptr<TCPSocketCore>, 16U>;

std::mutex& tcpHandleMutex() noexcept {
  static std::mutex m;
  return m;
}

TcpSocketTable& tcpHandleTable() noexcept {
  static TcpSocketTable table(
      runtime::l0::resolveHandleLimit(runtime::l0::HandleLimitProfile::OsIoDefault),
      TcpSocketTable::maxPlatformPointerGeneration());
  return table;
}

[[nodiscard]] ofsn_tcp_socket_t* allocateTcpHandle(std::shared_ptr<TCPSocketCore> core) {
  std::lock_guard lock(tcpHandleMutex());
  const std::uint64_t id = tcpHandleTable().allocate(std::move(core));
  if (id == 0U) {
    throw network::pal::NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "TCP socket 句柄超过实例限额");
  }
  return reinterpret_cast<ofsn_tcp_socket_t*>(static_cast<std::uintptr_t>(id));
}

[[nodiscard]] std::shared_ptr<TCPSocketCore> borrowTcpHandle(ofsn_tcp_socket_t* handle) noexcept {
  const auto id = static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
  if (id == 0U) return {};
  std::lock_guard lock(tcpHandleMutex());
  auto* slot = tcpHandleTable().borrow(id);
  return slot != nullptr ? *slot : std::shared_ptr<TCPSocketCore>{};
}

[[nodiscard]] bool releaseTcpHandle(
    ofsn_tcp_socket_t* handle,
    std::shared_ptr<TCPSocketCore>* outCore) noexcept {
  const auto id = static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
  if (id == 0U) return false;
  std::lock_guard lock(tcpHandleMutex());
  return tcpHandleTable().release(id, outCore);
}

using ofsl::ofstd::CanonicalJsonFieldDescriptor;
using ofsl::ofstd::CanonicalJsonTypeDescriptor;
using ofsl::ofstd::CanonicalJsonTypeKind;
using ofsl::ofstd::CanonicalJsonValue;

constexpr std::uint64_t kMaxOperationBytes = 1024ULL * 1024ULL;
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
inline constexpr CanonicalJsonFieldDescriptor kIPEndpointFields[] = {
    {"address", &kIPAddressDescriptor},
    {"port", &ofsl::ofstd::kCanonicalJsonUInt32Descriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kIPEndpointDescriptor{
    CanonicalJsonTypeKind::structure, "IPEndpointWire", nullptr, nullptr, nullptr,
    kIPEndpointFields, 2};
inline constexpr std::int64_t kProviderModeValues[] = {1, 2, 3, 4, 5, 6, 7};
inline constexpr CanonicalJsonTypeDescriptor kProviderModeDescriptor{
    CanonicalJsonTypeKind::enumeration, "NetworkProviderModeWire", nullptr, nullptr, nullptr,
    nullptr, 0, kProviderModeValues, 7};
inline constexpr CanonicalJsonTypeDescriptor kOptionalProviderModeDescriptor{
    CanonicalJsonTypeKind::optional, "provider", &kProviderModeDescriptor};
inline constexpr CanonicalJsonTypeDescriptor kOptionalUInt32Descriptor{
    CanonicalJsonTypeKind::optional, "uint32", &ofsl::ofstd::kCanonicalJsonUInt32Descriptor};
inline constexpr CanonicalJsonTypeDescriptor kOptionalBoolDescriptor{
    CanonicalJsonTypeKind::optional, "bool", &ofsl::ofstd::kCanonicalJsonBoolDescriptor};
inline constexpr CanonicalJsonFieldDescriptor kOperationOptionsFields[] = {
    {"timeoutMs", &kOptionalUInt32Descriptor},
    {"provider", &kOptionalProviderModeDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kOperationOptionsDescriptor{
    CanonicalJsonTypeKind::structure, "NetworkOperationOptionsWire", nullptr, nullptr, nullptr,
    kOperationOptionsFields, 2};
inline constexpr CanonicalJsonTypeDescriptor kOptionalOperationOptionsDescriptor{
    CanonicalJsonTypeKind::optional, "OptionalNetworkOperationOptionsWire", &kOperationOptionsDescriptor};
inline constexpr CanonicalJsonFieldDescriptor kConnectOptionsFields[] = {
    {"timeoutMs", &kOptionalUInt32Descriptor},
    {"provider", &kOptionalProviderModeDescriptor},
    {"noDelay", &kOptionalBoolDescriptor},
    {"keepAliveMs", &kOptionalUInt32Descriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kConnectOptionsDescriptor{
    CanonicalJsonTypeKind::structure, "TCPConnectOptions", nullptr, nullptr, nullptr,
    kConnectOptionsFields, 4};
inline constexpr CanonicalJsonTypeDescriptor kOptionalConnectOptionsDescriptor{
    CanonicalJsonTypeKind::optional, "OptionalTCPConnectOptions", &kConnectOptionsDescriptor};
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
inline constexpr CanonicalJsonFieldDescriptor kProviderIdentityFields[] = {
    {"mode", &kProviderModeDescriptor},
    {"name", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"version", &kOptionalStringDescriptor},
    {"capabilities", &kStringArrayDescriptor},
    {"limitations", &kStringArrayDescriptor},
    {"transportSemantics", &kOptionalTransportDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kProviderIdentityDescriptor{
    CanonicalJsonTypeKind::structure, "NetworkProviderIdentityWire", nullptr, nullptr, nullptr,
    kProviderIdentityFields, 6};
inline constexpr std::int64_t kResourceStateValues[] = {1, 2, 3};
inline constexpr CanonicalJsonTypeDescriptor kResourceStateDescriptor{
    CanonicalJsonTypeKind::enumeration, "NetworkResourceStateWire", nullptr, nullptr, nullptr,
    nullptr, 0, kResourceStateValues, 3};
inline constexpr CanonicalJsonFieldDescriptor kSocketInfoFields[] = {
    {"local", &kIPEndpointDescriptor},
    {"peer", &kIPEndpointDescriptor},
    {"provider", &kProviderIdentityDescriptor},
    {"state", &kResourceStateDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kSocketInfoDescriptor{
    CanonicalJsonTypeKind::structure, "TCPSocketInfo", nullptr, nullptr, nullptr,
    kSocketInfoFields, 4};

[[nodiscard]] ofsl::ofstd::ByteStorage jsonCarrier(
    const std::uint8_t* input, std::uint64_t length) {
  if (length > kMaxOperationBytes
      || length > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    throw network::pal::NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "TCP JSON carrier 超过受管上限");
  }
  ofsl::ofstd::ByteStorage result;
  if (length != 0) result.assign(input, input + static_cast<std::size_t>(length));
  return result;
}

[[nodiscard]] IPEndpointWire decodeEndpoint(
    const std::uint8_t* input, std::uint64_t length) {
  const auto value = ofsl::ofstd::decodeCanonicalJsonValue(jsonCarrier(input, length), kIPEndpointDescriptor);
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
  if (port > std::numeric_limits<std::uint16_t>::max()) throw std::invalid_argument("TCP port 越界");
  result.port = static_cast<std::uint16_t>(port);
  return result;
}

void lowerOperationOptions(const CanonicalJsonValue& value, NetworkOperationOptionsWire& result) {
  const auto& timeout = ofsl::ofstd::canonicalJsonMember(value, "timeoutMs");
  if (timeout.kind != CanonicalJsonValue::Kind::null_value) {
    result.timeoutMs = static_cast<std::uint32_t>(timeout.unsignedValue);
  }
  const auto& provider = ofsl::ofstd::canonicalJsonMember(value, "provider");
  if (provider.kind != CanonicalJsonValue::Kind::null_value) {
    result.provider = static_cast<network::pal::NetworkProviderMode>(provider.signedValue);
  }
}

[[nodiscard]] NetworkOperationOptionsWire decodeOperationOptions(
    const std::uint8_t* input, std::uint64_t length) {
  NetworkOperationOptionsWire result;
  if (length == 0) return result;
  const auto value = ofsl::ofstd::decodeCanonicalJsonValue(
      jsonCarrier(input, length), kOptionalOperationOptionsDescriptor);
  if (value.kind != CanonicalJsonValue::Kind::null_value) lowerOperationOptions(value, result);
  return result;
}

[[nodiscard]] TCPConnectOptions decodeConnectOptions(
    const std::uint8_t* input, std::uint64_t length) {
  TCPConnectOptions result;
  if (length == 0) return result;
  const auto value = ofsl::ofstd::decodeCanonicalJsonValue(
      jsonCarrier(input, length), kOptionalConnectOptionsDescriptor);
  if (value.kind == CanonicalJsonValue::Kind::null_value) return result;
  lowerOperationOptions(value, result);
  const auto& noDelay = ofsl::ofstd::canonicalJsonMember(value, "noDelay");
  if (noDelay.kind != CanonicalJsonValue::Kind::null_value) result.noDelay = noDelay.booleanValue;
  const auto& keepAlive = ofsl::ofstd::canonicalJsonMember(value, "keepAliveMs");
  if (keepAlive.kind != CanonicalJsonValue::Kind::null_value) {
    result.keepAliveMs = static_cast<std::uint32_t>(keepAlive.unsignedValue);
  } decodeTcpV217ConnectOptions(value, result);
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

[[nodiscard]] ofsl::ofstd::ByteStorage encodeInfo(const TCPSocketInfo& info) {
  const auto value = CanonicalJsonValue::object({
      {"local", encodeEndpoint(info.local)},
      {"peer", encodeEndpoint(info.peer)},
      {"provider", encodeProvider(info.provider)},
      {"state", CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(info.state))},
  });
  return ofsl::ofstd::encodeCanonicalJsonValue(value, kSocketInfoDescriptor);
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

void requirePermission(const ofsn_context_t* context, std::string_view permission) {
  if (context == nullptr) {
    throw network::pal::NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "TCP context 不能为空");
  }
  std::int32_t allowed = 0;
  const auto status = ofsn_context_has_permission(
      context, permission.data(), static_cast<std::uint64_t>(permission.size()), &allowed);
  if (status != OFSN_OK) throw network::pal::NetworkProviderError(status, "TCP 权限查询失败");
  if (allowed == 0) {
    throw network::pal::NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "TCP operation 未授权");
  }
}

[[nodiscard]] network::pal::TCPProviderAddressFamily providerFamily(IPFamilyWire family) {
  switch (family) {
    case IPFamilyWire::IPv4: return network::pal::TCPProviderAddressFamily::IPv4;
    case IPFamilyWire::IPv6: return network::pal::TCPProviderAddressFamily::IPv6;
  }
  throw std::invalid_argument("TCP IP family 非法");
}

[[nodiscard]] IPFamilyWire wireFamily(network::pal::TCPProviderAddressFamily family) {
  switch (family) {
    case network::pal::TCPProviderAddressFamily::IPv4: return IPFamilyWire::IPv4;
    case network::pal::TCPProviderAddressFamily::IPv6: return IPFamilyWire::IPv6;
  }
  throw std::invalid_argument("TCP Provider family 非法");
}

[[nodiscard]] std::string normalizeIPv4(std::string_view input) {
  std::string result;
  std::size_t begin = 0;
  for (int component = 0; component < 4; ++component) {
    const auto end = input.find('.', begin);
    const auto componentEnd = end == std::string_view::npos ? input.size() : end;
    if (componentEnd == begin || (component < 3 && end == std::string_view::npos)
        || (component == 3 && end != std::string_view::npos)) {
      throw std::invalid_argument("TCP IPv4 地址非法");
    }
    std::uint32_t value = 0;
    for (std::size_t index = begin; index < componentEnd; ++index) {
      const char digit = input[index];
      if (digit < '0' || digit > '9') throw std::invalid_argument("TCP IPv4 地址非法");
      value = value * 10U + static_cast<std::uint32_t>(digit - '0');
      if (value > 255U) throw std::invalid_argument("TCP IPv4 地址越界");
    }
    if (!result.empty()) result.push_back('.');
    result += std::to_string(value);
    begin = componentEnd + 1;
  }
  return result;
}

[[nodiscard]] std::string normalizeIPv6(std::string_view input) {
  if (input.empty() || input.find(':') == std::string_view::npos) {
    throw std::invalid_argument("TCP IPv6 地址非法");
  }
  std::string result(input);
  for (char& value : result) {
    const auto byte = static_cast<unsigned char>(value);
    if (std::isxdigit(byte) == 0 && value != ':' && value != '.') {
      throw std::invalid_argument("TCP IPv6 地址字符非法");
    }
    value = static_cast<char>(std::tolower(byte));
  }
  return result;
}

[[nodiscard]] IPEndpointWire wireEndpoint(const network::pal::TCPProviderEndpoint& endpoint) {
  return {{wireFamily(endpoint.family), endpoint.address, endpoint.scopeId}, endpoint.port};
}

void validateProviderMode(network::pal::NetworkProviderMode mode) {
  const auto value = static_cast<std::int32_t>(mode);
  if (value < static_cast<std::int32_t>(network::pal::NetworkProviderMode::Auto)
      || value > static_cast<std::int32_t>(network::pal::NetworkProviderMode::WebSocketGateway)) {
    throw std::invalid_argument("TCP provider mode 非法");
  }
}

}  // namespace

TCPSocketCore::TCPSocketCore(
    std::unique_ptr<network::pal::NetworkTCPSocketProvider> provider)
    : provider_(std::move(provider)) {
  if (!provider_) {
    throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "TCP socket Provider 不能为空");
  }
}

TCPSocketCore::~TCPSocketCore() noexcept { dispose(); }

void TCPSocketCore::assertOpen() const {
  if (state_.load() != NetworkResourceStateWire::Open || !provider_) {
    throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "TCP socket 不可用");
  }
}

void TCPSocketCore::validateProvider(network::pal::NetworkProviderMode requested) const {
  validateProviderMode(requested);
  if (requested == network::pal::NetworkProviderMode::Auto) return;
  if (provider_->identity().mode != requested) {
    throw network::pal::NetworkProviderError(OFSN_ERR_NOT_SUPPORTED, "TCP resource Provider 不匹配");
  }
}

std::vector<std::byte> TCPSocketCore::read(
    const ofsn_context_t* context,
    std::uint32_t maxBytes,
    NetworkOperationOptionsWire options,
    const network::pal::TCPOperationControl* control) {
  requirePermission(context, "network.tcp.read");
  assertOpen();
  validateProvider(options.provider);
  try {
    return provider_->read(maxBytes, options.timeoutMs, control);
  } catch (const network::pal::NetworkProviderError& error) {
    if (error.status() == OFSN_ERR_INTERNAL) state_.store(NetworkResourceStateWire::Failed);
    throw;
  }
}

std::uint64_t TCPSocketCore::write(
    const ofsn_context_t* context,
    std::span<const std::byte> data,
    NetworkOperationOptionsWire options,
    const network::pal::TCPOperationControl* control) {
  requirePermission(context, "network.tcp.write");
  assertOpen();
  validateProvider(options.provider);
  try {
    return provider_->write(data, options.timeoutMs, control);
  } catch (const network::pal::NetworkProviderError& error) {
    if (error.status() == OFSN_ERR_INTERNAL) state_.store(NetworkResourceStateWire::Failed);
    throw;
  }
}

TCPSocketInfo TCPSocketCore::info(const ofsn_context_t* context) const {
  requirePermission(context, "network.tcp.read");
  assertOpen();
  const auto value = provider_->info();
  return {wireEndpoint(value.local), wireEndpoint(value.peer), value.provider, state_.load()};
}

void TCPSocketCore::dispose() noexcept {
  const auto previous = state_.exchange(NetworkResourceStateWire::Disposed);
  if (previous == NetworkResourceStateWire::Disposed) return;
  if (provider_) provider_->dispose();
}

IPEndpointWire TCPCore::normalizeEndpoint(IPEndpointWire endpoint) const {
  if (endpoint.port == 0) throw std::invalid_argument("TCP connect port 必须非零");
  switch (endpoint.address.family) {
    case IPFamilyWire::IPv4:
      if (endpoint.address.scopeId.has_value()) throw std::invalid_argument("IPv4 不允许 scopeId");
      endpoint.address.value = normalizeIPv4(endpoint.address.value);
      break;
    case IPFamilyWire::IPv6:
      endpoint.address.value = normalizeIPv6(endpoint.address.value);
      break;
    default:
      throw std::invalid_argument("TCP IP family 非法");
  }
  return endpoint;
}

TCPConnectOptions TCPCore::normalizeOptions(TCPConnectOptions options) const {
  validateProviderMode(options.provider); normalizeTcpV217Options(options);
  return options;
}

std::unique_ptr<TCPSocketCore> TCPCore::connect(
    const ofsn_context_t* context,
    IPEndpointWire endpoint,
    TCPConnectOptions options,
    const network::pal::TCPOperationControl* control) const {
  network::pal::requireNetworkRuntimeIdentity();
  requirePermission(context, "network.tcp.connect");
  if (!options.udsPath.has_value() || endpoint.port != 0) endpoint = normalizeEndpoint(std::move(endpoint));
  options = normalizeOptions(options);
  if (options.timeoutMs == 0) {
    throw network::pal::NetworkProviderError(OFSN_ERR_TIMEOUT, "TCP connect timeoutMs=0 不等待");
  }
  const network::pal::TCPProviderEndpoint providerEndpointValue{
      providerFamily(endpoint.address.family), endpoint.address.value,
      endpoint.address.scopeId, endpoint.port};
  network::pal::TCPProviderConnectOptions providerOptions{
      options.timeoutMs, options.noDelay, options.keepAliveMs}; forwardTcpV217Options(options, providerOptions);
  network::pal::enforceSsrfPolicyForContext(context, providerOptions.rejectPrivateIp);
  return std::make_unique<TCPSocketCore>(network::pal::connectNativeTCP(
      context, options.provider, providerEndpointValue, providerOptions, control));
}

ofsn_status_t copyNetworkBytes(
    std::span<const std::byte> value,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept {
  if (outLength == nullptr) return OFSN_ERR_NULL_PTR;
  *outLength = static_cast<std::uint64_t>(value.size());
  if (outCapacity < *outLength || (outBuffer == nullptr && *outLength != 0)) {
    return OFSN_ERR_BUFFER_TOO_SMALL;
  }
  if (!value.empty()) std::memcpy(outBuffer, value.data(), value.size());
  return OFSN_OK;
}

ofsn_status_t connect(
    const ofsn_context_t* auth,
    const std::uint8_t* endpoint,
    std::uint64_t endpointLength,
    const std::uint8_t* options,
    std::uint64_t optionsLength,
    ofsn_tcp_socket_t** outHandle) noexcept {
  if (outHandle == nullptr) return OFSN_ERR_NULL_PTR;
  *outHandle = nullptr;
  if ((endpoint == nullptr && endpointLength != 0)
      || (options == nullptr && optionsLength != 0)) {
    return OFSN_ERR_NULL_PTR;
  }
  return translateAnchor([&] {
    auto core = TCPCore{}.connect(
        auth, decodeEndpoint(endpoint, endpointLength),
        decodeConnectOptions(options, optionsLength));
    *outHandle = allocateTcpHandle(std::shared_ptr<TCPSocketCore>(std::move(core)));
  });
}

ofsn_status_t read(
    const ofsn_context_t* auth,
    ofsn_tcp_socket_t* socket,
    std::uint32_t maxBytes,
    const std::uint8_t* options,
    std::uint64_t optionsLength,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept {
  if (socket == nullptr || outLength == nullptr) return OFSN_ERR_NULL_PTR;
  *outLength = 0;
  if (options == nullptr && optionsLength != 0) return OFSN_ERR_NULL_PTR;
  if (maxBytes > kMaxOperationBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return translateAnchor([&] {
    const auto core = borrowTcpHandle(socket);
    if (!core) throw network::pal::NetworkProviderError(
        OFSN_ERR_NOT_INITIALIZED, "TCP socket handle 已释放");
    const auto value = core->read(
        auth, maxBytes, decodeOperationOptions(options, optionsLength));
    const auto status = copyNetworkBytes(value, outBuffer, outCapacity, outLength);
    if (status != OFSN_OK) throw network::pal::NetworkProviderError(status, "TCP read 输出缓冲不足");
  });
}

ofsn_status_t write(
    const ofsn_context_t* auth,
    ofsn_tcp_socket_t* socket,
    const std::uint8_t* data,
    std::uint64_t dataLength,
    const std::uint8_t* options,
    std::uint64_t optionsLength,
    std::uint64_t* outValue) noexcept {
  if (socket == nullptr || outValue == nullptr) return OFSN_ERR_NULL_PTR;
  *outValue = 0;
  if ((data == nullptr && dataLength != 0)
      || (options == nullptr && optionsLength != 0)) {
    return OFSN_ERR_NULL_PTR;
  }
  if (dataLength > kMaxOperationBytes
      || dataLength > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  return translateAnchor([&] {
    const auto core = borrowTcpHandle(socket);
    if (!core) throw network::pal::NetworkProviderError(
        OFSN_ERR_NOT_INITIALIZED, "TCP socket handle 已释放");
    const auto* bytes = reinterpret_cast<const std::byte*>(data);
    *outValue = core->write(
        auth, std::span<const std::byte>(bytes, static_cast<std::size_t>(dataLength)),
        decodeOperationOptions(options, optionsLength));
  });
}

ofsn_status_t info(
    const ofsn_context_t* auth,
    ofsn_tcp_socket_t* socket,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept {
  if (socket == nullptr || outLength == nullptr) return OFSN_ERR_NULL_PTR;
  *outLength = 0;
  return translateAnchor([&] {
    const auto core = borrowTcpHandle(socket);
    if (!core) throw network::pal::NetworkProviderError(
        OFSN_ERR_NOT_INITIALIZED, "TCP socket handle 已释放");
    const auto encoded = encodeInfo(core->info(auth));
    *outLength = static_cast<std::uint64_t>(encoded.size());
    if (outBuffer == nullptr && outCapacity == 0) return;
    if (outBuffer == nullptr) {
      throw network::pal::NetworkProviderError(OFSN_ERR_NULL_PTR, "TCP info 输出缓冲为空");
    }
    if (outCapacity < *outLength) {
      throw network::pal::NetworkProviderError(OFSN_ERR_BUFFER_TOO_SMALL, "TCP info 输出缓冲不足");
    }
    if (!encoded.empty()) std::memcpy(outBuffer, encoded.data(), encoded.size());
  });
}

ofsn_status_t dispose(ofsn_tcp_socket_t* socket) noexcept {
  if (socket == nullptr) return OFSN_ERR_NULL_PTR;
  std::shared_ptr<TCPSocketCore> released;
  if (!releaseTcpHandle(socket, &released)) {
    return OFSN_ERR_NOT_INITIALIZED;
  }
  return translateAnchor([&] {
    if (released) released->dispose();
  });
}

void TCPSocketCore::configure(
    const ofsn_context_t* context,
    const TCPSocketTuneOptions& options) {
  requirePermission(context, "network.tcp.configure");
  assertOpen();
#if defined(__EMSCRIPTEN__)
  (void)options;
#else
  provider_->configure(options.noDelay, options.keepAliveMs);
#endif
}

ofsn_status_t configure(
    const ofsn_context_t* auth,
    ofsn_tcp_socket_t* socket,
    const std::uint8_t* options,
    std::uint64_t length) noexcept {
  if (socket == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (options == nullptr && length != 0U) return OFSN_ERR_NULL_PTR;
  if (length > kMaxOperationBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
#if defined(__EMSCRIPTEN__)
  (void)auth;
  return OFSN_ERR_NOT_SUPPORTED;
#else
  ofsn_status_t result = OFSN_OK;
  const auto status = translateAnchor([&] {
    requirePermission(auth, "network.tcp.configure");
    const auto core = borrowTcpHandle(socket);
    if (!core) {
      result = OFSN_ERR_NOT_INITIALIZED;
      return;
    }
    TCPSocketTuneOptions value;
    const auto decodeStatus = generatedCanonicalDecodeTCPSocketTuneOptions(options, length, &value);
    if (decodeStatus != OFSN_OK) {
      result = decodeStatus;
      return;
    }
    core->configure(auth, value);
  });
  return status != OFSN_OK ? status : result;
#endif
}

ofsn_status_t connectLocalProfile(
    const ofsn_context_t* auth,
    const std::uint8_t* input,
    std::uint64_t length,
    ofsn_tcp_socket_t** out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = nullptr;
  if (input == nullptr && length != 0U) return OFSN_ERR_NULL_PTR;
#if defined(__EMSCRIPTEN__)
  (void)auth;
  return OFSN_ERR_NOT_SUPPORTED;
#else
  static constexpr CanonicalJsonFieldDescriptor fields[] = {
      {"profileId", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
      {"timeoutMs", &kOptionalUInt32Descriptor},
  };
  static constexpr CanonicalJsonTypeDescriptor descriptor{
      CanonicalJsonTypeKind::structure, "TCPLocalProfileOptions", nullptr, nullptr, nullptr, fields, 2};
  return translateAnchor([&] {
    network::pal::requireNetworkRuntimeIdentity();
    requirePermission(auth, "network.tcp.connect");
    const auto profile = ofsl::ofstd::decodeCanonicalJsonValue(jsonCarrier(input, length), descriptor);
    const auto& id = ofsl::ofstd::canonicalJsonMember(profile, "profileId").stringValue;
    const auto& timeout = ofsl::ofstd::canonicalJsonMember(profile, "timeoutMs");
    const auto ms = timeout.kind == CanonicalJsonValue::Kind::null_value
        ? TCPConnectOptions{}.timeoutMs
        : static_cast<std::uint32_t>(timeout.unsignedValue);
    auto core = std::make_shared<TCPSocketCore>(network::pal::connectLocalTCP(auth, id, ms));
    *out = allocateTcpHandle(std::move(core));
  });
#endif
}

}  // namespace ofsl::network_tcp
