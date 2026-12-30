// @aiep ofsl-network-v2-1-shared-contract-provider-plan#feature/network-v2-capability
#include "network_capability_core.h"

#include "../ofstd/ofstd_utf8.h"

#include <algorithm>
#include <array>
#include <charconv>
#include <cctype>
#include <cstring>
#include <exception>
#include <limits>
#include <new>
#include <stdexcept>
#include <utility>

namespace ofsl::network_capability {
namespace {

void validateText(std::string_view value, std::string_view field, bool allowEmpty = false) {
  if (!allowEmpty && value.empty()) {
    throw std::invalid_argument(std::string(field) + " 不能为空");
  }
  try {
    const std::vector<std::uint8_t> bytes(value.begin(), value.end());
    ofsl::ofstd::validateUtf8(bytes, false);
  } catch (const std::invalid_argument&) {
    throw std::invalid_argument(std::string(field) + " 必须是有效 UTF-8");
  }
  if (value.find('\r') != std::string_view::npos || value.find('\n') != std::string_view::npos) {
    throw std::invalid_argument(std::string(field) + " 不得包含 CR/LF");
  }
}

bool containsSensitiveMaterial(std::string_view value) {
  std::string lower;
  lower.reserve(value.size());
  for (const auto character : value) {
    lower.push_back(static_cast<char>(std::tolower(static_cast<unsigned char>(character))));
  }
  constexpr std::array<std::string_view, 12> keys = {
      "token", "api_key", "api-key", "apikey", "key", "secret", "password",
      "passwd", "private_key", "private-key", "access_token", "authorization"};
  for (const auto key : keys) {
    std::size_t position = lower.find(key);
    while (position != std::string::npos) {
      const auto before = position == 0 ? '\0' : lower[position - 1];
      const auto afterPosition = position + key.size();
      const auto after = afterPosition < lower.size() ? lower[afterPosition] : '\0';
      const auto boundary = before == '\0' || before == '?' || before == '&' || before == ';'
          || before == '{' || before == '[' || before == '(' || std::isspace(static_cast<unsigned char>(before));
      const auto assignment = after == '=' || after == ':' || std::isspace(static_cast<unsigned char>(after));
      if (boundary && assignment) return true;
      position = lower.find(key, position + 1);
    }
  }
  if (lower.find("bearer ") != std::string::npos) return true;
  const auto scheme = lower.find("://");
  if (scheme != std::string::npos && lower.find('@', scheme + 3) != std::string::npos) return true;
  return false;
}

void validateSafeText(std::string_view value, std::string_view field, bool allowEmpty = false) {
  validateText(value, field, allowEmpty);
  if (containsSensitiveMaterial(value)) {
    throw std::invalid_argument(std::string(field) + " 不得包含 token/key/secret/password 或未脱敏凭据");
  }
}

void sortUnique(std::vector<std::string>& values, std::string_view field, bool safe = false) {
  for (const auto& value : values) {
    if (safe) {
      validateSafeText(value, field);
    } else {
      validateText(value, field);
    }
  }
  std::sort(values.begin(), values.end());
  values.erase(std::unique(values.begin(), values.end()), values.end());
}

std::uint16_t parseHexGroup(std::string_view token) {
  if (token.empty() || token.size() > 4) throw std::invalid_argument("IPv6 分组无效");
  std::uint16_t value = 0;
  const auto result = std::from_chars(token.data(), token.data() + token.size(), value, 16);
  if (result.ec != std::errc{} || result.ptr != token.data() + token.size()) {
    throw std::invalid_argument("IPv6 分组无效");
  }
  return value;
}

std::vector<std::uint16_t> parseIPv6Groups(std::string_view value) {
  const auto compression = value.find("::");
  if (compression != std::string_view::npos && value.find("::", compression + 2) != std::string_view::npos) {
    throw std::invalid_argument("IPv6 地址包含多个压缩标记");
  }
  const auto parseSide = [](std::string_view side) {
    std::vector<std::uint16_t> groups;
    if (side.empty()) return groups;
    std::size_t start = 0;
    while (start <= side.size()) {
      const auto end = side.find(':', start);
      const auto token = side.substr(start, end == std::string_view::npos ? side.size() - start : end - start);
      groups.push_back(parseHexGroup(token));
      if (end == std::string_view::npos) break;
      start = end + 1;
    }
    return groups;
  };

  if (compression == std::string_view::npos) {
    auto groups = parseSide(value);
    if (groups.size() != 8) throw std::invalid_argument("IPv6 地址必须包含八个分组");
    return groups;
  }

  auto left = parseSide(value.substr(0, compression));
  auto right = parseSide(value.substr(compression + 2));
  if (left.size() + right.size() >= 8) throw std::invalid_argument("IPv6 压缩标记必须替换至少一个分组");
  std::vector<std::uint16_t> groups;
  groups.reserve(8);
  groups.insert(groups.end(), left.begin(), left.end());
  groups.insert(groups.end(), 8 - left.size() - right.size(), 0);
  groups.insert(groups.end(), right.begin(), right.end());
  return groups;
}

std::string formatIPv6(const std::vector<std::uint16_t>& groups) {
  std::size_t bestStart = 8;
  std::size_t bestLength = 1;
  for (std::size_t index = 0; index < groups.size();) {
    if (groups[index] != 0) {
      ++index;
      continue;
    }
    const auto start = index;
    while (index < groups.size() && groups[index] == 0) ++index;
    const auto length = index - start;
    if (length > bestLength) {
      bestStart = start;
      bestLength = length;
    }
  }

  std::string result;
  for (std::size_t index = 0; index < groups.size(); ++index) {
    if (index == bestStart) {
      result += "::";
      index += bestLength - 1;
      continue;
    }
    if (!result.empty() && result.back() != ':') result.push_back(':');
    char buffer[5]{};
    const auto converted = std::to_chars(buffer, buffer + sizeof(buffer), groups[index], 16);
    result.append(buffer, converted.ptr);
  }
  return result;
}

std::string normalizeIPv4(std::string_view value) {
  std::array<unsigned int, 4> octets{};
  std::size_t start = 0;
  for (std::size_t index = 0; index <= 4; ++index) {
    const auto end = value.find('.', start);
    if (index == 4 || (end == std::string_view::npos && index != 3)) {
      throw std::invalid_argument("IPv4 地址必须包含四个八位组");
    }
    const auto token = value.substr(start, end == std::string_view::npos ? value.size() - start : end - start);
    if (token.empty() || token.size() > 3) throw std::invalid_argument("IPv4 八位组无效");
    auto [ptr, ec] = std::from_chars(token.data(), token.data() + token.size(), octets[index], 10);
    if (ec != std::errc{} || ptr != token.data() + token.size() || octets[index] > 255) {
      throw std::invalid_argument("IPv4 八位组无效");
    }
    if (end == std::string_view::npos) break;
    start = end + 1;
  }
  return std::to_string(octets[0]) + "." + std::to_string(octets[1]) + "."
      + std::to_string(octets[2]) + "." + std::to_string(octets[3]);
}

void appendJsonString(std::string_view value, std::string& output) {
  static constexpr char hex[] = "0123456789abcdef";
  output.push_back('"');
  for (const auto character : value) {
    const auto byte = static_cast<unsigned char>(character);
    switch (character) {
      case '"': output += "\\\""; break;
      case '\\': output += "\\\\"; break;
      case '\b': output += "\\b"; break;
      case '\f': output += "\\f"; break;
      case '\n': output += "\\n"; break;
      case '\r': output += "\\r"; break;
      case '\t': output += "\\t"; break;
      default:
        if (byte < 0x20U) {
          output += "\\u00";
          output.push_back(hex[(byte >> 4U) & 0x0fU]);
          output.push_back(hex[byte & 0x0fU]);
        } else {
          output.push_back(character);
        }
    }
  }
  output.push_back('"');
}

void appendJsonStringArray(const std::vector<std::string>& values, std::string& output) {
  output.push_back('[');
  for (std::size_t index = 0; index < values.size(); ++index) {
    if (index != 0) output.push_back(',');
    appendJsonString(values[index], output);
  }
  output.push_back(']');
}

std::string encodeSnapshots(const std::vector<NetworkCapabilitySnapshot>& snapshots) {
  std::string output;
  output.push_back('[');
  for (std::size_t index = 0; index < snapshots.size(); ++index) {
    if (index != 0) output.push_back(',');
    const auto& snapshot = snapshots[index];
    output += "{\"limitations\":";
    appendJsonStringArray(snapshot.limitations, output);
    output += ",\"operations\":";
    appendJsonStringArray(snapshot.operations, output);
    output += ",\"provider\":{\"capabilities\":";
    appendJsonStringArray(snapshot.provider.capabilities, output);
    output += ",\"limitations\":";
    appendJsonStringArray(snapshot.provider.limitations, output);
    output += ",\"mode\":";
    output += std::to_string(static_cast<std::int32_t>(snapshot.provider.mode));
    output += ",\"name\":";
    appendJsonString(snapshot.provider.name, output);
    output += ",\"transportSemantics\":";
    if (snapshot.provider.transportSemantics.has_value()) {
      output += std::to_string(static_cast<std::int32_t>(*snapshot.provider.transportSemantics));
    } else {
      output += "null";
    }
    output += ",\"version\":";
    if (snapshot.provider.version.has_value()) {
      appendJsonString(*snapshot.provider.version, output);
    } else {
      output += "null";
    }
    output += "},\"unit\":";
    appendJsonString(snapshot.unit, output);
    output.push_back('}');
  }
  output.push_back(']');
  return output;
}

ofsn_status_t authorizeInfo(const ofsn_context_t* auth) noexcept {
  if (auth == nullptr) return OFSN_ERR_PERMISSION_DENIED;
  try {
    const auto permission = network::pal::networkOperationPermission(
        network::pal::NetworkUnitId::Capability, "info");
    std::int32_t allowed = 0;
    const auto status = ofsn_context_has_permission(
        auth, permission.data(), static_cast<std::uint64_t>(permission.size()), &allowed);
    if (status != OFSN_OK) return status;
    return allowed != 0 ? OFSN_OK : OFSN_ERR_PERMISSION_DENIED;
  } catch (const network::pal::NetworkProviderError& error) {
    return error.status();
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

}  // namespace

IPAddress NetworkCore::normalizeIPAddress(IPAddress address) const {
  validateText(address.value, "IP address");
  if (address.family == IPFamily::IPv4) {
    if (address.scopeId.has_value()) throw std::invalid_argument("IPv4 地址不得带 scope id");
    address.value = normalizeIPv4(address.value);
    return address;
  }
  if (address.family != IPFamily::IPv6) throw std::invalid_argument("IP 地址 family 无效");
  address.value = formatIPv6(parseIPv6Groups(address.value));
  return address;
}

IPEndpoint NetworkCore::normalizeEndpoint(IPEndpoint endpoint, bool allowZeroPort) const {
  endpoint.address = normalizeIPAddress(std::move(endpoint.address));
  if (!allowZeroPort && endpoint.port == 0) throw std::invalid_argument("endpoint port 不得为零");
  return endpoint;
}

NetworkProviderIdentity NetworkCore::normalizeProviderIdentity(NetworkProviderIdentity identity) const {
  if (identity.mode == NetworkProviderMode::Auto) {
    throw std::invalid_argument("Provider identity 的 mode 必须已解析");
  }
  validateSafeText(identity.name, "provider name");
  if (identity.version.has_value()) validateSafeText(*identity.version, "provider version");
  sortUnique(identity.capabilities, "provider capability", true);
  sortUnique(identity.limitations, "provider limitation", true);
  return identity;
}

NetworkOperationOptions NetworkCore::normalizeOperationOptions(NetworkOperationOptions options) const {
  if (options.timeoutMs == 0) return options;
  return options;
}

NetworkErrorInfo NetworkCore::normalizeErrorInfo(NetworkErrorInfo error) const {
  validateSafeText(error.operation, "error operation");
  if (error.provider.has_value()) error.provider = normalizeProviderIdentity(std::move(*error.provider));
  if (error.detail.has_value()) validateSafeText(*error.detail, "error detail", true);
  return error;
}

NetworkCapabilitySnapshot NetworkCore::normalizeSnapshot(NetworkCapabilitySnapshot snapshot) const {
  const auto unit = network::pal::networkUnitId(snapshot.unit);
  snapshot.provider = normalizeProviderIdentity(std::move(snapshot.provider));
  sortUnique(snapshot.operations, "capability operation", true);
  const auto declared = network::pal::networkUnitOperations(unit);
  for (const auto& operation : snapshot.operations) {
    if (std::find(declared.begin(), declared.end(), operation) == declared.end()) {
      throw std::invalid_argument("capability operation 未在 Provider unit 契约中声明");
    }
  }
  sortUnique(snapshot.limitations, "capability limitation", true);
  return snapshot;
}

NetworkHeaders NetworkCore::normalizeHeaders(NetworkHeaders headers) const {
  for (auto& header : headers.entries) {
    validateSafeText(header.name, "header name");
    validateSafeText(header.value, "header value", true);
  }
  return headers;
}

NetworkMessage NetworkCore::normalizeMessage(NetworkMessage message) const {
  if (message.kind == NetworkMessageKind::Text) {
    if (!message.text.has_value() || message.data.has_value()) {
      throw std::invalid_argument("text message 必须恰好包含 text");
    }
    validateText(*message.text, "message text", true);
    return message;
  }
  if (message.kind == NetworkMessageKind::Binary) {
    if (!message.data.has_value() || message.text.has_value()) {
      throw std::invalid_argument("binary message 必须恰好包含 data");
    }
    return message;
  }
  throw std::invalid_argument("message kind 无效");
}

ofsn_status_t info(
    const ofsn_context_t* auth,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0;
  if (out_buf == nullptr && out_cap != 0) return OFSN_ERR_NULL_PTR;
  const auto authorizationStatus = authorizeInfo(auth);
  if (authorizationStatus != OFSN_OK) return authorizationStatus;

  try {
    const auto permission = network::pal::networkOperationPermission(
        network::pal::NetworkUnitId::Capability, "info");
#if defined(__EMSCRIPTEN__)
    const network::pal::NetworkPlatform platform = network::pal::NetworkPlatform::StandardWeb;
    const network::pal::NetworkProviderMode requested = network::pal::NetworkProviderMode::Auto;
    const std::vector<network::pal::NetworkProviderMode> allowedModes{
        network::pal::NetworkProviderMode::Browser};
#else
    const network::pal::NetworkPlatform platform = network::pal::NetworkPlatform::Native;
    const network::pal::NetworkProviderMode requested = network::pal::NetworkProviderMode::Native;
    const std::vector<network::pal::NetworkProviderMode> allowedModes{
        network::pal::NetworkProviderMode::Native};
#endif
    const network::pal::NetworkProviderAuthorization authorization{
        {std::string(permission)}, allowedModes,
        network::pal::NetworkPlacement::Local};
#if defined(__EMSCRIPTEN__)
    const network::pal::NetworkProviderResolver resolver;
#elif defined(OFSL_NETWORK_NATIVE_PROVIDER_UNIT_CAPABILITY)
    // WHY：Capability target 只声明本 target 已编译的 Native provider，不代替 DNS 等其它 unit 宣称可用。
    const network::pal::NetworkProviderResolver resolver({{
        network::pal::NetworkProviderMode::Native, true}});
#else
    const network::pal::NetworkProviderResolver resolver;
#endif
    const auto decision = resolver.resolve(
        network::pal::NetworkUnitId::Capability,
        platform,
        requested,
        authorization);
    if (decision.status != OFSN_OK) return decision.status;

    const network::pal::NetworkProviderFactory factory;
    auto provider = factory.create(network::pal::NetworkUnitId::Capability, auth, decision);
    NetworkCore core;
    const auto snapshot = core.normalizeSnapshot(provider->capabilities());
    const auto encodedSnapshots = encodeSnapshots({snapshot});
    provider->dispose();

    const auto required = static_cast<std::uint64_t>(encodedSnapshots.size());
    *out_len = required;
    if (out_cap < required) return OFSN_ERR_BUFFER_TOO_SMALL;
    if (required != 0) std::memcpy(out_buf, encodedSnapshots.data(), encodedSnapshots.size());
    return OFSN_OK;
  } catch (const network::pal::NetworkProviderError& error) {
    return error.status();
  } catch (const std::invalid_argument&) {
    return OFSN_ERR_INVALID_ARG;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

}  // namespace ofsl::network_capability
