#include <OpenFSN/OFSL/HTTP.hpp>
#include <OpenFSN/OFSL/WebSocket.hpp>

#include <algorithm>
#include <cctype>
#include <chrono>
#include <cstdint>
#include <exception>
#include <iostream>
#include <optional>
#include <sstream>
#include <stdexcept>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

namespace {

constexpr std::string_view kDefaultPermissions =
    "[\"network.http.execute\",\"network.http.open\",\"network.http.read\",\"network.http.write\","
    "\"network.http.close\",\"network.websocket.connect\",\"network.websocket.read\","
    "\"network.websocket.write\",\"network.websocket.close\"]";

struct ClientInputError final : std::runtime_error {
  ClientInputError(std::int32_t statusCode, std::string statusName, std::string message)
      : std::runtime_error(std::move(message)), code(statusCode), name(std::move(statusName)) {}

  std::int32_t code;
  std::string name;
};

struct Arguments final {
  bool ciJson = false;
  std::string vectorId;
  std::string vectorDigest;
  std::string httpEndpoint;
  std::string wsEndpoint;
  std::string transport;
  std::string caseId = "NET-CHAT-HTTP-MSG-ACK-001";
};

struct Projection final {
  std::string caseId;
  std::string transport;
  std::string method = "GET";
  std::string route = "/chat/health";
  std::vector<std::pair<std::string, std::string>> headers;
  std::vector<std::string> frames;
  std::string permissionsJson{kDefaultPermissions};
  std::string rawBytesHex;
  std::optional<std::uint64_t> messageLimit;
  std::optional<std::uint16_t> closeCode;
  std::string closeReason;
  std::uint32_t delayMsAfterFrame = 0;
  std::uint32_t holdMsAfterJoin = 0;
};

struct RunResult final {
  std::string outcome = "success";
  std::optional<std::int32_t> errorCode;
    std::string errorName;
    std::string errorMessage;
    std::string applicationErrorCode;
    std::string applicationErrorWire;
    std::vector<std::string> transcript;
  std::string sessionState;
  std::string clientId;
  std::string state;
  std::optional<std::uint16_t> closeCode;
};

struct Context final {
  ofsn_context_t* handle = nullptr;

  explicit Context(std::string_view permissions) {
    const auto status = ofsn_context_create_from_json(
        reinterpret_cast<const std::uint8_t*>(permissions.data()), permissions.size(), &handle);
    if (status != OFSN_OK || handle == nullptr) {
      ofsn_context_destroy(handle);
      throw ClientInputError(static_cast<std::int32_t>(status), ofsn_status_name_get(status),
          "无法创建 Network context");
    }
  }

