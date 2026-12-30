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
    openfsn::network_server::NetworkListenOptions options{};
    options.protocol = openfsn::network_server::NetworkServerProtocol::TCP;
    options.endpoint = {{openfsn::network_capability::IPFamily::IPV4, "127.0.0.1", std::nullopt}, 0};
    options.placement = openfsn::network_server::NetworkServerPlacement::LOCAL;
    options.limits = openfsn::network_server::NetworkServerLimits{8, 65536, std::nullopt, 1000};
    auto listener = openfsn::network_server::Server::listen(
        openfsn::network_server::OfslContext(allowed.handle), options);
    const auto info = listener.info(openfsn::network_server::OfslContext(allowed.handle));
    listener.dispose();
    const bool passed = info.state == openfsn::network_server::NetworkListenerState::LISTENING;
    std::cout << R"({"schemaVersion":"ofsl-network-example@1","unit":"network_server","runtime":"native-cpp","caseId":"NET-SRV-LISTEN-001","status":)"
              << (passed ? R"("pass")" : R"("fail")") << R"(,"port":)" << info.endpoint.port << "}\n";
    return passed ? 0 : 1;
  } catch (const std::exception& error) {
    std::cerr << "Server 示例执行失败：" << error.what() << '\n';
    return 1;
  }
}
