#include <OpenFSN/OFSL/Server.hpp>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cctype>
#include <cstdint>
#include <exception>
#include <filesystem>
#include <fstream>
#include <functional>
#include <iostream>
#include <memory>
#include <mutex>
#include <optional>
#include <set>
#include <sstream>
#include <stdexcept>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

namespace {

constexpr std::string_view kDefaultPermissions =
    "[\"network.server.listen\",\"network.server.accept\",\"network.server.read\","
    "\"network.server.write\",\"network.server.close\"]";

struct ServerInputError final : std::runtime_error {
  explicit ServerInputError(std::string message) : std::runtime_error(std::move(message)) {}
};

struct Arguments final {
  bool ciJson = false;
  std::string vectorId;
  std::string vectorDigest;
  std::filesystem::path readyFile;
  std::filesystem::path joinReadyFile;
  std::string joinReadyClientId;
  std::optional<std::uint64_t> chatMaxMessageBytes;
};

struct ChatFrame final {
  enum class Kind { Join, Message };
  Kind kind;
  std::string clientId;
  std::string messageId;
  std::string text;
};

struct ChatError final {
  std::string code;
};

struct WebSocketSession final {
  std::shared_ptr<openfsn::network_server::NetworkSession> session;
  std::mutex writeMutex;
  bool active = true;
};

struct SharedState final {
  std::atomic<bool> stop{false};
  mutable std::mutex mutex;
  std::uint64_t chatMaxMessageBytes = 65536;
  bool joinReadyPublished = false;
  std::set<std::string> messageIds;
  std::vector<std::shared_ptr<WebSocketSession>> websocketSessions;
  std::vector<std::thread> workers;
  std::vector<std::string> transcript;

  void record(std::string value) {
    std::lock_guard lock(mutex);
    if (transcript.size() < 512) transcript.emplace_back(std::move(value));
  }

  std::uint64_t messageLimit() const {
    std::lock_guard lock(mutex);
    return chatMaxMessageBytes;
  }

  void addWorker(std::function<void()> function) {
    std::lock_guard lock(mutex);
    workers.emplace_back(std::move(function));
  }

  void joinWorkers() {
    std::vector<std::thread> workersToJoin;
    {
      std::lock_guard lock(mutex);
      workersToJoin.swap(workers);
    }
    for (auto& worker : workersToJoin) {
      if (worker.joinable()) worker.join();
    }
  }

  bool hasRuntimeError() const {
    std::lock_guard lock(mutex);
    for (const auto& item : transcript) {
      if (item.starts_with("listener error:") || item.starts_with("session error:")
          || item.starts_with("HTTP worker error:") || item.starts_with("WS worker error:")
          || item.starts_with("WS session error:") || item.starts_with("WS broadcast error:")) {
        return true;
      }
    }
    return false;
  }
};

struct Context final {
  ofsn_context_t* handle = nullptr;