  ~Context() { ofsn_context_destroy(handle); }
  Context(const Context&) = delete;
  Context& operator=(const Context&) = delete;
};

std::string trim(std::string value) {
  while (!value.empty() && std::isspace(static_cast<unsigned char>(value.front()))) value.erase(value.begin());
  while (!value.empty() && std::isspace(static_cast<unsigned char>(value.back()))) value.pop_back();
  return value;
}

bool startsWith(std::string_view value, std::string_view prefix) {
  return value.size() >= prefix.size() && value.substr(0, prefix.size()) == prefix;
}

std::string jsonEscape(std::string_view value) {
  std::string escaped;
  escaped.reserve(value.size() + 8);
  for (const unsigned char character : value) {
    switch (character) {
      case '"': escaped += "\\\""; break;
      case '\\': escaped += "\\\\"; break;
      case '\n': escaped += "\\n"; break;
      case '\r': escaped += "\\r"; break;
      case '\t': escaped += "\\t"; break;
      default:
        if (character < 0x20U) {
          const char hex[] = "0123456789abcdef";
          escaped += "\\u00";
          escaped.push_back(hex[(character >> 4U) & 0x0fU]);
          escaped.push_back(hex[character & 0x0fU]);
        } else {
          escaped.push_back(static_cast<char>(character));
        }
    }
  }
  return escaped;
}

bool isSafeToken(std::string_view value) {
  if (value.empty()) return false;
  for (const unsigned char character : value) {
    if (!(std::isalnum(character) || character == '_' || character == '-')) return false;
  }
  return true;
}

bool validUtf8(const std::vector<std::uint8_t>& bytes) {
  std::size_t index = 0;
  while (index < bytes.size()) {
    const auto first = bytes[index++];
    std::size_t continuationCount = 0;
    std::uint32_t codePoint = 0;
    if (first <= 0x7fU) continue;
    if (first >= 0xc2U && first <= 0xdfU) {
      continuationCount = 1;
      codePoint = first & 0x1fU;
    } else if (first >= 0xe0U && first <= 0xefU) {
      continuationCount = 2;
      codePoint = first & 0x0fU;
    } else if (first >= 0xf0U && first <= 0xf4U) {
      continuationCount = 3;
      codePoint = first & 0x07U;
    } else {
      return false;
    }
    if (index + continuationCount > bytes.size()) return false;
    for (std::size_t offset = 0; offset < continuationCount; ++offset) {
      const auto next = bytes[index++];
      if ((next & 0xc0U) != 0x80U) return false;
      codePoint = (codePoint << 6U) | (next & 0x3fU);
    }
    if ((continuationCount == 2 && codePoint < 0x800U)
        || (continuationCount == 3 && codePoint < 0x10000U)
        || codePoint > 0x10ffffU
        || (codePoint >= 0xd800U && codePoint <= 0xdfffU)) return false;
  }
  return true;
}

std::vector<std::uint8_t> decodeHex(std::string_view hex) {
  if (hex.empty() || hex.size() % 2 != 0) throw ClientInputError(-2, "OFSN_ERR_INVALID_ARG", "rawBytesHex 长度无效");
  std::vector<std::uint8_t> bytes;
  bytes.reserve(hex.size() / 2);
  for (std::size_t index = 0; index < hex.size(); index += 2) {
    const auto nibble = [](char value) -> int {
      if (value >= '0' && value <= '9') return value - '0';
      if (value >= 'a' && value <= 'f') return value - 'a' + 10;
      if (value >= 'A' && value <= 'F') return value - 'A' + 10;
      return -1;
    };
    const int high = nibble(hex[index]);
    const int low = nibble(hex[index + 1]);
    if (high < 0 || low < 0) throw ClientInputError(-2, "OFSN_ERR_INVALID_ARG", "rawBytesHex 不是十六进制");
    bytes.push_back(static_cast<std::uint8_t>((high << 4) | low));
  }
  return bytes;
}

std::string permissionsJsonFromList(std::string_view value) {
  const auto permissions = trim(std::string(value));
  if (permissions.empty() || permissions == "[]") return "[]";
  if (!permissions.empty() && permissions.front() == '[') return permissions;
  std::string json = "[";
  std::size_t start = 0;
  bool first = true;
  while (start <= permissions.size()) {
    const auto end = permissions.find(',', start);
    const auto item = trim(permissions.substr(start, end == std::string::npos ? std::string::npos : end - start));
    if (!item.empty()) {
      if (!first) json += ",";
      json += "\"" + jsonEscape(item) + "\"";
      first = false;
    }
    if (end == std::string::npos) break;
    start = end + 1;
  }
  json += "]";
  return json;
}

void assignValue(std::string_view key, std::string value, Projection& projection) {
  value = trim(std::move(value));
  if (key == "CASE" || key == "CASE_ID") projection.caseId = std::string(value);
  else if (key == "TRANSPORT") projection.transport = std::string(value);
  else if (key == "METHOD") projection.method = std::string(value);
  else if (key == "ROUTE") projection.route = std::string(value);
  else if (key == "WIRE" || key == "FRAME") projection.frames.emplace_back(value);
  else if (key == "HEX_FRAME") {
    const auto bytes = decodeHex(value);
    if (!validUtf8(bytes)) throw ClientInputError(-2, "OFSN_ERR_INVALID_ARG", "聊天输入不是合法 UTF-8");
    projection.frames.emplace_back(reinterpret_cast<const char*>(bytes.data()), bytes.size());
  }
  else if (key == "RAW_HEX" || key == "RAW_BYTES_HEX") projection.rawBytesHex = std::string(value);
  else if (key == "RAW") projection.rawBytesHex = std::string(value);
  else if (key == "PERMISSIONS") projection.permissionsJson = permissionsJsonFromList(value);
  else if (key == "LIMIT" || key == "CHAT_MAX_MESSAGE_BYTES") projection.messageLimit = std::stoull(std::string(value));
  else if (key == "DELAY" || key == "DELAY_MS") {
    projection.delayMsAfterFrame = static_cast<std::uint32_t>(std::min<std::uint64_t>(std::stoull(std::string(value)), 5000));
  }
  else if (key == "HOLD" || key == "HOLD_MS") {
    projection.holdMsAfterJoin = static_cast<std::uint32_t>(std::min<std::uint64_t>(std::stoull(std::string(value)), 5000));
  }
  else if (key == "CLOSE") {
    std::istringstream stream{std::string(value)};
    std::uint16_t code = 1000;
    stream >> code;
    projection.closeCode = code;
    std::getline(stream, projection.closeReason);
    projection.closeReason = trim(projection.closeReason);
  }
}

Projection readProjection(const Arguments& arguments) {
  Projection projection;
  projection.caseId = arguments.caseId;
  projection.transport = arguments.transport.empty() ? "http" : arguments.transport;
  std::string line;
  while (std::getline(std::cin, line)) {
    line = trim(std::move(line));
    if (line.empty() || line == "END" || line == "STOP") continue;
    if (startsWith(line, "HEADER ")) {
      const auto value = line.substr(7);
      const auto split = value.find(':');
      const auto equal = value.find('=');
      const auto separator = split == std::string::npos ? equal : (equal == std::string::npos ? split : std::min(split, equal));
      if (separator == std::string::npos) throw ClientInputError(-2, "OFSN_ERR_INVALID_ARG", "HEADER 投影缺少分隔符");
      projection.headers.emplace_back(trim(value.substr(0, separator)), trim(value.substr(separator + 1)));
      continue;
    }
    const auto space = line.find(' ');
    const auto equal = line.find('=');
    if (space != std::string::npos) assignValue(line.substr(0, space), line.substr(space + 1), projection);
    else if (equal != std::string::npos) assignValue(line.substr(0, equal), line.substr(equal + 1), projection);
    else if (line == "HTTP" || line == "WEBSOCKET") projection.transport = line == "HTTP" ? "http" : "websocket";
  }
  projection.transport = trim(std::move(projection.transport));
  if (projection.transport != "http" && projection.transport != "websocket") {
    throw ClientInputError(-2, "OFSN_ERR_INVALID_ARG", "transport 只能是 http 或 websocket");
  }
  return projection;
}

Arguments parseArguments(int argc, char** argv) {
  Arguments arguments;
  std::vector<std::string> positional;
  for (int index = 1; index < argc; ++index) {
    const std::string_view argument(argv[index]);
    const auto requireValue = [&](std::string_view name) {
      if (index + 1 >= argc) throw ClientInputError(-2, "OFSN_ERR_INVALID_ARG", std::string(name) + " 缺少值");
      return std::string(argv[++index]);
    };
    if (argument == "--ci-json") arguments.ciJson = true;
    else if (argument == "--vector-id") arguments.vectorId = requireValue(argument);
    else if (argument == "--vector-digest") arguments.vectorDigest = requireValue(argument);
    else if (argument == "--http-endpoint") arguments.httpEndpoint = requireValue(argument);
    else if (argument == "--ws-endpoint") arguments.wsEndpoint = requireValue(argument);
    else if (argument == "--endpoint") arguments.httpEndpoint = arguments.wsEndpoint = requireValue(argument);
    else if (argument == "--transport") arguments.transport = requireValue(argument);
    else if (argument == "--case-id") arguments.caseId = requireValue(argument);
    else if (!argument.empty() && argument.front() == '-') throw ClientInputError(-2, "OFSN_ERR_INVALID_ARG", "未知命令行参数");
    else positional.emplace_back(argument);
  }
  if (arguments.vectorId.empty() && !positional.empty()) arguments.vectorId = positional[0];
  if (arguments.vectorDigest.empty() && positional.size() > 1) arguments.vectorDigest = positional[1];
  if (arguments.httpEndpoint.empty() && positional.size() > 2) arguments.httpEndpoint = positional[2];
  if (arguments.wsEndpoint.empty() && positional.size() > 2) arguments.wsEndpoint = positional[2];
  if (arguments.vectorId.empty() || arguments.vectorDigest.empty()) {
    throw ClientInputError(-2, "OFSN_ERR_INVALID_ARG", "必须提供 vectorId 和 vectorDigest");
  }
  if (arguments.httpEndpoint.empty() && arguments.wsEndpoint.empty()) {
    throw ClientInputError(-2, "OFSN_ERR_INVALID_ARG", "必须提供目标 endpoint");
  }
  if (arguments.wsEndpoint.empty()) arguments.wsEndpoint = arguments.httpEndpoint;
  if (arguments.httpEndpoint.empty()) arguments.httpEndpoint = arguments.wsEndpoint;
  return arguments;
}

std::string endpointWithRoute(std::string endpoint, std::string_view route) {
  if (route.empty()) return endpoint;
  if (endpoint.ends_with('/') && route.front() == '/') endpoint.pop_back();
  if (!endpoint.ends_with('/') && route.front() != '/') endpoint.push_back('/');
  endpoint += route;
  return endpoint;
}

bool validEndpoint(std::string_view endpoint, bool websocket) {
  const auto separator = endpoint.find("://");
  if (separator == std::string_view::npos) return false;
  const auto scheme = endpoint.substr(0, separator);
  if (websocket ? (scheme != "ws" && scheme != "wss") : (scheme != "http" && scheme != "https")) return false;
  const auto authorityStart = separator + 3;
  const auto authorityEnd = endpoint.find('/', authorityStart);
  const auto authority = endpoint.substr(authorityStart, authorityEnd == std::string_view::npos
      ? std::string_view::npos : authorityEnd - authorityStart);
  if (authority.empty()) return false;
  for (const unsigned char character : authority) {
    if (std::isspace(character) || character < 0x20U) return false;
  }
  return true;
}

std::string headerValue(const Projection& projection, std::string_view name) {
  for (const auto& [key, value] : projection.headers) {
    if (key.size() == name.size()) {
      bool same = true;
      for (std::size_t index = 0; index < name.size(); ++index) {
        if (std::tolower(static_cast<unsigned char>(key[index])) != std::tolower(static_cast<unsigned char>(name[index]))) same = false;
      }
      if (same) return value;
    }
  }
  return {};
}

