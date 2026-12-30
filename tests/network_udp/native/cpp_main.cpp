#if defined(_WIN32)
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <ws2tcpip.h>
#else
#include <net/if.h>
#endif

#include "network_udp_core.h"
#include "ofsn_context.h"
#include "security_wave2_fixture.hpp"

#include <atomic>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <iostream>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

namespace udp = ofsl::network_udp;
namespace pal = ofsl::network::pal;

template <typename Function>
void expectStatus(Function&& function, ofsn_status_t expected, const char* label) {
  try {
    function();
  } catch (const pal::NetworkProviderError& error) {
    if (error.status() == expected) return;
    throw std::runtime_error(std::string(label) + " 返回了错误状态");
  }
  throw std::runtime_error(std::string(label) + " 未拒绝");
}

ofsn_context_t* makeContext(const std::string& permissions) {
  ofsn_context_t* context = nullptr;
  if (ofsn_context_create_from_json(
          reinterpret_cast<const std::uint8_t*>(permissions.data()),
          permissions.size(), &context) != OFSN_OK) {
    throw std::runtime_error("context 创建失败");
  }
  return context;
}

int main() {
  try {
    udp::UDPCore core;
    const udp::IPEndpointWire loopback{{udp::IPFamilyWire::IPv4, "127.0.0.1", std::nullopt}, 0};
    udp::UDPBindOptions bindOptions{};
    udp::NetworkOperationOptions ioOptions{};
    ioOptions.timeoutMs = 1000;

    auto* denied = makeContext("[]");
    expectStatus([&] { (void)core.bind(denied, loopback, bindOptions); }, OFSN_ERR_PERMISSION_DENIED, "bind permission");
    ofsn_context_destroy(denied);

    auto* bindOnly = makeContext("[\"network.udp.bind\"]");
    auto bindOnlySocket = core.bind(bindOnly, loopback, bindOptions);
    expectStatus([&] { (void)bindOnlySocket->read(bindOnly, 16, ioOptions); }, OFSN_ERR_PERMISSION_DENIED, "read permission");
    bindOnlySocket->dispose();

    auto* allowed = makeContext("[\"network.udp.bind\",\"network.udp.read\",\"network.udp.write\",\"network.udp.join\",\"network.udp.detach\",\"network.udp.configure\"]");
    auto receiver = core.bind(allowed, loopback, bindOptions);
    auto sender = core.bind(allowed, loopback, bindOptions);
    const udp::IPAddressWire group{udp::IPFamilyWire::IPv4, "239.255.42.1", std::nullopt};
    expectStatus([&] { sender->multicast(bindOnly, &group, &loopback.address, true, {}); },
                 OFSN_ERR_PERMISSION_DENIED, "绑定权限不含加入组播");
    ofsn_context_destroy(bindOnly);
    expectStatus([&] { sender->multicast(allowed, &loopback.address, nullptr, true, {}); },
                 OFSN_ERR_INVALID_ARG, "拒绝单播地址");
    expectStatus([&] { sender->multicast(allowed, nullptr, nullptr, false, {}); },
                 OFSN_ERR_INVALID_ARG, "拒绝空 configure 参数");
    expectStatus([&] { sender->multicast(allowed, nullptr, nullptr, false, {0U, std::nullopt}); },
                 OFSN_ERR_INVALID_ARG, "拒绝 TTL=0");
    expectStatus([&] { sender->multicast(allowed, nullptr, nullptr, false, {256U, true}); },
                 OFSN_ERR_INVALID_ARG, "拒绝越界 TTL");
    sender->multicast(allowed, &group, &loopback.address, true, {1U, true});
    sender->multicast(allowed, nullptr, nullptr, false, {2U, false});
    sender->multicast(allowed, &group, &loopback.address, false, {});

    // P1-NET-8：校验 C ABI configureMulticast 正确解码 Canonical JSON "null"（4 字节），不得把 null/null 当作有效操作放行。
    {
      const std::string epJson = "{\"address\":{\"family\":1,\"scopeId\":null,\"value\":\"127.0.0.1\"},\"port\":0}";
      const std::string bindJson = "{\"broadcast\":false,\"provider\":null,\"reuseAddress\":true,\"timeoutMs\":1000}";
      ofsn_udp_socket_t* rawUdp = nullptr;
      if (udp::bind(allowed, reinterpret_cast<const std::uint8_t*>(epJson.data()), epJson.size(),
              reinterpret_cast<const std::uint8_t*>(bindJson.data()), bindJson.size(), &rawUdp) != OFSN_OK
          || rawUdp == nullptr) {
        throw std::runtime_error("C ABI UDP bind 失败");
      }
      const char* nullLit = "null";
      if (udp::configureMulticast(allowed, rawUdp,
              reinterpret_cast<const std::uint8_t*>(nullLit), 4,
              reinterpret_cast<const std::uint8_t*>(nullLit), 4) != OFSN_ERR_INVALID_ARG) {
        throw std::runtime_error("P1-NET-8：Canonical JSON null/null 必须拒绝为 INVALID_ARG");
      }
      if (udp::configureMulticast(allowed, rawUdp, nullptr, 0, nullptr, 0) != OFSN_ERR_INVALID_ARG) {
        throw std::runtime_error("P1-NET-8：空缓冲 configureMulticast 必须拒绝为 INVALID_ARG");
      }
      if (udp::configureMulticast(allowed, rawUdp,
              reinterpret_cast<const std::uint8_t*>("256"), 3,
              reinterpret_cast<const std::uint8_t*>(nullLit), 4) != OFSN_ERR_INVALID_ARG) {
        throw std::runtime_error("P1-NET-8：越界 uint8 ttl 必须拒绝为 INVALID_ARG");
      }
      if (udp::configureMulticast(allowed, rawUdp,
              reinterpret_cast<const std::uint8_t*>("1"), 1,
              reinterpret_cast<const std::uint8_t*>(nullLit), 4) != OFSN_OK) {
        throw std::runtime_error("C ABI 单设 ttl 应成功");
      }
      if (udp::configureMulticast(allowed, rawUdp,
              reinterpret_cast<const std::uint8_t*>(nullLit), 4,
              reinterpret_cast<const std::uint8_t*>("false"), 5) != OFSN_OK) {
        throw std::runtime_error("C ABI 单设 loopback 应成功");
      }
      (void)udp::dispose(rawUdp);
    }

    // P1-NET-8：IPv6 组播保留与校验 scopeId。
    try {
      const udp::IPEndpointWire v6Any{{udp::IPFamilyWire::IPv6, "::", std::nullopt}, 0};
      auto v6Socket = core.bind(allowed, v6Any, bindOptions);
      const udp::IPAddressWire v6GroupScope1{udp::IPFamilyWire::IPv6, "ff02::1", 1U};
      const udp::IPAddressWire v6IfaceScope2{udp::IPFamilyWire::IPv6, "::", 2U};
      expectStatus([&] { v6Socket->multicast(allowed, &v6GroupScope1, &v6IfaceScope2, true, {}); },
                   OFSN_ERR_INVALID_ARG, "IPv6 group 与 interface scopeId 冲突必须拒绝");
      const udp::IPAddressWire v6BadScope{udp::IPFamilyWire::IPv6, "ff02::1", 999999U};
      expectStatus([&] { v6Socket->multicast(allowed, &v6BadScope, nullptr, true, {}); },
                   OFSN_ERR_INVALID_ARG, "无效 IPv6 scopeId 不得静默丢弃");
#if !defined(_WIN32)
      const unsigned int loIdx = if_nametoindex("lo");
      if (loIdx != 0U) {
        const udp::IPAddressWire v6LoGroup{udp::IPFamilyWire::IPv6, "ff02::1", static_cast<std::uint32_t>(loIdx)};
        v6Socket->multicast(allowed, &v6LoGroup, nullptr, true, {1U, true});
        v6Socket->multicast(allowed, &v6LoGroup, nullptr, false, {});
      }
#endif
      v6Socket->dispose();
    } catch (const pal::NetworkProviderError& error) {
      if (error.status() != OFSN_ERR_INVALID_ARG && error.status() != OFSN_ERR_NOT_SUPPORTED
          && error.status() != OFSN_ERR_INTERNAL) {
        throw;
      }
    }
    const auto receiverInfo = receiver->info(allowed);
    const auto senderInfo = sender->info(allowed);
    if (receiverInfo.local.port == 0 || senderInfo.local.port == 0) throw std::runtime_error("port=0 未物化");

    const std::vector<std::byte> firstPayload{std::byte{1}, std::byte{2}, std::byte{3}};
    if (sender->write(allowed, receiverInfo.local, firstPayload, ioOptions) != firstPayload.size()) {
      throw std::runtime_error("UDP write 长度错误");
    }
    const auto first = receiver->read(allowed, 32, ioOptions);
    if (first.payload != firstPayload || first.truncated || first.peer.port != senderInfo.local.port) {
      throw std::runtime_error("UDP datagram 内容或 peer 错误");
    }

    const std::vector<std::byte> a{std::byte{'a'}};
    const std::vector<std::byte> bc{std::byte{'b'}, std::byte{'c'}};
    (void)sender->write(allowed, receiverInfo.local, a, ioOptions);
    (void)sender->write(allowed, receiverInfo.local, bc, ioOptions);
    if (receiver->read(allowed, 32, ioOptions).payload != a
        || receiver->read(allowed, 32, ioOptions).payload != bc) {
      throw std::runtime_error("UDP datagram 边界被合并或拆分");
    }

    const std::vector<std::byte> empty;
    (void)sender->write(allowed, receiverInfo.local, empty, ioOptions);
    const auto zeroLength = receiver->read(allowed, 1, ioOptions);
    if (!zeroLength.payload.empty() || zeroLength.truncated) throw std::runtime_error("zero-length datagram 错误");

    const std::vector<std::byte> tooLarge(65508, std::byte{1});
    expectStatus(
        [&] { (void)sender->write(allowed, receiverInfo.local, tooLarge, ioOptions); },
        OFSN_ERR_RESOURCE_EXHAUSTED, "oversize datagram");

    const std::vector<std::byte> truncation(32, std::byte{7});
    (void)sender->write(allowed, receiverInfo.local, truncation, ioOptions);
    expectStatus([&] { (void)receiver->read(allowed, 4, ioOptions); }, OFSN_ERR_RESOURCE_EXHAUSTED, "truncated datagram");

    udp::NetworkOperationOptions shortTimeout{};
    shortTimeout.timeoutMs = 30;
    expectStatus([&] { (void)receiver->read(allowed, 16, shortTimeout); }, OFSN_ERR_TIMEOUT, "read timeout");
    if (receiver->info(allowed).state != udp::NetworkResourceStateWire::Open) {
      throw std::runtime_error("timeout 错误关闭 socket");
    }

    const udp::IPEndpointWire broadcast{{udp::IPFamilyWire::IPv4, "255.255.255.255", std::nullopt}, 39001};
    expectStatus(
        [&] { (void)sender->write(allowed, broadcast, firstPayload, ioOptions); },
        OFSN_ERR_PERMISSION_DENIED,
        "broadcast denied");

    std::atomic<ofsn_status_t> interrupted{OFSN_OK};
    std::thread pending([&] {
      try {
        udp::NetworkOperationOptions longWait{};
        longWait.timeoutMs = 5000;
        (void)receiver->read(allowed, 16, longWait);
      } catch (const pal::NetworkProviderError& error) {
        interrupted.store(error.status());
      }
    });
    std::this_thread::sleep_for(std::chrono::milliseconds(100));
    receiver->dispose();
    receiver->dispose();
    pending.join();
    if (interrupted.load() != OFSN_ERR_NOT_INITIALIZED) throw std::runtime_error("dispose 未中断 pending read");
    expectStatus([&] { (void)receiver->info(allowed); }, OFSN_ERR_NOT_INITIALIZED, "disposed info");

    udp::test::verifyUdpWave2Fix06Handles(allowed);
    sender->dispose();
    ofsn_context_destroy(allowed);
    std::cout << "NETWORK_UDP_NATIVE_HARNESS_GREEN\n";
    return 0;
  } catch (const std::exception& error) {
    std::cerr << error.what() << '\n';
    return 2;
  }
}
