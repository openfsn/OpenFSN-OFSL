#include "network_capability_core.h"
#include "ofsn_context.h"

#include <cstddef>
#include <cstdint>
#include <iostream>
#include <optional>
#include <stdexcept>
#include <string>
#include <vector>

using namespace ofsl::network_capability;

template <typename Function>
void expectInvalid(Function&& function, const char* label) {
  try {
    function();
  } catch (const std::invalid_argument&) {
    return;
  }
  throw std::runtime_error(std::string(label) + " 未拒绝");
}

int main() {
  try {
    NetworkCore core;
    namespace pal = ofsl::network::pal;

    const auto ipv4 = core.normalizeIPAddress({IPFamily::IPv4, "001.002.003.004", std::nullopt});
    if (ipv4.value != "1.2.3.4") throw std::runtime_error("IPv4 归一化错误");
    const auto ipv6 = core.normalizeIPAddress({IPFamily::IPv6, "2001:0DB8:0:0:0:0:0:1", std::nullopt});
    if (ipv6.value != "2001:db8::1") throw std::runtime_error("IPv6 归一化错误");

    auto provider = core.normalizeProviderIdentity({
        NetworkProviderMode::Native,
        "native",
        std::optional<std::string>("1.0"),
        {"z", "a", "a"},
        {"stable", "stable"},
        std::optional<NetworkTransportSemantics>(NetworkTransportSemantics::Native),
    });
    if (provider.capabilities != std::vector<std::string>{"a", "z"}
        || provider.limitations != std::vector<std::string>{"stable"}) {
      throw std::runtime_error("Provider 列表归一化错误");
    }
    expectInvalid([&] {
      core.normalizeProviderIdentity({NetworkProviderMode::Native, "https://host/?token=secret", std::nullopt, {}, {}, std::nullopt});
    }, "Provider URL query token");
    expectInvalid([&] {
      core.normalizeProviderIdentity({NetworkProviderMode::Native, "native", std::optional<std::string>("https://host/?api_key=secret"), {}, {}, std::nullopt});
    }, "Provider URL query key");
    expectInvalid([&] {
      core.normalizeProviderIdentity({NetworkProviderMode::Native, "native", std::nullopt, {"secret=secret"}, {}, std::nullopt});
    }, "Provider capability secret");
    expectInvalid([&] {
      core.normalizeErrorInfo({1, "connect", false, std::nullopt, std::optional<std::string>("password=secret")});
    }, "error detail password");
    expectInvalid([&] {
      core.normalizeErrorInfo({1, "connect", false, std::nullopt, std::optional<std::string>("https://host/?secret=secret")});
    }, "error detail URL query secret");

    const auto text = core.normalizeMessage({NetworkMessageKind::Text, std::optional<std::string>("hello"), std::nullopt});
    if (!text.text.has_value() || text.data.has_value()) throw std::runtime_error("text message invariant 错误");
    const auto binary = core.normalizeMessage({NetworkMessageKind::Binary, std::nullopt, std::optional<NetworkBytes>(NetworkBytes{std::byte{1}})});
    if (!binary.data.has_value() || binary.text.has_value()) throw std::runtime_error("binary message invariant 错误");
    expectInvalid([&] {
      core.normalizeMessage({NetworkMessageKind::Text, std::optional<std::string>("text"), std::optional<NetworkBytes>(NetworkBytes{std::byte{1}})});
    }, "text message exactly-one");
    expectInvalid([&] {
      core.normalizeMessage({NetworkMessageKind::Text, std::nullopt, std::nullopt});
    }, "text message missing payload");
    expectInvalid([&] {
      core.normalizeMessage({NetworkMessageKind::Binary, std::nullopt, std::nullopt});
    }, "binary message missing payload");
    expectInvalid([&] {
      core.normalizeMessage({static_cast<NetworkMessageKind>(99), std::nullopt, std::nullopt});
    }, "unknown message kind");

    std::uint64_t required = 0;
    if (info(nullptr, nullptr, 0, &required) != OFSN_ERR_PERMISSION_DENIED || required != 0) {
      throw std::runtime_error("info null context 未 fail-closed");
    }

    const std::string deniedPermissions = "[]";
    ofsn_context_t* deniedContext = nullptr;
    if (ofsn_context_create_from_json(
            reinterpret_cast<const std::uint8_t*>(deniedPermissions.data()),
            deniedPermissions.size(), &deniedContext) != OFSN_OK) {
      throw std::runtime_error("denied context 创建失败");
    }
    if (info(deniedContext, nullptr, 0, &required) != OFSN_ERR_PERMISSION_DENIED || required != 0) {
      throw std::runtime_error("info denied context 未 fail-closed");
    }
    const pal::NetworkProviderAuthorization forgedAuthorization{
        {"network.capability.read"}, {pal::NetworkProviderMode::Native}, pal::NetworkPlacement::Local};
#if defined(OFSL_NETWORK_NATIVE_PROVIDER_UNIT_CAPABILITY)
    const pal::NetworkProviderResolver forgedResolver({{pal::NetworkProviderMode::Native, true}});
#else
    const pal::NetworkProviderResolver forgedResolver;
#endif
    const auto forgedDecision = forgedResolver.resolve(
        pal::NetworkUnitId::Capability, pal::NetworkPlatform::Native,
        pal::NetworkProviderMode::Native, forgedAuthorization);
    try {
      const pal::NetworkProviderFactory forgedFactory;
      auto leakedProvider = forgedFactory.create(
          pal::NetworkUnitId::Capability, deniedContext, forgedDecision);
      (void)leakedProvider;
      throw std::runtime_error("伪造 Provider decision 绕过了真实 context");
    } catch (const pal::NetworkProviderError& error) {
      if (error.status() != OFSN_ERR_PERMISSION_DENIED) throw;
    }
    ofsn_context_destroy(deniedContext);

    const std::string allowedPermissions = "[\"network.capability.read\"]";
    ofsn_context_t* allowedContext = nullptr;
    if (ofsn_context_create_from_json(
            reinterpret_cast<const std::uint8_t*>(allowedPermissions.data()),
            allowedPermissions.size(), &allowedContext) != OFSN_OK) {
      throw std::runtime_error("allowed context 创建失败");
    }

    const pal::NetworkProviderAuthorization capabilityAuthorization{
        {"network.capability.read"}, {pal::NetworkProviderMode::Native}, pal::NetworkPlacement::Local};
    const pal::NetworkProviderResolver defaultResolver;
#if defined(OFSL_NETWORK_NATIVE_PROVIDER_UNIT_CAPABILITY)
    const pal::NetworkProviderResolver capabilityResolver({{pal::NetworkProviderMode::Native, true}});
#else
    const pal::NetworkProviderResolver capabilityResolver;
#endif
    const auto capabilityDecision = capabilityResolver.resolve(
        pal::NetworkUnitId::Capability, pal::NetworkPlatform::Native,
        pal::NetworkProviderMode::Native, capabilityAuthorization);
    if (capabilityDecision.status != OFSN_OK
        || capabilityDecision.authorizedOperations != std::vector<std::string>{"info"}) {
      throw std::runtime_error("已实现 capability Provider 未被选择");
    }
    const pal::NetworkProviderFactory providerFactory;
    auto capabilityProvider = providerFactory.create(
        pal::NetworkUnitId::Capability, allowedContext, capabilityDecision);
    const auto capabilitySnapshot = capabilityProvider->capabilities();
    if (capabilitySnapshot.unit != "network_capability"
        || capabilitySnapshot.operations != std::vector<std::string>{"info"}) {
      throw std::runtime_error("Provider snapshot 未按授权 operation 过滤");
    }
    capabilityProvider->dispose();

    const pal::NetworkProviderAuthorization dnsAuthorization{
        {"network.dns.resolve"}, {pal::NetworkProviderMode::Native}, pal::NetworkPlacement::Local};
    const auto unavailableDns = defaultResolver.resolve(
        pal::NetworkUnitId::DNS, pal::NetworkPlatform::Native,
        pal::NetworkProviderMode::Native, dnsAuthorization);
    if (unavailableDns.status != OFSN_ERR_NOT_SUPPORTED || unavailableDns.identity.has_value()) {
      throw std::runtime_error("未实现 DNS unit 被错误报告为可用");
    }

    const pal::NetworkProviderResolver gatewayResolver({{pal::NetworkProviderMode::WebTransportGateway, true}});
    const pal::NetworkProviderAuthorization gatewayAuthorization{
        {"network.capability.read"}, {pal::NetworkProviderMode::WebTransportGateway},
        pal::NetworkPlacement::Gateway};
    const auto unavailableGateway = gatewayResolver.resolve(
        pal::NetworkUnitId::Capability, pal::NetworkPlatform::StandardWeb,
        pal::NetworkProviderMode::WebTransportGateway, gatewayAuthorization);
    if (unavailableGateway.status != OFSN_ERR_NOT_SUPPORTED || unavailableGateway.identity.has_value()) {
      throw std::runtime_error("未实现 Gateway 被错误报告为可用");
    }

    if (info(allowedContext, nullptr, 0, &required) != OFSN_ERR_BUFFER_TOO_SMALL || required == 0) {
      throw std::runtime_error("info length query 错误");
    }
    std::vector<std::uint8_t> buffer(required);
    std::uint64_t written = 0;
    if (info(allowedContext, buffer.data(), buffer.size(), &written) != OFSN_OK || written != required) {
      throw std::runtime_error("info carrier 写入错误");
    }
    const std::string json(reinterpret_cast<const char*>(buffer.data()), static_cast<std::size_t>(written));
    if (!json.starts_with("[{\"limitations\":")
        || json.find("\"provider\":{\"capabilities\":") == std::string::npos
        || json.find("\"transportSemantics\":") > json.find("\"version\":")) {
      throw std::runtime_error("info JSON 未使用 UTF-8 key canonical order");
    }
    if (json.find("\"unit\":\"network_capability\"") == std::string::npos
        || json.find("\"name\":\"ofsl-native\"") == std::string::npos
        || json.find("\"operations\":[\"info\"]") == std::string::npos
        || json.find("ofsl-network-capability") != std::string::npos) {
      throw std::runtime_error("info 未消费 PAL Provider typed snapshot");
    }
    std::vector<std::uint8_t> shortBuffer(required - 1);
    std::uint64_t shortRequired = 0;
    if (info(allowedContext, shortBuffer.data(), shortBuffer.size(), &shortRequired) != OFSN_ERR_BUFFER_TOO_SMALL
        || shortRequired != required) {
      throw std::runtime_error("info short buffer 错误");
    }
    ofsn_context_destroy(allowedContext);

    std::cout << "NETWORK_CORE_HARNESS_GREEN\n";
    return 0;
  } catch (const std::exception& error) {
    std::cerr << error.what() << '\n';
    return 2;
  }
}