  explicit Context(std::string_view permissions = kDefaultPermissions) {
    const auto status = ofsn_context_create_from_json(
        reinterpret_cast<const std::uint8_t*>(permissions.data()), permissions.size(), &handle);
    if (status != OFSN_OK || handle == nullptr) {
      ofsn_context_destroy(handle);
      throw std::runtime_error("无法创建 Network Server context");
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

bool isSafeToken(std::string_view value) {
  if (value.empty()) return false;
  for (const unsigned char character : value) {
    if (!(std::isalnum(character) || character == '_' || character == '-')) return false;
  }
  return true;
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

std::string lower(std::string value) {
  std::transform(value.begin(), value.end(), value.begin(), [](unsigned char character) {
    return static_cast<char>(std::tolower(character));
  });
  return value;
}

std::string headerValue(const openfsn::network_capability::NetworkHeaders& headers, std::string_view name) {
  const auto target = lower(std::string(name));
  for (const auto& entry : headers.entries) {
    if (lower(std::string(entry.name.data(), entry.name.size())) == target) {
      return std::string(entry.value.data(), entry.value.size());
    }
  }
  return {};
}

bool isAllowedAssetOrigin(std::string_view origin) {
  constexpr std::string_view kIpv4Prefix = "http://127.0.0.1:";
  constexpr std::string_view kLocalhostPrefix = "http://localhost:";
  const auto prefix = startsWith(origin, kIpv4Prefix) ? kIpv4Prefix
      : startsWith(origin, kLocalhostPrefix) ? kLocalhostPrefix : std::string_view{};
  if (prefix.empty() || origin.size() == prefix.size()) return false;
  std::uint32_t port = 0;
  for (const auto character : origin.substr(prefix.size())) {
    if (!std::isdigit(static_cast<unsigned char>(character))) return false;
    port = port * 10U + static_cast<std::uint32_t>(character - '0');
    if (port > 65535U) return false;
  }
  return port != 0;
}

std::optional<ChatFrame> parseChatFrame(std::string_view wire, ChatError& error) {
  if (startsWith(wire, "JOIN ")) {
    const std::string clientId(wire.substr(5));
    if (!isSafeToken(clientId)) {
      error.code = "CHAT_INVALID_TOKEN";
      return std::nullopt;
    }
    return ChatFrame{ChatFrame::Kind::Join, clientId, {}, {}};
  }
  if (startsWith(wire, "MSG ")) {
    const auto separator = wire.find(' ', 4);
    if (separator == std::string_view::npos) {
      error.code = "CHAT_EMPTY_TEXT";
      return std::nullopt;
    }
    const std::string messageId(wire.substr(4, separator - 4));
    const std::string text(wire.substr(separator + 1));
    if (!isSafeToken(messageId)) {
      error.code = "CHAT_INVALID_TOKEN";
      return std::nullopt;
    }
    if (text.empty()) {
      error.code = "CHAT_EMPTY_TEXT";
      return std::nullopt;
    }
    if (text.find('\r') != std::string::npos || text.find('\n') != std::string::npos) {
      error.code = "CHAT_INVALID_TEXT";
      return std::nullopt;
    }
    return ChatFrame{ChatFrame::Kind::Message, {}, messageId, text};
  }
  error.code = "CHAT_INVALID_TEXT";
  return std::nullopt;
}

void writeJoinReadyFile(const Arguments& arguments, std::string_view clientId);

void writeText(openfsn::network_server::NetworkSession& session,
    const openfsn::OfslContext& context, std::string_view text) {
  const auto status = session.write(context, openfsn::network_server::NetworkServerFrameWebsocket{
      openfsn::network_capability::NetworkMessage{
          openfsn::network_capability::NetworkMessageText{openfsn::String(text.data(), text.size())}}},
      openfsn::network_capability::NetworkOperationOptions{5000, openfsn::nullopt});
  if (!status.ok()) throw std::runtime_error(status.message());
}

bool writeText(WebSocketSession& client, const openfsn::OfslContext& context, std::string_view text) {
  std::lock_guard lock(client.writeMutex);
  if (!client.active || client.session == nullptr) return false;
  writeText(*client.session, context, text);
  return true;
}

void writeHttp(openfsn::network_server::NetworkSession& session, const openfsn::OfslContext& context,
    std::string_view requestId, std::uint16_t status, std::string_view body,
    const openfsn::network_capability::NetworkHeaders* requestHeaders = nullptr) {
  openfsn::network_capability::NetworkHeaders headers;
  headers.entries.push({"Content-Type", "text/plain; charset=utf-8"});
  const auto contentLength = std::to_string(body.size());
  headers.entries.push({"Content-Length", openfsn::String(contentLength.data(), contentLength.size())});
  if (requestHeaders != nullptr) {
    const auto origin = headerValue(*requestHeaders, "Origin");
    if (isAllowedAssetOrigin(origin)) {
      headers.entries.push({"Access-Control-Allow-Origin", openfsn::String(origin.data(), origin.size())});
      headers.entries.push({"Vary", "Origin"});
      headers.entries.push({"Access-Control-Allow-Methods", "GET, POST, OPTIONS"});
      headers.entries.push({"Access-Control-Allow-Headers", "Content-Type, X-OFSL-Chat-Client"});
    }
  }
  const auto payload = openfsn::Bytes::fromCopy(
      reinterpret_cast<const uint8_t*>(body.data()), body.size());
  const auto writeStatus = session.write(context, openfsn::network_server::NetworkServerFrameHttpResponse{
      openfsn::String(requestId.data(), requestId.size()), status, std::move(headers), payload, true},
      openfsn::network_capability::NetworkOperationOptions{5000, openfsn::nullopt});
  if (!writeStatus.ok()) throw std::runtime_error(writeStatus.message());
}

void writeApplicationError(WebSocketSession& client, const openfsn::OfslContext& context, std::string_view code) {
  writeText(client, context, "ERROR " + std::string(code));
}

bool claimMessage(SharedState& state, std::string_view messageId) {
  std::lock_guard lock(state.mutex);
  return state.messageIds.insert(std::string(messageId)).second;
}

void broadcastMessage(SharedState& state, const openfsn::OfslContext& context,
    const std::shared_ptr<WebSocketSession>& sender,
    std::string_view clientId, std::string_view messageId, std::string_view text) {
  std::vector<std::shared_ptr<WebSocketSession>> sessions;
  {
    std::lock_guard lock(state.mutex);
    sessions = state.websocketSessions;
  }
  const std::string ack = "ACK " + std::string(messageId);
  const std::string chat = "CHAT " + std::string(clientId) + " " + std::string(messageId) + " " + std::string(text);
  try {
    if (sender != nullptr && writeText(*sender, context, ack)) state.record("WS SEND " + ack);
  } catch (const std::exception& error) {
    state.record(std::string("WS broadcast error: ") + error.what());
  }
  for (const auto& session : sessions) {
    if (session == nullptr) continue;
    try {
      if (writeText(*session, context, chat)) {
        state.record("WS SEND " + chat);
      }
    } catch (const std::exception& error) {
      state.record(std::string("WS broadcast error: ") + error.what());
    }
  }
}

void handleHttpSession(openfsn::network_server::NetworkSession& session,
    const openfsn::OfslContext& context, SharedState& state) {
  auto frameRes = session.read(context, {65536, 1000});
  if (!frameRes.ok()) throw std::runtime_error(frameRes.message());
  auto* requestPtr = openfsn::get_if<openfsn::network_server::NetworkServerFrameHttpRequest>(&frameRes.value());
  if (requestPtr == nullptr) {
    throw std::runtime_error("HTTP session 未收到 request frame");
  }
  auto request = std::move(*requestPtr);
  std::vector<std::uint8_t> body(request.data.begin(), request.data.end());
  while (!request.end) {
    auto nextRes = session.read(context, {65536, 1000});
    if (!nextRes.ok()) throw std::runtime_error(nextRes.message());
    auto* continuationPtr = openfsn::get_if<openfsn::network_server::NetworkServerFrameHttpRequest>(&nextRes.value());
    if (continuationPtr == nullptr) {
      throw std::runtime_error("HTTP request body frame 类型错误");
    }
    auto continuation = std::move(*continuationPtr);
    if (!(continuation.requestId == request.requestId)) throw std::runtime_error("HTTP requestId 不一致");
    body.insert(body.end(), continuation.data.begin(), continuation.data.end());
    request.end = continuation.end;
  }
  const std::string requestId(request.requestId.data(), request.requestId.size());
  state.record(std::string("HTTP ") + request.method.c_str() + " " + request.target.c_str());
  const auto origin = headerValue(request.headers, "Origin");
  if (!origin.empty() && !isAllowedAssetOrigin(origin)) {
    writeHttp(session, context, requestId, 403, "ERROR CHAT_CORS_ORIGIN");
    static_cast<void>(session.close(context, openfsn::nullopt, openfsn::nullopt));
    return;
  }
  if (request.method == "OPTIONS"
      && (request.target == "/chat/health" || request.target == "/chat/message")) {
    if (origin.empty()) {
      writeHttp(session, context, requestId, 403, "ERROR CHAT_CORS_ORIGIN", &request.headers);
    } else {
      writeHttp(session, context, requestId, 204, {}, &request.headers);
    }
    static_cast<void>(session.close(context, openfsn::nullopt, openfsn::nullopt));
    return;
  }
  if (request.method == "GET" && request.target == "/chat/health") {
    writeHttp(session, context, requestId, 200, "ofsl-chat@1 HEALTHY", &request.headers);
    static_cast<void>(session.close(context, openfsn::nullopt, openfsn::nullopt));
    return;
  }
  if (request.method != "POST" || request.target != "/chat/message") {
    writeHttp(session, context, requestId, 404, "ERROR CHAT_NOT_FOUND", &request.headers);
    static_cast<void>(session.close(context, openfsn::nullopt, openfsn::nullopt));
    return;
  }
  const auto clientId = headerValue(request.headers, "X-OFSL-Chat-Client");
  if (!isSafeToken(clientId)) {
    writeHttp(session, context, requestId, 400, "ERROR CHAT_INVALID_TOKEN", &request.headers);
    static_cast<void>(session.close(context, openfsn::nullopt, openfsn::nullopt));
    return;
  }
  const std::string wire(body.begin(), body.end());
  ChatError parseError;
  const auto parsed = parseChatFrame(wire, parseError);
  if (!parsed.has_value() || parsed->kind != ChatFrame::Kind::Message) {
    writeHttp(session, context, requestId, 400, "ERROR " + parseError.code, &request.headers);
    static_cast<void>(session.close(context, openfsn::nullopt, openfsn::nullopt));
    return;
  }
  if (wire.size() > state.messageLimit()) {
    writeHttp(session, context, requestId, 413, "ERROR CHAT_MESSAGE_TOO_LARGE", &request.headers);
    static_cast<void>(session.close(context, openfsn::nullopt, openfsn::nullopt));
    return;
  }
  if (!claimMessage(state, parsed->messageId)) {
    writeHttp(session, context, requestId, 409, "ERROR CHAT_DUPLICATE_MESSAGE", &request.headers);
    static_cast<void>(session.close(context, openfsn::nullopt, openfsn::nullopt));
    return;
  }
  const std::string response = "ACK " + parsed->messageId;
  state.record("HTTP RESPONSE " + response);
  writeHttp(session, context, requestId, 200, response, &request.headers);
  static_cast<void>(session.close(context, openfsn::nullopt, openfsn::nullopt));
}

void handleWebSocketSession(const std::shared_ptr<WebSocketSession>& client,
    const openfsn::OfslContext& context, SharedState& state,
    const Arguments& arguments) {
  if (client == nullptr || client->session == nullptr) return;
  auto& session = *client->session;
  bool joined = false;
  std::string clientId;
  try {
    while (!state.stop.load()) {
      auto frameRes = session.read(context, {65536, 1000});
      if (!frameRes.ok()) {
        if (frameRes.code() == OFSN_ERR_TIMEOUT) continue;
        break;
      }
      const auto* websocket = openfsn::get_if<openfsn::network_server::NetworkServerFrameWebsocket>(&frameRes.value());
      if (websocket == nullptr) {
        writeApplicationError(*client, context, "CHAT_INVALID_TEXT");
        continue;
      }
      const auto* textMessage = openfsn::get_if<openfsn::network_capability::NetworkMessageText>(&websocket->message);
      if (textMessage == nullptr) {
        writeApplicationError(*client, context, "CHAT_INVALID_TEXT");
        continue;
      }
      const std::string wire(textMessage->text.data(), textMessage->text.size());
      state.record("WS RECV " + wire);
      ChatError parseError;
      const auto parsed = parseChatFrame(wire, parseError);
      if (!parsed.has_value()) {
        writeApplicationError(*client, context, parseError.code);
        continue;
      }
      if (parsed->kind == ChatFrame::Kind::Join) {
        if (joined) {
          writeApplicationError(*client, context, "CHAT_SEQUENCE_ERROR");
          continue;
        }
        joined = true;
        clientId = parsed->clientId;
        {
          std::lock_guard lock(state.mutex);
          state.websocketSessions.push_back(client);
          if (!arguments.joinReadyFile.empty() && parsed->clientId == arguments.joinReadyClientId) {
            if (state.joinReadyPublished) throw std::runtime_error("join-ready receipt 已发布");
            // WHY：receipt 只能在 session 已进入广播集合后发布，避免跨连接 JOIN/MSG 乱序。
            writeJoinReadyFile(arguments, parsed->clientId);
            state.joinReadyPublished = true;
          }
        }
        continue;
      }
      if (!joined) {
        writeApplicationError(*client, context, "CHAT_NOT_JOINED");
        continue;
      }
      if (wire.size() > state.messageLimit()) {
        writeApplicationError(*client, context, "CHAT_MESSAGE_TOO_LARGE");
        static_cast<void>(session.close(context, static_cast<std::uint16_t>(1009), openfsn::String("message too large")));
        break;
      }
      if (!claimMessage(state, parsed->messageId)) {
        writeApplicationError(*client, context, "CHAT_DUPLICATE_MESSAGE");
        continue;
      }
      broadcastMessage(state, context, client, clientId, parsed->messageId, parsed->text);
    }
  } catch (const std::exception& error) {
    state.record(std::string("WS session error: ") + error.what());
  }
  {
    std::lock_guard lock(state.mutex);
    state.websocketSessions.erase(
        std::remove_if(state.websocketSessions.begin(), state.websocketSessions.end(),
            [&client](const auto& item) { return item.get() == client.get(); }),
        state.websocketSessions.end());
  }
}

void runListener(openfsn::network_server::NetworkListener& listener,
    const openfsn::OfslContext& context, bool websocket, SharedState& state,
    const Arguments& arguments) {
  while (!state.stop.load()) {
    try {
      auto sessionRes = listener.accept(context, openfsn::network_capability::NetworkOperationOptions{500, openfsn::nullopt});
      if (!sessionRes.ok()) {
        if (state.stop.load()) break;
        if (sessionRes.code() == OFSN_ERR_TIMEOUT || sessionRes.code() == OFSN_ERR_BUSY) continue;
        state.record(std::string("listener error: ") + sessionRes.message());
        continue;
      }
      auto session = std::move(sessionRes.value());
      if (state.stop.load()) {
        session.dispose();
        break;
      }
      auto sessionHandle = std::make_shared<openfsn::network_server::NetworkSession>(std::move(session));
      if (websocket) {
        auto client = std::make_shared<WebSocketSession>();
        client->session = sessionHandle;
        state.addWorker([client, context, &state, &arguments] {
          try {
            handleWebSocketSession(client, context, state, arguments);
          } catch (const std::exception& error) {
            state.record(std::string("WS worker error: ") + error.what());
          }
          std::lock_guard lock(client->writeMutex);
          client->active = false;
          client->session->dispose();
        });
      } else {
        state.addWorker([sessionHandle, context, &state] {
          try {
            handleHttpSession(*sessionHandle, context, state);
          } catch (const std::exception& error) {
            state.record(std::string("HTTP worker error: ") + error.what());
          }
          sessionHandle->dispose();
        });
      }
    } catch (const std::exception& error) {
      if (!state.stop.load()) state.record(std::string("session error: ") + error.what());
    }
  }
}

Arguments parseArguments(int argc, char** argv) {
  Arguments arguments;
  std::vector<std::string> positional;
  for (int index = 1; index < argc; ++index) {
    const std::string_view argument(argv[index]);
    const auto requireValue = [&](std::string_view name) {
      if (index + 1 >= argc) throw ServerInputError(std::string(name) + " 缺少值");
      return std::string(argv[++index]);
    };
    if (argument == "--ci-json") arguments.ciJson = true;
    else if (argument == "--vector-id") arguments.vectorId = requireValue(argument);
    else if (argument == "--vector-digest") arguments.vectorDigest = requireValue(argument);
    else if (argument == "--ready-file") arguments.readyFile = requireValue(argument);
    else if (argument == "--join-ready-file") arguments.joinReadyFile = requireValue(argument);
    else if (argument == "--join-ready-client-id") arguments.joinReadyClientId = requireValue(argument);
    else if (argument == "--chat-max-message-bytes") {
      const auto value = requireValue(argument);
      try {
        std::size_t consumed = 0;
        const auto parsed = std::stoull(value, &consumed);
        if (consumed != value.size() || parsed == 0) {
          throw ServerInputError("--chat-max-message-bytes 必须为正整数");
        }
        arguments.chatMaxMessageBytes = parsed;
      } catch (const ServerInputError&) {
        throw;
      } catch (const std::exception&) {
        throw ServerInputError("--chat-max-message-bytes 必须为正整数");
      }
    }
    else if (!argument.empty() && argument.front() == '-') throw ServerInputError("未知命令行参数");
    else positional.emplace_back(argument);
  }
  if (arguments.vectorId.empty() && !positional.empty()) arguments.vectorId = positional[0];
  if (arguments.vectorDigest.empty() && positional.size() > 1) arguments.vectorDigest = positional[1];
  if (arguments.readyFile.empty() && positional.size() > 2) arguments.readyFile = positional[2];
  if (arguments.vectorId.empty() || arguments.vectorDigest.empty() || arguments.readyFile.empty()) {
    throw ServerInputError("必须提供 vectorId、vectorDigest 和 --ready-file");
  }
  if (arguments.joinReadyFile.empty() != arguments.joinReadyClientId.empty()) {
    throw ServerInputError("--join-ready-file 与 --join-ready-client-id 必须同时提供");
  }
  if (!arguments.joinReadyClientId.empty() && !isSafeToken(arguments.joinReadyClientId)) {
    throw ServerInputError("--join-ready-client-id 必须为安全 token");
  }
  return arguments;
}

std::string endpoint(const openfsn::network_server::NetworkListenerInfo& info, std::string_view scheme) {
  return std::string(scheme) + "://" + info.endpoint.address.value.c_str() + ":" + std::to_string(info.endpoint.port);
}

void writeAtomicReceipt(const std::filesystem::path& readyPath, std::string_view payload,
    std::string_view label) {
  if (readyPath.filename().empty() || readyPath.parent_path().empty()) {
    throw std::runtime_error(std::string(label) + " 路径无效");
  }
  std::error_code error;
  std::filesystem::create_directories(readyPath.parent_path(), error);
  if (error) throw std::runtime_error("无法创建 " + std::string(label) + " 目录");
  const auto stamp = std::chrono::steady_clock::now().time_since_epoch().count();
  const auto temporaryPath = readyPath.string() + ".tmp-" + std::to_string(stamp);
  {
    std::ofstream output(temporaryPath, std::ios::binary | std::ios::trunc);
    if (!output) throw std::runtime_error("无法创建 " + std::string(label) + " 临时文件");
    output << payload;
    output.flush();
    if (!output) throw std::runtime_error("无法写入 " + std::string(label) + " 临时文件");
  }
  std::filesystem::create_hard_link(temporaryPath, readyPath, error);
  if (error) {
    std::error_code cleanupError;
    std::filesystem::remove(temporaryPath, cleanupError);
    throw std::runtime_error(std::string(label) + " 原子 no-clobber 创建失败");
  }
  std::filesystem::remove(temporaryPath, error);
  if (error) throw std::runtime_error(std::string(label) + " 临时文件清理失败");
}

void writeReadyFile(const Arguments& arguments, std::string_view httpEndpoint, std::string_view wsEndpoint) {
  const std::string payload = "{\"schemaVersion\":\"ofsl-network-chat-ready@1\",\"vectorId\":\""
      + jsonEscape(arguments.vectorId) + "\",\"vectorDigest\":\"" + jsonEscape(arguments.vectorDigest)
      + "\",\"httpEndpoint\":\"" + jsonEscape(httpEndpoint) + "\",\"wsEndpoint\":\""
      + jsonEscape(wsEndpoint) + "\",\"provider\":\"ofsl-native\",\"chatMaxMessageBytes\":"
      + std::to_string(arguments.chatMaxMessageBytes.value_or(65536U)) + "}\n";
  writeAtomicReceipt(arguments.readyFile, payload, "ready-file");
}

void writeJoinReadyFile(const Arguments& arguments, std::string_view clientId) {
  const std::string payload = "{\"schemaVersion\":\"ofsl-network-chat-join-ready@1\",\"vectorId\":\""
      + jsonEscape(arguments.vectorId) + "\",\"vectorDigest\":\"" + jsonEscape(arguments.vectorDigest)
      + "\",\"clientId\":\"" + jsonEscape(clientId) + "\",\"provider\":\"ofsl-native\"}\n";
  writeAtomicReceipt(arguments.joinReadyFile, payload, "join-ready-file");
}

std::string resultJson(const Arguments& arguments, const SharedState& state,
    std::string_view httpEndpoint, std::string_view wsEndpoint, std::string_view outcome,
    int exitCode, std::string_view error = {}) {
  const auto runtimeError = exitCode == 0 && state.hasRuntimeError();
  const auto effectiveExitCode = runtimeError ? 1 : exitCode;
  const auto effectiveOutcome = runtimeError ? "error" : outcome;
  const auto status = effectiveExitCode == 0 ? "pass" : effectiveExitCode == 3 ? "blocked" : "fail";
  const auto passed = effectiveExitCode == 0 ? 1 : 0;
  const auto failed = effectiveExitCode == 0 ? 0 : 1;
  std::ostringstream output;
  output << "{\"schemaVersion\":\"ofsl-network-example@1\",\"package\":\"@openfsn/ofsl-network-server\","
      << "\"unit\":\"network_chat_server\",\"version\":\"2.7.0\",\"runtime\":\"native-cpp\","
      << "\"vectorId\":\"" << jsonEscape(arguments.vectorId) << "\",\"vectorDigest\":\""
      << jsonEscape(arguments.vectorDigest) << "\",\"provider\":{\"requested\":\"native\",\"resolved\":\"native\"},"
      << "\"httpEndpoint\":\"" << jsonEscape(httpEndpoint) << "\",\"wsEndpoint\":\""
      << jsonEscape(wsEndpoint) << "\",\"outcome\":\"" << jsonEscape(effectiveOutcome) << "\",\"exitCode\":"
      << effectiveExitCode << ",\"transcript\":[";
  std::lock_guard lock(state.mutex);
  for (std::size_t index = 0; index < state.transcript.size(); ++index) {
    if (index != 0) output << ',';
    output << "\"" << jsonEscape(state.transcript[index]) << "\"";
  }
  if (!error.empty()) output << "],\"error\":\"" << jsonEscape(error) << "\"";
  else if (runtimeError) output << "],\"error\":\"Server transcript 包含运行时错误\"";
  else output << ']';
  output << ",\"cases\":[{\"id\":\"" << jsonEscape(arguments.vectorId)
      << "\",\"status\":\"" << status << "\"}],\"passed\":" << passed
      << ",\"failed\":" << failed << ",\"status\":\"" << status << "\"}";
  return output.str();
}

}  // namespace

int main(int argc, char** argv) {
  bool ciJson = false;
  for (int index = 1; index < argc; ++index) if (std::string_view(argv[index]) == "--ci-json") ciJson = true;
  Arguments arguments;
  SharedState state;
  std::string httpEndpoint;
  std::string wsEndpoint;
  try {
    arguments = parseArguments(argc, argv);
    ciJson = arguments.ciJson;
    if (arguments.chatMaxMessageBytes.has_value()) {
      std::lock_guard lock(state.mutex);
      state.chatMaxMessageBytes = *arguments.chatMaxMessageBytes;
    }
    Context context;
    const auto serverContext = openfsn::network_server::OfslContext(context.handle);
    auto makeOptions = [](openfsn::network_server::NetworkServerProtocol protocol) {
      openfsn::network_server::NetworkListenOptions options{};
      options.protocol = protocol;
      options.endpoint = {{openfsn::network_capability::IPFamily::IPV4, "127.0.0.1", openfsn::nullopt}, 0};
      options.placement = openfsn::network_server::NetworkServerPlacement::LOCAL;
      options.provider = openfsn::network_capability::NetworkProviderMode::NATIVE;
      options.limits = openfsn::network_server::NetworkServerLimits{8, 65536, 1000, 1000};
      return options;
    };
    auto httpListenerRes = openfsn::network_server::Server::listen(
        serverContext, makeOptions(openfsn::network_server::NetworkServerProtocol::HTTP));
    if (!httpListenerRes.ok()) throw std::runtime_error(httpListenerRes.message());
    auto& httpListener = httpListenerRes.value();
    auto websocketListenerRes = openfsn::network_server::Server::listen(
        serverContext, makeOptions(openfsn::network_server::NetworkServerProtocol::WEBSOCKET));
    if (!websocketListenerRes.ok()) {
      httpListener.dispose();
      throw std::runtime_error(websocketListenerRes.message());
    }
    auto& websocketListener = websocketListenerRes.value();
    const auto httpInfoRes = httpListener.info(serverContext);
    const auto websocketInfoRes = websocketListener.info(serverContext);
    if (!httpInfoRes.ok() || !websocketInfoRes.ok()) {
      httpListener.dispose();
      websocketListener.dispose();
      throw std::runtime_error(!httpInfoRes.ok() ? httpInfoRes.message() : websocketInfoRes.message());
    }
    httpEndpoint = endpoint(httpInfoRes.value(), "http");
    wsEndpoint = endpoint(websocketInfoRes.value(), "ws");
    writeReadyFile(arguments, httpEndpoint, wsEndpoint);
    std::thread httpThread([&] { runListener(httpListener, serverContext, false, state, arguments); });
    std::thread websocketThread([&] { runListener(websocketListener, serverContext, true, state, arguments); });
    std::string command;
    while (std::getline(std::cin, command)) {
      command = trim(std::move(command));
      if (command == "STOP" || command == "QUIT" || command == "DONE") break;
      if (startsWith(command, "LIMIT ")) {
        try {
          const auto value = std::stoull(std::string(command.substr(6)));
          if (value == 0) state.record("忽略无效的 LIMIT");
          else {
            std::lock_guard lock(state.mutex);
            state.chatMaxMessageBytes = value;
          }
        } catch (const std::exception&) {
          state.record("忽略无效的 LIMIT");
        }
      }
    }
    state.stop.store(true);
    httpListener.dispose();
    websocketListener.dispose();
    httpThread.join();
    websocketThread.join();
    state.joinWorkers();
    const auto healthy = !state.hasRuntimeError();
    const auto exitCode = healthy ? 0 : 1;
    if (ciJson) std::cout << resultJson(arguments, state, httpEndpoint, wsEndpoint,
        healthy ? "success" : "error", exitCode) << '\n';
    return exitCode;
  } catch (const ServerInputError& error) {
    std::cerr << "Native chat server 参数错误：" << error.what() << '\n';
    if (ciJson) std::cout << resultJson(arguments, state, httpEndpoint, wsEndpoint,
        "error", 2, error.what()) << '\n';
    return 2;
  } catch (const std::exception& error) {
    std::cerr << "Native chat server 执行失败：" << error.what() << '\n';
    if (ciJson) std::cout << resultJson(arguments, state, httpEndpoint, wsEndpoint,
        "blocked", 3, error.what()) << '\n';
    return 3;
  }
}
