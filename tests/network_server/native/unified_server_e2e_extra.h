// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-verification
// 统一单事件循环 Network Server 安全回归补充场景：
// 覆盖 HTTP/1.1 body Slowloris 总截止时间强断、HTTP/2 超限流即时 RST_STREAM 与 HTTP/3 多事件连续 SSE 推送。

#pragma once

#include "network_server_fixture_support.h"

#if defined(OFSL_SERVER_TEST_HAS_LIBCURL)
#include <curl/curl.h>
#endif

#include <chrono>
#include <cstdint>
#include <iostream>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

namespace {

void sendRawBytes(Socket sock, const std::vector<std::uint8_t>& bytes) {
  std::size_t sent = 0U;
  while (sent < bytes.size()) {
    const auto n = ::send(
        sock,
        reinterpret_cast<const char*>(bytes.data() + sent),
        static_cast<int>(bytes.size() - sent),
        0);
    if (n <= 0) throw std::runtime_error("sendRawBytes 发送失败或连接已断开");
    sent += static_cast<std::size_t>(n);
  }
}

bool recvExactBytesWithTimeout(
    Socket sock,
    std::uint8_t* out,
    std::size_t count,
    std::chrono::steady_clock::time_point deadline) {
  std::size_t got = 0U;
  while (got < count) {
    const auto now = std::chrono::steady_clock::now();
    if (now >= deadline) return false;
    const auto remUs = std::chrono::duration_cast<std::chrono::microseconds>(deadline - now);
    fd_set rd{};
    FD_ZERO(&rd);
    FD_SET(sock, &rd);
    timeval tv{};
    tv.tv_sec = static_cast<long>(remUs.count() / 1000000);
    tv.tv_usec = static_cast<long>(remUs.count() % 1000000);
#if defined(_WIN32)
    const int ready = ::select(0, &rd, nullptr, nullptr, &tv);
#else
    const int ready = ::select(sock + 1, &rd, nullptr, nullptr, &tv);
#endif
    if (ready <= 0 || !FD_ISSET(sock, &rd)) return false;
    const auto n = ::recv(
        sock, reinterpret_cast<char*>(out + got), static_cast<int>(count - got), 0);
    if (n <= 0) return false;
    got += static_cast<std::size_t>(n);
  }
  return true;
}

struct H2WireFrame final {
  std::uint8_t type = 0U;
  std::uint8_t flags = 0U;
  std::uint32_t streamId = 0U;
  std::vector<std::uint8_t> payload;
};

void appendH2Frame(
    std::vector<std::uint8_t>& out,
    std::uint8_t type,
    std::uint8_t flags,
    std::uint32_t streamId,
    const std::vector<std::uint8_t>& payload) {
  const auto len = static_cast<std::uint32_t>(payload.size());
  out.push_back(static_cast<std::uint8_t>((len >> 16U) & 0xffU));
  out.push_back(static_cast<std::uint8_t>((len >> 8U) & 0xffU));
  out.push_back(static_cast<std::uint8_t>(len & 0xffU));
  out.push_back(type);
  out.push_back(flags);
  out.push_back(static_cast<std::uint8_t>((streamId >> 24U) & 0x7fU));
  out.push_back(static_cast<std::uint8_t>((streamId >> 16U) & 0xffU));
  out.push_back(static_cast<std::uint8_t>((streamId >> 8U) & 0xffU));
  out.push_back(static_cast<std::uint8_t>(streamId & 0xffU));
  out.insert(out.end(), payload.begin(), payload.end());
}

void appendHpackLiteralHeader(
    std::vector<std::uint8_t>& block,
    std::string_view name,
    std::string_view value) {
  auto appendInt7 = [&](std::size_t len) {
    if (len < 127U) {
      block.push_back(static_cast<std::uint8_t>(len));
      return;
    }
    block.push_back(0x7fU);
    len -= 127U;
    while (len >= 128U) {
      block.push_back(static_cast<std::uint8_t>((len & 0x7fU) | 0x80U));
      len >>= 7U;
    }
    block.push_back(static_cast<std::uint8_t>(len));
  };
  block.push_back(0x00U);  // 不索引用字面头字段
  appendInt7(name.size());
  block.insert(block.end(), name.begin(), name.end());
  appendInt7(value.size());
  block.insert(block.end(), value.begin(), value.end());
}

bool readNextH2Frame(
    Socket sock,
    H2WireFrame& frame,
    std::chrono::steady_clock::time_point deadline) {
  std::uint8_t hdr[9]{};
  if (!recvExactBytesWithTimeout(sock, hdr, sizeof(hdr), deadline)) return false;
  const std::size_t len = (static_cast<std::size_t>(hdr[0]) << 16U)
      | (static_cast<std::size_t>(hdr[1]) << 8U)
      | static_cast<std::size_t>(hdr[2]);
  frame.type = hdr[3];
  frame.flags = hdr[4];
  frame.streamId = ((static_cast<std::uint32_t>(hdr[5]) & 0x7fU) << 24U)
      | (static_cast<std::uint32_t>(hdr[6]) << 16U)
      | (static_cast<std::uint32_t>(hdr[7]) << 8U)
      | static_cast<std::uint32_t>(hdr[8]);
  frame.payload.resize(len);
  if (len > 0U && !recvExactBytesWithTimeout(sock, frame.payload.data(), len, deadline)) {
    return false;
  }
  return true;
}

std::uint32_t expectH2ImmediateRstStream(Socket sock, std::uint32_t targetStreamId) {
  const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(3000);
  H2WireFrame frame;
  while (readNextH2Frame(sock, frame, deadline)) {
    if (frame.type == 0x03U && frame.streamId == targetStreamId && frame.payload.size() == 4U) {
      return (static_cast<std::uint32_t>(frame.payload[0]) << 24U)
          | (static_cast<std::uint32_t>(frame.payload[1]) << 16U)
          | (static_cast<std::uint32_t>(frame.payload[2]) << 8U)
          | static_cast<std::uint32_t>(frame.payload[3]);
    }
  }
  throw std::runtime_error("HTTP/2 超限流未在未发送 END_STREAM 时立即收到 RST_STREAM");
}

void verifyH1BodySlowlorisDeadline(const openfsn::OfslContext& sdkCtx) {
  namespace sdk = openfsn::network_server;
  sdk::NetworkListenOptions opts{};
  opts.protocol = sdk::NetworkServerProtocol::HTTP;
  opts.endpoint = {{openfsn::network_capability::IPFamily::IPV4, "127.0.0.1", openfsn::nullopt}, 0};
  opts.placement = sdk::NetworkServerPlacement::LOCAL;
  opts.limits = sdk::NetworkServerLimits{
      8U, 65536ULL, 5000U, 5000U, 3000U, 180U, 5000U, 10U, 16384U, 65536ULL};
  auto listener = requireServerListenOk(sdk::Server::listen(sdkCtx, opts), "H1BodySlowloris");
  const auto port = requireServerSdkOk(listener.info(sdkCtx), "H1BodySlowloris info").endpoint.port;

  const auto sock = connectLoopback(port);
  sendText(sock,
      "POST /slow-body HTTP/1.1\r\nHost: localhost\r\n"
      "Content-Length: 200\r\nConnection: close\r\n\r\n");

  const auto start = std::chrono::steady_clock::now();
  bool disconnected = false;
  for (int i = 0; i < 30; ++i) {
    std::this_thread::sleep_for(std::chrono::milliseconds(35));
    const char oneByte = 'x';
    if (::send(sock, &oneByte, 1, 0) <= 0) {
      disconnected = true;
      break;
    }
    fd_set rd{};
    FD_ZERO(&rd);
    FD_SET(sock, &rd);
    timeval tv{0, 0};
#if defined(_WIN32)
    const int ready = ::select(0, &rd, nullptr, nullptr, &tv);
#else
    const int ready = ::select(sock + 1, &rd, nullptr, nullptr, &tv);
#endif
    if (ready > 0 && FD_ISSET(sock, &rd)) {
      char buf[64]{};
      if (::recv(sock, buf, sizeof(buf), 0) <= 0) {
        disconnected = true;
        break;
      }
    }
  }
  const auto elapsed = std::chrono::steady_clock::now() - start;
  closeSocket(sock);
  listener.dispose();
  if (!disconnected || elapsed > std::chrono::milliseconds(1050)) {
    throw std::runtime_error("HTTP/1.1 body Slowloris 持续慢发未在 bodyTimeoutMs 总截止时间强断");
  }
  std::cout << "UNIFIED_H1_BODY_SLOWLORIS_GREEN\n" << std::flush;
}

void verifyH2ImmediateRstOnLimit(const openfsn::OfslContext& sdkCtx) {
  namespace sdk = openfsn::network_server;
  constexpr std::string_view kPreface = "PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n";

  // 1. 请求头超限且不发送 END_STREAM，立即收到 RST_STREAM (ENHANCE_YOUR_CALM = 11)。
  {
    sdk::NetworkListenOptions opts{};
    opts.protocol = sdk::NetworkServerProtocol::HTTP2;
    opts.endpoint = {{openfsn::network_capability::IPFamily::IPV4, "127.0.0.1", openfsn::nullopt}, 0};
    opts.placement = sdk::NetworkServerPlacement::LOCAL;
    opts.limits = sdk::NetworkServerLimits{
        8U, 65536ULL, 5000U, 5000U, 3000U, 3000U, 5000U, 10U, 64U, 65536ULL};
    auto listener = requireServerListenOk(sdk::Server::listen(sdkCtx, opts), "H2HeaderLimit");
    const auto port = requireServerSdkOk(listener.info(sdkCtx), "H2HeaderLimit info").endpoint.port;
    const auto sock = connectLoopback(port);

    std::vector<std::uint8_t> wire(kPreface.begin(), kPreface.end());
    appendH2Frame(wire, 0x04U, 0x00U, 0U, {});  // Client SETTINGS
    std::vector<std::uint8_t> hpack;
    appendHpackLiteralHeader(hpack, ":method", "POST");
    appendHpackLiteralHeader(hpack, ":path", "/oversized-h2-hdr");
    appendHpackLiteralHeader(hpack, ":scheme", "http");
    appendHpackLiteralHeader(hpack, ":authority", "localhost");
    appendHpackLiteralHeader(hpack, "x-big-header", std::string(96U, 'a'));
    appendH2Frame(wire, 0x01U, 0x04U, 1U, hpack);  // END_HEADERS，不含 END_STREAM
    sendRawBytes(sock, wire);

    const auto errCode = expectH2ImmediateRstStream(sock, 1U);
    closeSocket(sock);
    listener.dispose();
    if (errCode != 11U) {
      throw std::runtime_error("HTTP/2 header 超限 RST_STREAM 错误码非 ENHANCE_YOUR_CALM");
    }
  }

  // 2. 请求体超限且不发送 END_STREAM，立即收到 RST_STREAM (ENHANCE_YOUR_CALM = 11)。
  {
    sdk::NetworkListenOptions opts{};
    opts.protocol = sdk::NetworkServerProtocol::HTTP2;
    opts.endpoint = {{openfsn::network_capability::IPFamily::IPV4, "127.0.0.1", openfsn::nullopt}, 0};
    opts.placement = sdk::NetworkServerPlacement::LOCAL;
    opts.limits = sdk::NetworkServerLimits{
        8U, 65536ULL, 5000U, 5000U, 3000U, 3000U, 5000U, 10U, 16384U, 32ULL};
    auto listener = requireServerListenOk(sdk::Server::listen(sdkCtx, opts), "H2BodyLimit");
    const auto port = requireServerSdkOk(listener.info(sdkCtx), "H2BodyLimit info").endpoint.port;
    const auto sock = connectLoopback(port);

    std::vector<std::uint8_t> wire(kPreface.begin(), kPreface.end());
    appendH2Frame(wire, 0x04U, 0x00U, 0U, {});
    std::vector<std::uint8_t> hpack;
    appendHpackLiteralHeader(hpack, ":method", "POST");
    appendHpackLiteralHeader(hpack, ":path", "/oversized-h2-body");
    appendHpackLiteralHeader(hpack, ":scheme", "http");
    appendHpackLiteralHeader(hpack, ":authority", "localhost");
    appendH2Frame(wire, 0x01U, 0x04U, 1U, hpack);  // END_HEADERS，不含 END_STREAM
    appendH2Frame(wire, 0x00U, 0x00U, 1U, std::vector<std::uint8_t>(64U, 'b'));  // DATA 不含 END_STREAM
    sendRawBytes(sock, wire);

    const auto errCode = expectH2ImmediateRstStream(sock, 1U);
    closeSocket(sock);
    listener.dispose();
    if (errCode != 11U) {
      throw std::runtime_error("HTTP/2 body 超限 RST_STREAM 错误码非 ENHANCE_YOUR_CALM");
    }
  }
  std::cout << "UNIFIED_H2_IMMEDIATE_RST_GREEN\n" << std::flush;
}

template <typename PerformCurlGetFn>
void verifyH3MultiEventSse(
    const openfsn::OfslContext& sdkCtx,
    const std::string& caPath,
    PerformCurlGetFn&& performGet) {
#if !defined(OFSL_SERVER_TEST_HAS_LIBCURL)
  (void)sdkCtx;
  (void)caPath;
  (void)performGet;
  throw std::runtime_error("缺少 libcurl，无法验证 HTTP/3 多事件 SSE");
#else
  namespace sdk = openfsn::network_server;
  sdk::NetworkListenOptions opts{};
  opts.protocol = sdk::NetworkServerProtocol::HTTP;
  opts.endpoint = {{openfsn::network_capability::IPFamily::IPV4, "127.0.0.1", openfsn::nullopt}, 0};
  opts.placement = sdk::NetworkServerPlacement::LOCAL;
  opts.tls = sdk::ServerTLSOptions{
      sdk::ServerTLSMode::TERMINATE,
      openfsn::String("e2e-server-cert"), openfsn::String("e2e-server-key"),
      openfsn::nullopt, openfsn::nullopt,
      openfsn::Array<openfsn::String>{"h2", "http/1.1"},
      true, true};
  auto listener = requireServerListenOk(sdk::Server::listen(sdkCtx, opts), "H3MultiEventSse");
  const auto port = requireServerSdkOk(listener.info(sdkCtx), "H3MultiEventSse info").endpoint.port;

  const std::vector<std::string> ssePayloads{
      "alpha",
      "beta-0123456789abcdef",
      "gamma-multichunk",
      "delta-final",
  };
  std::string expectedBody;
  for (std::size_t i = 0U; i < ssePayloads.size(); ++i) {
    expectedBody += "id: " + std::to_string(i + 1U) + "\n";
    expectedBody += "data: " + ssePayloads[i] + "\n\n";
  }

  TestThread worker([&] {
    const auto req = requireServerSdkOk(listener.nextRequest(sdkCtx, {16384U, 5000U}), "H3MultiEventSse nextRequest");
    for (std::size_t i = 0U; i < ssePayloads.size(); ++i) {
      const bool isLast = (i + 1U == ssePayloads.size());
      const std::string idStr = std::to_string(i + 1U);
      requireServerSdkOk(listener.sendSseEvent(sdkCtx, {
          req.requestId, openfsn::nullopt, openfsn::String(idStr.data(), idStr.size()),
          openfsn::String(ssePayloads[i].data(), ssePayloads[i].size()),
          openfsn::nullopt, isLast}, openfsn::nullopt), "H3MultiEventSse sendSseEvent");
      if (!isLast) std::this_thread::sleep_for(std::chrono::milliseconds(15));
    }
  });

  const auto resp = performGet(
      "https://localhost:" + std::to_string(port) + "/h3-sse",
      caPath,
      CURL_HTTP_VERSION_3ONLY);
  worker.join();
  listener.dispose();
  if (resp.status != 200L || resp.httpVersion != CURL_HTTP_VERSION_3 || resp.body != expectedBody) {
    throw std::runtime_error(
        "HTTP/3 多事件 SSE 数据重复或损坏: status=" + std::to_string(resp.status)
        + " body=" + resp.body);
  }
  std::cout << "UNIFIED_H3_SSE_MULTI_EVENT_GREEN\n" << std::flush;
#endif
}

}  // namespace
