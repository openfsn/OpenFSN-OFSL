#include <OpenFSN/OFSL/TCP.hpp>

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
    std::cerr << "用法：ofsl_network_tcp_example --ci-json\n";
    return 2;
  }
  try {
    const Context allowed{"[\"network.tcp.connect\",\"network.tcp.read\",\"network.tcp.write\"]"};
    const auto context = openfsn::network_tcp::OfslContext(allowed.handle);
    const openfsn::network_capability::IPEndpoint endpoint{
        {openfsn::network_capability::IPFamily::IPV4, "127.0.0.1", openfsn::nullopt}, 39001};
    const openfsn::network_tcp::TCPConnectOptions connectOptions{
        30000, openfsn::nullopt, true, openfsn::nullopt};
    const openfsn::network_capability::NetworkOperationOptions operationOptions{30000, openfsn::nullopt};
    auto socketRes = openfsn::network_tcp::TCP::connect(
        context, endpoint, connectOptions);
    if (!socketRes.ok()) {
      std::cerr << "TCP 示例执行失败：" << socketRes.name() << ": " << socketRes.message() << '\n';
      return 1;
    }
    auto& socket = socketRes.value();
    const auto infoRes = socket.info(context);
    if (!infoRes.ok()) {
      socket.dispose();
      std::cerr << "TCP 示例执行失败：" << infoRes.name() << ": " << infoRes.message() << '\n';
      return 1;
    }
    const openfsn::StringView payload("ofsl-tcp-echo");
    const auto writtenRes = socket.write(
        context, openfsn::ByteSpan(payload), operationOptions);
    if (!writtenRes.ok()) {
      socket.dispose();
      std::cerr << "TCP 示例执行失败：" << writtenRes.name() << ": " << writtenRes.message() << '\n';
      return 1;
    }
    const auto replyRes = socket.read(context, 4096, operationOptions);
    socket.dispose();
    if (!replyRes.ok()) {
      std::cerr << "TCP 示例执行失败：" << replyRes.name() << ": " << replyRes.message() << '\n';
      return 1;
    }
    const auto& info = infoRes.value();
    const auto& reply = replyRes.value();
    const bool passed = info.state == openfsn::network_capability::NetworkResourceState::OPEN
        && writtenRes.value() > 0 && !reply.empty();
    std::cout << R"({"schemaVersion":"ofsl-network-example@1","unit":"network_tcp","runtime":"native-cpp","caseId":"NET-TCP-CONNECT-001","status":)"
              << (passed ? R"("pass")" : R"("fail")") << R"(,"bytes":)" << reply.size() << "}\n";
    return passed ? 0 : 1;
  } catch (const std::exception& error) {
    std::cerr << "TCP 示例执行失败：" << error.what() << '\n';
    return 1;
  }
}
