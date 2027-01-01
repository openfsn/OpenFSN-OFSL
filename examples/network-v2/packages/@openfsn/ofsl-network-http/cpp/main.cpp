#include <OpenFSN/OFSL/HTTP.hpp>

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
    std::cerr << "用法：ofsl_network_http_example --ci-json\n";
    return 2;
  }
  try {
    const Context allowed{"[\"network.http.execute\",\"network.http.open\",\"network.http.read\",\"network.http.write\"]"};
    openfsn::network_http::HTTPRequest request;
    request.method = "GET";
    request.url = "http://127.0.0.1:39003/hello";
    request.headers = openfsn::network_capability::NetworkHeaders{};
    request.headers->entries.push({"accept", "text/plain"});
    openfsn::network_http::HTTPExecuteOptions options;
    options.timeoutMs = 30000;
    options.maxResponseBytes = 65536;
    options.redirect = openfsn::network_http::HTTPRedirectMode::MANUAL;
    const auto responseRes = openfsn::network_http::HTTP::execute(
        openfsn::network_http::OfslContext(allowed.handle), request, openfsn::ByteSpan{}, options);
    if (!responseRes.ok()) {
      std::cerr << "HTTP 示例执行失败：" << responseRes.name() << ": " << responseRes.message() << '\n';
      return 1;
    }
    const auto& response = responseRes.value();
    const bool passed = response.head.status >= 200 && response.head.status < 300;
    std::cout << R"({"schemaVersion":"ofsl-network-example@1","unit":"network_http","runtime":"native-cpp","caseId":"NET-HTTP-EXECUTE-001","status":)"
              << (passed ? R"("pass")" : R"("fail")") << R"(,"statusCode":)" << response.head.status
              << R"(,"bytes":)" << response.body.size() << "}\n";
    return passed ? 0 : 1;
  } catch (const std::exception& error) {
    std::cerr << "HTTP 示例执行失败：" << error.what() << '\n';
    return 1;
  }
}
