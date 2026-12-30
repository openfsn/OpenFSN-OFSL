// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1c-security-baseline-and-fixes
// network_server Wave 2 安全负向与边界验收场景（FIX-05/FIX-06/FIX-09）。
#pragma once

#include "network_server_fixture_support.h"
#include "ofsn_network_server.h"
#include "../../cpp/runtime/ofsn_security_limits.h"

#include <array>
#include <chrono>
#include <cstdint>
#include <cstring>
#include <iostream>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

namespace {

inline void sendAllRawServerBytes(Socket sock, const std::vector<std::uint8_t>& bytes) {
  std::size_t sent = 0U;
  while (sent < bytes.size()) {
    const int n = ::send(
        sock,
        reinterpret_cast<const char*>(bytes.data() + sent),
        static_cast<int>(bytes.size() - sent),
        0);
    if (n <= 0) throw std::runtime_error("sendAllRawServerBytes 发送失败");
    sent += static_cast<std::size_t>(n);
  }
}

inline void appendWave2H2Frame(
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

inline void appendWave2HpackLiteral(
    std::vector<std::uint8_t>& block,
    std::string_view name,
    std::string_view value) {
  auto putLen = [&](std::size_t len) {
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
  block.push_back(0x00U);
  putLen(name.size());
  block.insert(block.end(), name.begin(), name.end());
  putLen(value.size());
  block.insert(block.end(), value.begin(), value.end());
}

inline bool recvWave2Exact(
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
    const int n = ::recv(sock, reinterpret_cast<char*>(out + got), static_cast<int>(count - got), 0);
    if (n <= 0) return false;
    got += static_cast<std::size_t>(n);
  }
  return true;
}

inline bool expectH2GoawayEnhanceYourCalm(Socket sock) {
  const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(3000);
  while (std::chrono::steady_clock::now() < deadline) {
    std::uint8_t hdr[9]{};
    if (!recvWave2Exact(sock, hdr, sizeof(hdr), deadline)) break;
    const std::size_t len = (static_cast<std::size_t>(hdr[0]) << 16U)
        | (static_cast<std::size_t>(hdr[1]) << 8U)
        | static_cast<std::size_t>(hdr[2]);
    std::vector<std::uint8_t> payload(len);
    if (len > 0U && !recvWave2Exact(sock, payload.data(), len, deadline)) break;
    if (hdr[3] == 0x07U && payload.size() >= 8U) {
      const std::uint32_t errCode = (static_cast<std::uint32_t>(payload[4]) << 24U)
          | (static_cast<std::uint32_t>(payload[5]) << 16U)
          | (static_cast<std::uint32_t>(payload[6]) << 8U)
          | static_cast<std::uint32_t>(payload[7]);
      if (errCode == 11U) return true;
    }
  }
  return false;
}

inline void verifyServerFix09LimitsAndHeaders(
    server::ServerCore& core,
    ofsn_context_t* allowed) {
  // 1. maxSessions 超过硬顶（8192）必须返回 INVALID_ARG。
  auto overMax = listenOptions(server::NetworkServerProtocolWire::HTTP);
  overMax.limits.maxSessions = OFSN_LIMIT_SERVER_MAX_SESSIONS_HARD_MAX + 1U;
  expectStatus([&] { (void)core.listen(allowed, overMax); },
               OFSN_ERR_INVALID_ARG, "FIX-09 maxSessions 超过硬顶 8192");

  // 2. PAL backlog 超过硬顶拒绝；4096 backlog 不得放大默认 1024 maxSessions。
  const ofsl::runtime::ContextLease lease(allowed);
  const pal::ServerProviderEndpoint ep{pal::ServerProviderAddressFamily::IPv4, "127.0.0.1", std::nullopt, 0U};
  expectStatus([&] {
    (void)pal::listenNativeServer(
        lease, pal::NetworkProviderMode::Native, ep,
        OFSN_LIMIT_SERVER_MAX_SESSIONS_HARD_MAX + 1U, pal::ServerProviderProtocol::HTTP);
  }, OFSN_ERR_INVALID_ARG, "FIX-09 PAL backlog 超过硬顶");

  auto clampedListener = pal::listenNativeServer(
      lease, pal::NetworkProviderMode::Native, ep, 4096U, pal::ServerProviderProtocol::HTTP);
  clampedListener->dispose();

  // 3. HTTP/1.1 头数量超过 128 返回 431 并强断。
  auto httpListener = core.listen(allowed, listenOptions(server::NetworkServerProtocolWire::HTTP));
  const auto httpPort = httpListener->info(allowed).endpoint.port;
  const auto sock = connectLoopback(httpPort);
  std::string rawReq = "GET /too-many-headers HTTP/1.1\r\nHost: localhost\r\n";
  for (int i = 0; i < 130; ++i) {
    rawReq += "X-Hdr-" + std::to_string(i) + ": v\r\n";
  }
  rawReq += "\r\n";
  sendText(sock, rawReq);
  const auto resp = receiveHTTPResponseOrEOF(sock, std::chrono::milliseconds(2000));
  closeSocket(sock);
  httpListener->dispose();
  if (!resp.has_value() || resp->find("431") == std::string::npos) {
    throw std::runtime_error("FIX-09 HTTP/1.1 > 128 头未返回 431");
  }
}

inline void verifyServerFix05WebSocketSecurity(
    server::ServerCore& core,
    ofsn_context_t* allowed) {
  // 1. Origin 不匹配监听主机 -> 拒绝 403；匹配 Origin -> 101 升级；超 1024 分片 -> Close 1009。
  {
    auto wsListener = core.listen(allowed, listenOptions(server::NetworkServerProtocolWire::WebSocket));
    const auto port = wsListener->info(allowed).endpoint.port;

    const auto evilSock = connectLoopback(port);
    sendText(evilSock,
        "GET /ws HTTP/1.1\r\nHost: localhost\r\nOrigin: http://evil.example\r\n"
        "Upgrade: websocket\r\nConnection: Upgrade\r\n"
        "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n");
    const auto evilResp = receiveHTTPResponseOrEOF(evilSock, std::chrono::milliseconds(2000));
    closeSocket(evilSock);
    if (!evilResp.has_value() || evilResp->find("403") == std::string::npos) {
      wsListener->dispose();
      throw std::runtime_error("FIX-05 WS 越界 Origin 未返回 403");
    }

    // 合法 Origin 握手后发送 1025 个分片帧，服务端应回 1009 并断连。
    const auto fragSock = connectLoopback(port);
    sendText(fragSock,
        "GET /ws HTTP/1.1\r\nHost: 127.0.0.1:" + std::to_string(port)
        + "\r\nOrigin: http://127.0.0.1:" + std::to_string(port)
        + "\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
        "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n");
    const auto upgrade = receiveHTTPHeaders(fragSock);
    if (upgrade.find("101 Switching Protocols") == std::string::npos) {
      closeSocket(fragSock);
      wsListener->dispose();
      throw std::runtime_error("FIX-05 WS 合法 Origin 握手失败: " + upgrade);
    }
    auto sess = wsListener->accept(allowed);
    std::vector<std::uint8_t> burst;
    auto pushMasked = [&](std::uint8_t b0, std::uint8_t ch) {
      burst.push_back(b0);
      burst.push_back(0x81U);
      burst.push_back(0x11U);
      burst.push_back(0x22U);
      burst.push_back(0x33U);
      burst.push_back(0x44U);
      burst.push_back(static_cast<std::uint8_t>(ch ^ 0x11U));
    };
    pushMasked(0x01U, 'a');  // 非 FIN 文本首帧
    for (std::uint32_t i = 0; i < OFSN_LIMIT_WS_MAX_FRAGMENT_FRAMES_DEFAULT; ++i) {
      pushMasked(0x00U, 'b');  // 第 2..1025 个连续分片
    }
    sendAllRawServerBytes(fragSock, burst);
    const auto closeFrame = receiveServerFrame(fragSock);
    closeSocket(fragSock);
    sess->dispose();
    wsListener->dispose();
    if (closeFrame.opcode != 8U || closeFrame.payload.size() < 2U) {
      throw std::runtime_error("FIX-05 WS 分片超限未回复 Close 帧");
    }
    const std::uint16_t closeCode = static_cast<std::uint16_t>(
        (static_cast<unsigned char>(closeFrame.payload[0]) << 8U)
        | static_cast<unsigned char>(closeFrame.payload[1]));
    if (closeCode != 1009U) {
      throw std::runtime_error("FIX-05 WS 分片超限 Close 码非 1009: " + std::to_string(closeCode));
    }
  }

  // 2. requireOrigin=true 时缺失 Origin 头必须返回 403。
  {
    auto reqOriginOpts = listenOptions(server::NetworkServerProtocolWire::WebSocket);
    reqOriginOpts.limits.requireOrigin = true;
    auto listener = core.listen(allowed, reqOriginOpts);
    const auto sock = connectLoopback(listener->info(allowed).endpoint.port);
    sendText(sock,
        "GET /ws HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
        "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n");
    const auto resp = receiveHTTPResponseOrEOF(sock, std::chrono::milliseconds(2000));
    closeSocket(sock);
    listener->dispose();
    if (!resp.has_value() || resp->find("403") == std::string::npos) {
      throw std::runtime_error("FIX-05 WS requireOrigin=true 缺 Origin 未返回 403");
    }
  }
}

inline void verifyServerFix09Http2FloodAndContinuations(
    server::ServerCore& core,
    ofsn_context_t* allowed) {
  constexpr std::string_view kPreface = "PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n";

  // 1. 单请求超过 8 个连续 CONTINUATION 帧 -> GOAWAY(ENHANCE_YOUR_CALM)。
  {
    auto listener = core.listen(allowed, listenOptions(server::NetworkServerProtocolWire::HTTP2));
    const auto sock = connectLoopback(listener->info(allowed).endpoint.port);
    std::vector<std::uint8_t> wire(kPreface.begin(), kPreface.end());
    appendWave2H2Frame(wire, 0x04U, 0x00U, 0U, {});  // SETTINGS
    std::vector<std::uint8_t> hdrBlock;
    appendWave2HpackLiteral(hdrBlock, ":method", "GET");
    appendWave2HpackLiteral(hdrBlock, ":path", "/cont");
    appendWave2HpackLiteral(hdrBlock, ":scheme", "http");
    appendWave2HpackLiteral(hdrBlock, ":authority", "localhost");
    appendWave2H2Frame(wire, 0x01U, 0x01U, 1U, hdrBlock);  // HEADERS without END_HEADERS
    std::vector<std::uint8_t> contBlock;
    appendWave2HpackLiteral(contBlock, "x-cont", "val");
    for (int i = 0; i < 9; ++i) {
      appendWave2H2Frame(wire, 0x09U, 0x00U, 1U, contBlock);  // 9x CONTINUATION
    }
    sendAllRawServerBytes(sock, wire);
    const bool gotGoaway = expectH2GoawayEnhanceYourCalm(sock);
    closeSocket(sock);
    listener->dispose();
    if (!gotGoaway) {
      throw std::runtime_error("FIX-09 HTTP/2 >8 CONTINUATION 未返回 GOAWAY(ENHANCE_YOUR_CALM)");
    }
  }

  // 2. 10 秒窗口内 > 100 次 RST_STREAM -> GOAWAY(ENHANCE_YOUR_CALM)。
  {
    auto listener = core.listen(allowed, listenOptions(server::NetworkServerProtocolWire::HTTP2));
    const auto sock = connectLoopback(listener->info(allowed).endpoint.port);
    std::vector<std::uint8_t> wire(kPreface.begin(), kPreface.end());
    appendWave2H2Frame(wire, 0x04U, 0x00U, 0U, {});  // SETTINGS
    std::vector<std::uint8_t> hdrBlock;
    appendWave2HpackLiteral(hdrBlock, ":method", "GET");
    appendWave2HpackLiteral(hdrBlock, ":path", "/rst-flood");
    appendWave2HpackLiteral(hdrBlock, ":scheme", "http");
    appendWave2HpackLiteral(hdrBlock, ":authority", "localhost");
    const std::vector<std::uint8_t> cancelPayload{0U, 0U, 0U, 8U};  // CANCEL
    for (std::uint32_t idx = 0; idx < OFSN_LIMIT_H2_MAX_RST_PER_WINDOW_DEFAULT + 2U; ++idx) {
      const std::uint32_t sid = 1U + idx * 2U;
      appendWave2H2Frame(wire, 0x01U, 0x04U, sid, hdrBlock);
      appendWave2H2Frame(wire, 0x03U, 0x00U, sid, cancelPayload);
    }
    sendAllRawServerBytes(sock, wire);
    const bool gotGoaway = expectH2GoawayEnhanceYourCalm(sock);
    closeSocket(sock);
    listener->dispose();
    if (!gotGoaway) {
      throw std::runtime_error("FIX-09 HTTP/2 Rapid Reset (>100 RST) 未返回 GOAWAY(ENHANCE_YOUR_CALM)");
    }
  }
}

inline void verifyServerFix05H3RetryAndAntiAmplification(
    server::ServerCore& core,
    ofsn_context_t* allowed) {
  auto tlsOpts = listenOptions(server::NetworkServerProtocolWire::HTTP);
  tlsOpts.tls.mode = server::ServerTLSModeWire::Terminate;
  tlsOpts.tls.certificateRef = "fixture-cert";
  tlsOpts.tls.privateKeyRef = "fixture-key";
  tlsOpts.tls.enableHttp3 = true;
  auto listener = core.listen(allowed, tlsOpts);
  const auto port = listener->info(allowed).endpoint.port;

  Socket udp = ::socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
  if (udp == invalidSocket) {
    listener->dispose();
    throw std::runtime_error("FIX-05 H3 测试 UDP socket 创建失败");
  }
#if defined(_WIN32)
  DWORD rcvMs = 2000;
  (void)::setsockopt(udp, SOL_SOCKET, SO_RCVTIMEO, reinterpret_cast<const char*>(&rcvMs), sizeof(rcvMs));
#else
  timeval tv{2, 0};
  (void)::setsockopt(udp, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));
#endif
  sockaddr_in dest{};
  dest.sin_family = AF_INET;
  dest.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  dest.sin_port = htons(port);

  // 构造 1210 B QUIC v1 Initial（无 Token），服务端默认必须回复 Stateless Retry 且严格 <= 3 倍回包上限。
  std::vector<std::uint8_t> initPkt;
  initPkt.push_back(0xC3U);  // Long Header | Fixed Bit | Initial (00) | PN len
  initPkt.push_back(0x00U); initPkt.push_back(0x00U); initPkt.push_back(0x00U); initPkt.push_back(0x01U);  // v1
  initPkt.push_back(8U);  // DCID len
  for (int i = 0; i < 8; ++i) initPkt.push_back(static_cast<std::uint8_t>(0x10 + i));
  initPkt.push_back(8U);  // SCID len
  for (int i = 0; i < 8; ++i) initPkt.push_back(static_cast<std::uint8_t>(0x20 + i));
  initPkt.push_back(0x00U);  // Token len = 0
  initPkt.push_back(0x44U);  // Length varint = 1184 (0x44A0)
  initPkt.push_back(0xA0U);
  initPkt.resize(1210U, 0x00U);

  const int sent = ::sendto(
      udp, reinterpret_cast<const char*>(initPkt.data()), static_cast<int>(initPkt.size()),
      0, reinterpret_cast<const sockaddr*>(&dest), sizeof(dest));
  std::array<std::uint8_t, 2048> reply{};
  const int recvd = ::recv(udp, reinterpret_cast<char*>(reply.data()), static_cast<int>(reply.size()), 0);
  closeSocket(udp);
  listener->dispose();
  if (sent != 1210 || recvd <= 0) {
    throw std::runtime_error("FIX-05 H3 默认无 Token Initial 未收到 QUIC Retry");
  }
  if ((reply[0] & 0xF0U) != 0xF0U) {
    throw std::runtime_error("FIX-05 H3 首包响应不是 QUIC Retry");
  }
  if (static_cast<std::size_t>(recvd) > static_cast<std::size_t>(sent) * OFSN_LIMIT_QUIC_ANTI_AMPLIFICATION_RATIO_DEFAULT) {
    throw std::runtime_error("FIX-05 H3 Retry 超出 3 倍防放大上限");
  }
}

inline void verifyServerFix06Handles(ofsn_context_t* allowed) {
  const std::string listenOpts =
      "{\"endpoint\":{\"address\":{\"family\":1,\"scopeId\":null,\"value\":\"127.0.0.1\"},\"port\":0},"
      "\"limits\":{\"acceptTimeoutMs\":null,\"idleTimeoutMs\":null,\"maxFrameBytes\":null,\"maxSessions\":null},"
      "\"placement\":1,\"protocol\":1,\"provider\":1,\"tls\":null}";
  auto createListener = [&](ofsn_server_listener_t** outListener) {
    ofsn_server_listen_operation_t* op = nullptr;
    if (ofsn_server_listen(
            allowed, reinterpret_cast<const std::uint8_t*>(listenOpts.data()),
            listenOpts.size(), &op) != OFSN_OK || op == nullptr) {
      throw std::runtime_error("FIX-06 Server listen 失败");
    }
    ofsn_network_server_operation_state_t st = OFSN_NETWORK_SERVER_OPERATION_PENDING;
    for (;;) {
      if (ofsn_server_listen_operation_poll(op, &st) != OFSN_OK) break;
      if (st != OFSN_NETWORK_SERVER_OPERATION_PENDING) break;
      std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
    if (st != OFSN_NETWORK_SERVER_OPERATION_READY
        || ofsn_server_listen_operation_take_listener(op, outListener) != OFSN_OK
        || *outListener == nullptr) {
      (void)ofsn_server_listen_operation_destroy(op);
      throw std::runtime_error("FIX-06 Server take_listener 失败");
    }
    (void)ofsn_server_listen_operation_destroy(op);
  };

  ofsn_server_listener_t* l1 = nullptr;
  createListener(&l1);
  if (ofsn_server_listener_destroy(l1) != OFSN_OK
      || ofsn_server_listener_destroy(l1) != OFSN_ERR_NOT_INITIALIZED) {
    throw std::runtime_error("FIX-06 Server listener double-dispose 未返回 NOT_INITIALIZED");
  }
  ofsn_server_listener_t* l2 = nullptr;
  createListener(&l2);
  std::uint64_t len = 0U;
  if (ofsn_server_listener_info(allowed, l1, nullptr, 0U, &len) != OFSN_ERR_NOT_INITIALIZED
      || ofsn_server_listener_destroy(l1) != OFSN_ERR_NOT_INITIALIZED) {
    (void)ofsn_server_listener_destroy(l2);
    throw std::runtime_error("FIX-06 Server listener ABA 旧句柄未拦截");
  }
  if (ofsn_server_listener_destroy(l2) != OFSN_OK) {
    throw std::runtime_error("FIX-06 Server l2 释放失败");
  }
}

inline void verifyServerSecurityWave2Negatives(
    server::ServerCore& core,
    ofsn_context_t* allowed) {
  verifyServerFix09LimitsAndHeaders(core, allowed);
  verifyServerFix05WebSocketSecurity(core, allowed);
  verifyServerFix09Http2FloodAndContinuations(core, allowed);
  verifyServerFix05H3RetryAndAntiAmplification(core, allowed);
  verifyServerFix06Handles(allowed);
  std::cout << "SERVER_WAVE2_SECURITY_GREEN\n" << std::flush;
}

}  // namespace
