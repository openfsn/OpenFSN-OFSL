#include <OpenFSN/OFSL/Server.hpp>

#include <cstdint>
#include <iostream>
#include <stdexcept>
#include <string>
#include <string_view>

namespace {

struct Context final {
  ofsn_context_t* handle = nullptr;

  explicit Context(std::string_view permissions) {
    const auto status = ofsn_context_create_from_json(
        reinterpret_cast<const std::uint8_t*>(permissions.data()), permissions.size(), &handle);
    if (status != OFSN_OK || handle == nullptr) {
      ofsn_context_destroy(handle);
      throw std::runtime_error("无法创建 Network context");
    }
  }

  ~Context() { ofsn_context_destroy(handle); }
  Context(const Context&) = delete;
  Context& operator=(const Context&) = delete;
};

}  // namespace

int main(int argc, char** argv) {
  if (argc != 2 || std::string_view(argv[1]) != "--ci-json") {
    std::cerr << "用法：ofsl_network_server_example --ci-json\n";
    return 2;
  }
  try {
    const Context allowed{"[\"network.server.listen\",\"network.server.accept\",\"network.server.read\",\"network.server.write\",\"network.server.close\"]"};
    const auto context = openfsn::network_server::OfslContext(allowed.handle);
    openfsn::network_server::NetworkListenOptions options{};
    options.protocol = openfsn::network_server::NetworkServerProtocol::TCP;
    options.endpoint = {{openfsn::network_capability::IPFamily::IPV4, "127.0.0.1", openfsn::nullopt}, 0};
    options.placement = openfsn::network_server::NetworkServerPlacement::LOCAL;
    options.limits = openfsn::network_server::NetworkServerLimits{8, 65536, openfsn::nullopt, 1000};
    auto listenerRes = openfsn::network_server::Server::listen(context, options);
    if (!listenerRes.ok()) {
      std::cerr << "Server 示例执行失败：" << listenerRes.name() << ": " << listenerRes.message() << '\n';
      return 1;
    }
    auto& listener = listenerRes.value();
    const auto infoRes = listener.info(context);
    listener.dispose();
    if (!infoRes.ok()) {
      std::cerr << "Server 示例执行失败：" << infoRes.name() << ": " << infoRes.message() << '\n';
      return 1;
    }
    const auto& info = infoRes.value();
    const bool passed = info.state == openfsn::network_server::NetworkListenerState::LISTENING;
    std::cout << R"({"schemaVersion":"ofsl-network-example@1","unit":"network_server","runtime":"native-cpp","caseId":"NET-SRV-LISTEN-001","status":)"
              << (passed ? R"("pass")" : R"("fail")") << R"(,"port":)" << info.endpoint.port << "}\n";
    return passed ? 0 : 1;
  } catch (const std::exception& error) {
    std::cerr << "Server 示例执行失败：" << error.what() << '\n';
    return 1;
  }
}