    void appendError(RunResult& result, std::int32_t code, std::string_view name, std::string_view message) {
      result.outcome = "error";
  result.errorCode = code;
  result.errorName = std::string(name);
  result.errorMessage = std::string(message);
      result.transcript.emplace_back("ERROR " + std::string(name));
    }

    void appendApplicationError(RunResult& result, std::string_view wire) {
      if (!startsWith(wire, "ERROR ")) return;
      result.outcome = "error";
      result.applicationErrorWire = std::string(wire);
      result.applicationErrorCode = std::string(wire.substr(6));
    }

RunResult runHttp(const Arguments& arguments, const Projection& projection) {
  RunResult result;
  result.transcript.emplace_back("HTTP REQUEST " + projection.method + " " + projection.route);
  Context context(projection.permissionsJson);
  if (!validEndpoint(arguments.httpEndpoint, false)) {
    throw ClientInputError(-2, "OFSN_ERR_INVALID_ARG", "HTTP URL 格式无效");
  }
  const auto endpoint = endpointWithRoute(arguments.httpEndpoint, projection.route);
  openfsn::network_http::HTTPRequest request;
  request.method = openfsn::String(projection.method.data(), projection.method.size());
  request.url = openfsn::String(endpoint.data(), endpoint.size());
  request.headers = openfsn::network_capability::NetworkHeaders{};
  for (const auto& [name, value] : projection.headers) {
    request.headers->entries.push({openfsn::String(name.data(), name.size()), openfsn::String(value.data(), value.size())});
  }
  openfsn::Bytes body;
  if (projection.method == "POST") {
    const auto wire = projection.frames.empty() ? std::string{} : projection.frames.front();
    body = openfsn::Bytes::fromCopy(reinterpret_cast<const uint8_t*>(wire.data()), wire.size());
    request.body = openfsn::network_http::HTTPBody{openfsn::network_http::HTTPBodyKind::BYTES, openfsn::nullopt};
  }
  openfsn::network_http::HTTPExecuteOptions options;
  options.timeoutMs = 5000;
  options.maxResponseBytes = 65536;
  options.redirect = openfsn::network_http::HTTPRedirectMode::MANUAL;
  options.provider = openfsn::network_capability::NetworkProviderMode::NATIVE;
  const auto responseRes = openfsn::network_http::HTTP::execute(
      openfsn::network_http::OfslContext(context.handle), request, body.view(), options);
  if (!responseRes.ok()) {
    throw ClientInputError(static_cast<std::int32_t>(responseRes.code()), responseRes.name(), responseRes.message());
  }
  const auto& response = responseRes.value();
  const std::string responseBody(reinterpret_cast<const char*>(response.body.data()), response.body.size());
  result.transcript.emplace_back("HTTP RESPONSE " + std::to_string(response.head.status) + " " + responseBody);
  appendApplicationError(result, responseBody);
  return result;
}

std::string textMessage(const openfsn::network_capability::NetworkMessage& message) {
  const auto* text = openfsn::get_if<openfsn::network_capability::NetworkMessageText>(&message);
  if (text == nullptr) throw ClientInputError(-2, "OFSN_ERR_INVALID_ARG", "只支持 WebSocket text frame");
  return std::string(text->text.data(), text->text.size());
}

bool frameNeedsResponse(std::string_view frame, bool joined) {
  if (startsWith(frame, "JOIN ")) return !joined;
  return startsWith(frame, "MSG ");
}

RunResult runWebSocket(const Arguments& arguments, const Projection& projection) {
  RunResult result;
  if (!validEndpoint(arguments.wsEndpoint, true)) {
    throw ClientInputError(-2, "OFSN_ERR_INVALID_ARG", "WebSocket URL 格式无效");
  }
  const auto endpoint = endpointWithRoute(arguments.wsEndpoint, projection.route);
  Context context(projection.permissionsJson);
  const auto wsContext = openfsn::network_websocket::OfslContext(context.handle);
  openfsn::network_websocket::WebSocketConnectOptions options;
  options.timeoutMs = 5000;
  options.maxMessageBytes = 65536;
  options.provider = openfsn::network_capability::NetworkProviderMode::NATIVE;
  auto connectionRes = openfsn::network_websocket::WebSocket::connect(
      wsContext, openfsn::StringView(endpoint.data(), endpoint.size()), options);
  if (!connectionRes.ok()) {
    throw ClientInputError(static_cast<std::int32_t>(connectionRes.code()), connectionRes.name(), connectionRes.message());
  }
  auto& connection = connectionRes.value();
  result.state = "open";
  bool joined = false;
  for (const auto& frame : projection.frames) {
    result.transcript.emplace_back("WS SEND " + frame);
    const auto writeRes = connection.write(wsContext, openfsn::network_capability::NetworkMessage{
        openfsn::network_capability::NetworkMessageText{openfsn::String(frame.data(), frame.size())}},
        openfsn::network_capability::NetworkOperationOptions{5000, openfsn::network_capability::NetworkProviderMode::NATIVE});
    if (!writeRes.ok()) {
      connection.dispose();
      throw ClientInputError(static_cast<std::int32_t>(writeRes.code()), writeRes.name(), writeRes.message());
    }
    if (projection.delayMsAfterFrame != 0) {
      std::this_thread::sleep_for(std::chrono::milliseconds(projection.delayMsAfterFrame));
    }
    const bool invalidJoin = startsWith(frame, "JOIN ") && (!isSafeToken(frame.substr(5)) || joined);
    if (startsWith(frame, "JOIN ") && !invalidJoin) {
      joined = true;
      result.sessionState = "joined";
      result.clientId = frame.substr(5);
      if (projection.holdMsAfterJoin != 0) {
        const auto deadline = std::chrono::steady_clock::now()
            + std::chrono::milliseconds(projection.holdMsAfterJoin);
        while (std::chrono::steady_clock::now() < deadline) {
          const auto readRes = connection.read(
              wsContext, openfsn::network_websocket::WebSocketReadOptions{100, 65536});
          if (!readRes.ok()) {
            if (readRes.code() == OFSN_ERR_TIMEOUT) continue;
            connection.dispose();
            throw ClientInputError(static_cast<std::int32_t>(readRes.code()), readRes.name(), readRes.message());
          }
          const auto held = textMessage(readRes.value());
          result.transcript.emplace_back("WS RECV " + held);
          appendApplicationError(result, held);
        }
      }
    }
    if (!frameNeedsResponse(frame, joined) && !invalidJoin) continue;
    const auto responseCount = startsWith(frame, "MSG ") ? std::size_t{2} : std::size_t{1};
    for (std::size_t responseIndex = 0; responseIndex < responseCount; ++responseIndex) {
      const auto readRes = connection.read(
          wsContext, openfsn::network_websocket::WebSocketReadOptions{5000, 65536});
      if (!readRes.ok()) {
        connection.dispose();
        throw ClientInputError(static_cast<std::int32_t>(readRes.code()), readRes.name(), readRes.message());
      }
      const auto received = textMessage(readRes.value());
      result.transcript.emplace_back("WS RECV " + received);
      if (startsWith(received, "ERROR ")) {
        appendApplicationError(result, received);
        break;
      }
    }
  }
  const auto closeConnection = [&](std::uint16_t code, std::string_view reason) {
    const auto closeRes = connection.close(wsContext, code, openfsn::String(reason.data(), reason.size()));
    if (!closeRes.ok()) {
      if (closeRes.code() != OFSN_ERR_NOT_INITIALIZED) {
        connection.dispose();
        throw ClientInputError(static_cast<std::int32_t>(closeRes.code()), closeRes.name(), closeRes.message());
      }
      // WHY：服务端可能已完成 peer close，示例收尾必须保持幂等并记录 closed 证据。
      result.transcript.emplace_back("WS CLOSE peer-already-closed");
    }
    result.closeCode = code;
  };
  if (projection.closeCode.has_value()) {
    closeConnection(*projection.closeCode, projection.closeReason);
    result.transcript.emplace_back("WS CLOSED " + std::to_string(*projection.closeCode));
  } else {
    closeConnection(static_cast<std::uint16_t>(1000), "done");
  }
  result.state = "closed";
  connection.dispose();
  return result;
}

std::string resultJson(const Arguments& arguments, const RunResult& result, int exitCode) {
  std::ostringstream output;
  const auto status = exitCode == 0 ? "pass" : "fail";
  const auto passed = exitCode == 0 ? 1 : 0;
  const auto failed = exitCode == 0 ? 0 : 1;
  output << "{\"schemaVersion\":\"ofsl-network-example@1\",\"package\":\"@openfsn/ofsl-network\","
         << "\"unit\":\"network_chat_client\",\"version\":\"2.7.0\",\"runtime\":\"native-cpp\","
         << "\"vectorId\":\"" << jsonEscape(arguments.vectorId) << "\",\"vectorDigest\":\""
         << jsonEscape(arguments.vectorDigest) << "\",\"caseId\":\"" << jsonEscape(arguments.caseId)
         << "\",\"provider\":{\"requested\":\"native\",\"resolved\":\"native\"},\"outcome\":\""
         << jsonEscape(result.outcome) << "\",\"transcript\":[";
  for (std::size_t index = 0; index < result.transcript.size(); ++index) {
    if (index != 0) output << ',';
    output << "\"" << jsonEscape(result.transcript[index]) << "\"";
  }
  output << "]";
      if (result.errorCode.has_value()) {
        output << ",\"clientError\":{\"code\":" << *result.errorCode << ",\"name\":\""
               << jsonEscape(result.errorName) << "\",\"message\":\"" << jsonEscape(result.errorMessage) << "\"}";
      }
      if (!result.applicationErrorCode.empty()) {
        output << ",\"applicationError\":{\"code\":\""
               << jsonEscape(result.applicationErrorCode) << "\",\"wire\":\""
               << jsonEscape(result.applicationErrorWire) << "\"}";
      }
  if (!result.sessionState.empty()) output << ",\"sessionState\":\"" << jsonEscape(result.sessionState) << "\"";
  if (!result.clientId.empty()) output << ",\"clientId\":\"" << jsonEscape(result.clientId) << "\"";
  if (!result.state.empty()) output << ",\"state\":\"" << jsonEscape(result.state) << "\"";
  if (result.closeCode.has_value()) output << ",\"closeCode\":" << *result.closeCode;
  output << ",\"execution\":{\"exitCode\":" << exitCode << ",\"status\":\"" << status << "\"}"
         << ",\"cases\":[{\"id\":\"" << jsonEscape(arguments.caseId) << "\",\"status\":\"" << status << "\"}],"
         << "\"passed\":" << passed << ",\"failed\":" << failed << ",\"status\":\"" << status << "\"}";
  return output.str();
}

}  // namespace

