#include <OpenFSN/OFSL/WebSocket.hpp>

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
    std::cerr << "用法：ofsl_network_websocket_example --ci-json\n";
    return 2;
  }
  const char* stage = "initialize";
  try {
    const Context allowed{"[\"network.websocket.connect\",\"network.websocket.read\",\"network.websocket.write\",\"network.websocket.close\"]"};
    const auto context = openfsn::network_websocket::OfslContext(allowed.handle);
    openfsn::network_websocket::WebSocketConnectOptions options;
    options.timeoutMs = 30000;
    options.subprotocols = {};
    options.maxMessageBytes = 65536;
    const openfsn::network_capability::NetworkOperationOptions operationOptions{30000, openfsn::nullopt};
    const openfsn::network_websocket::WebSocketReadOptions readOptions{30000, 65536};
    stage = "connect";
    auto connectionRes = openfsn::network_websocket::WebSocket::connect(
        context,
        "ws://127.0.0.1:39004/echo", options);
    if (!connectionRes.ok()) {
      std::cerr << "WebSocket 示例执行失败（" << stage << "）：" << connectionRes.name() << ": " << connectionRes.message() << '\n';
      return 1;
    }
    auto& connection = connectionRes.value();
    stage = "write";
    const auto writeRes = connection.write(context, openfsn::network_capability::NetworkMessage{
        openfsn::network_capability::NetworkMessageText{"ofsl-websocket-echo"}}, operationOptions);
    if (!writeRes.ok()) {
      connection.dispose();
      std::cerr << "WebSocket 示例执行失败（" << stage << "）：" << writeRes.name() << ": " << writeRes.message() << '\n';
      return 1;
    }
    stage = "read";
    const auto replyRes = connection.read(context, readOptions);
    if (!replyRes.ok()) {
      connection.dispose();
      std::cerr << "WebSocket 示例执行失败（" << stage << "）：" << replyRes.name() << ": " << replyRes.message() << '\n';
      return 1;
    }
    const auto* text = openfsn::get_if<openfsn::network_capability::NetworkMessageText>(&replyRes.value());
    stage = "info";
    const auto infoRes = connection.info(context);
    if (!infoRes.ok()) {
      connection.dispose();
      std::cerr << "WebSocket 示例执行失败（" << stage << "）：" << infoRes.name() << ": " << infoRes.message() << '\n';
      return 1;
    }
    const bool passed = text != nullptr && text->text == "ofsl-websocket-echo"
        && infoRes.value().state == openfsn::network_websocket::WebSocketConnectionState::OPEN;
    stage = "close";
    const auto closeRes = connection.close(context, static_cast<uint16_t>(1000), openfsn::String("done"));
    stage = "dispose";
    connection.dispose();
    if (!closeRes.ok()) {
      std::cerr << "WebSocket 示例执行失败（close）：" << closeRes.name() << ": " << closeRes.message() << '\n';
      return 1;
    }
    std::cout << R"({"schemaVersion":"ofsl-network-example@1","unit":"network_websocket","runtime":"native-cpp","caseId":"NET-WS-CONNECT-001","status":)"
              << (passed ? R"("pass")" : R"("fail")") << "}\n";
    return passed ? 0 : 1;
  } catch (const std::exception& error) {
    std::cerr << "WebSocket 示例执行失败（" << stage << "）：" << error.what() << '\n';
    return 1;
  }
}