int main(int argc, char** argv) {
  Arguments arguments;
  try {
    arguments = parseArguments(argc, argv);
    const auto projection = readProjection(arguments);
    RunResult result;
    if (!projection.rawBytesHex.empty()) {
      const auto bytes = decodeHex(projection.rawBytesHex);
      if (!validUtf8(bytes)) {
        appendError(result, -2, "OFSN_ERR_INVALID_ARG", "聊天输入不是合法 UTF-8");
      } else {
        throw ClientInputError(-2, "OFSN_ERR_INVALID_ARG", "rawBytesHex 不是预期的 Native preflight 输入");
      }
    } else {
      try {
        result = projection.transport == "http" ? runHttp(arguments, projection) : runWebSocket(arguments, projection);
      } catch (const ClientInputError& error) {
        appendError(result, error.code, error.name, error.what());
      }
    }
    std::cout << resultJson(arguments, result, 0) << '\n';
    return 0;
  } catch (const ClientInputError& error) {
    std::cerr << "Native chat client 参数错误：" << error.what() << '\n';
    if (arguments.ciJson) {
      RunResult result;
      appendError(result, error.code, error.name, error.what());
      std::cout << resultJson(arguments, result, 2) << '\n';
    }
    return 2;
  } catch (const std::exception& error) {
    std::cerr << "Native chat client 执行失败：" << error.what() << '\n';
    if (arguments.ciJson) {
      RunResult result;
      appendError(result, -1, "OFSN_ERR_INTERNAL", error.what());
      std::cout << resultJson(arguments, result, 1) << '\n';
    }
    return 1;
  }
}
