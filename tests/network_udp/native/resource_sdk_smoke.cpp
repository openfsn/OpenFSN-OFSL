#if defined(_WIN32)
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <ws2tcpip.h>
#endif

#include "ofsn_network_udp.h"
#include "ofsn_context.h"

#include <array>
#include <chrono>
#include <cstdint>
#include <cstring>
#include <iostream>
#include <string>
#include <thread>

#if !defined(_WIN32)
int main() {
  std::cout << "NETWORK_UDP_C_ABI_SMOKE_SKIPPED_UNSUPPORTED_HOST\n";
  return 0;
}
#else

template <typename Operation, typename Poll>
ofsn_status_t waitUdpOperation(Operation* operation, Poll poll, ofsn_network_udp_operation_state_t* outState) {
  ofsn_network_udp_operation_state_t state = OFSN_NETWORK_UDP_OPERATION_PENDING;
  for (;;) {
    const auto status = poll(operation, &state);
    if (status != OFSN_OK) {
      if (outState != nullptr) *outState = state;
      return status;
    }
    if (state != OFSN_NETWORK_UDP_OPERATION_PENDING) {
      if (outState != nullptr) *outState = state;
      return OFSN_OK;
    }
    std::this_thread::sleep_for(std::chrono::milliseconds(1));
  }
}

ofsn_context_t* makeContext(const char* json) {
  ofsn_context_t* context = nullptr;
  if (ofsn_context_create_from_json(reinterpret_cast<const std::uint8_t*>(json), std::strlen(json), &context) != OFSN_OK) {
    return nullptr;
  }
  return context;
}

int main() {
  WSADATA data{};
  if (WSAStartup(MAKEWORD(2, 2), &data) != 0) return 10;
  SOCKET receiver = ::socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
  if (receiver == INVALID_SOCKET) return 11;
  DWORD timeoutMs = 2000;
  if (setsockopt(receiver, SOL_SOCKET, SO_RCVTIMEO,
      reinterpret_cast<const char*>(&timeoutMs), sizeof(timeoutMs)) != 0) return 12;
  sockaddr_in receiverAddress{};
  receiverAddress.sin_family = AF_INET;
  receiverAddress.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  receiverAddress.sin_port = 0;
  if (::bind(receiver, reinterpret_cast<const sockaddr*>(&receiverAddress), sizeof(receiverAddress)) != 0) return 13;
  int receiverAddressLength = sizeof(receiverAddress);
  if (getsockname(receiver, reinterpret_cast<sockaddr*>(&receiverAddress), &receiverAddressLength) != 0) return 14;
  const auto receiverPort = ntohs(receiverAddress.sin_port);

  auto* denied = makeContext("[]");
  auto* allowed = makeContext("[\"network.udp.bind\",\"network.udp.read\",\"network.udp.write\"]");
  if (denied == nullptr || allowed == nullptr) return 15;
  const std::string localEndpoint = "{\"address\":{\"family\":1,\"scopeId\":null,\"value\":\"127.0.0.1\"},\"port\":0}";
  const std::string peerEndpoint = "{\"address\":{\"family\":1,\"scopeId\":null,\"value\":\"127.0.0.1\"},\"port\":" + std::to_string(receiverPort) + "}";
  const std::string bindOptions = "{\"broadcast\":false,\"provider\":null,\"reuseAddress\":false,\"timeoutMs\":1000}";
  const std::string operationOptions = "{\"provider\":null,\"timeoutMs\":1000}";

  ofsn_udp_bind_operation_t* bindOperation = nullptr;
  if (ofsn_udp_bind(denied,
      reinterpret_cast<const std::uint8_t*>(localEndpoint.data()), localEndpoint.size(),
      reinterpret_cast<const std::uint8_t*>(bindOptions.data()), bindOptions.size(),
      &bindOperation) != OFSN_ERR_PERMISSION_DENIED || bindOperation != nullptr) return 20;
  if (ofsn_udp_bind(allowed,
      reinterpret_cast<const std::uint8_t*>(localEndpoint.data()), localEndpoint.size(),
      reinterpret_cast<const std::uint8_t*>(bindOptions.data()), bindOptions.size(),
      &bindOperation) != OFSN_OK || bindOperation == nullptr) return 21;
  ofsn_network_udp_operation_state_t state{};
  if (waitUdpOperation(bindOperation, ofsn_udp_bind_operation_poll, &state) != OFSN_OK
      || state != OFSN_NETWORK_UDP_OPERATION_READY) return 22;
  ofsn_udp_socket_t* socket = nullptr;
  if (ofsn_udp_bind_operation_take_socket(bindOperation, &socket) != OFSN_OK || socket == nullptr) return 23;
  if (ofsn_udp_bind_operation_take_socket(bindOperation, &socket) != OFSN_ERR_BUSY) return 24;
  if (ofsn_udp_bind_operation_destroy(bindOperation) != OFSN_OK) return 25;

  std::uint64_t infoLength = 0;
  if (ofsn_udp_socket_info(allowed, socket, nullptr, 0, &infoLength) != OFSN_OK || infoLength == 0) return 30;
  std::array<std::uint8_t, 4096> info{};
  if (ofsn_udp_socket_info(allowed, socket, info.data(), info.size(), &infoLength) != OFSN_OK || infoLength == 0) return 31;
  const std::string infoJson(reinterpret_cast<const char*>(info.data()), static_cast<std::size_t>(infoLength));
  const auto portMarker = infoJson.find("\"port\":");
  if (portMarker == std::string::npos) return 32;
  const auto socketPort = static_cast<std::uint16_t>(std::stoul(infoJson.substr(portMarker + 7)));

  const std::array<std::uint8_t, 6> payload{0, 1, 2, 0, 0xff, 3};
  ofsn_udp_socket_write_operation_t* writeOperation = nullptr;
  if (ofsn_udp_socket_write(allowed, socket,
      reinterpret_cast<const std::uint8_t*>(peerEndpoint.data()), peerEndpoint.size(),
      payload.data(), payload.size(),
      reinterpret_cast<const std::uint8_t*>(operationOptions.data()), operationOptions.size(),
      &writeOperation) != OFSN_OK || writeOperation == nullptr) return 40;
  if (waitUdpOperation(writeOperation, ofsn_udp_socket_write_operation_poll, &state) != OFSN_OK
      || state != OFSN_NETWORK_UDP_OPERATION_READY) return 41;
  std::uint64_t written = 0;
  if (ofsn_udp_socket_write_operation_take_scalar(writeOperation, &written) != OFSN_OK || written != payload.size()) return 41;
  if (ofsn_udp_socket_write_operation_destroy(writeOperation) != OFSN_OK) return 42;

  std::array<std::uint8_t, 64> received{};
  sockaddr_in peer{};
  int peerLength = sizeof(peer);
  const int receivedLength = recvfrom(receiver, reinterpret_cast<char*>(received.data()),
      static_cast<int>(received.size()), 0, reinterpret_cast<sockaddr*>(&peer), &peerLength);
  if (receivedLength != static_cast<int>(payload.size()) || std::memcmp(received.data(), payload.data(), payload.size()) != 0) return 43;

  sockaddr_in socketAddress{};
  socketAddress.sin_family = AF_INET;
  socketAddress.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  socketAddress.sin_port = htons(socketPort);
  const std::array<std::uint8_t, 7> inbound{9, 0, 8, 0xff, 7, 0, 6};
  if (sendto(receiver, reinterpret_cast<const char*>(inbound.data()),
      static_cast<int>(inbound.size()), 0,
      reinterpret_cast<const sockaddr*>(&socketAddress), sizeof(socketAddress)) != static_cast<int>(inbound.size())) return 44;
  ofsn_udp_socket_read_operation_t* readOperation = nullptr;
  if (ofsn_udp_socket_read(allowed, socket, 64,
      reinterpret_cast<const std::uint8_t*>(operationOptions.data()), operationOptions.size(),
      &readOperation) != OFSN_OK || readOperation == nullptr) return 45;
  if (waitUdpOperation(readOperation, ofsn_udp_socket_read_operation_poll, &state) != OFSN_OK || state != OFSN_NETWORK_UDP_OPERATION_READY) return 46;
  std::uint64_t metadataLength = 0;
  if (ofsn_udp_socket_read_operation_take_info_json(readOperation, nullptr, 0, &metadataLength) != OFSN_OK || metadataLength == 0) return 47;
  std::array<std::uint8_t, 1024> metadata{};
  if (ofsn_udp_socket_read_operation_take_info_json(readOperation, metadata.data(), metadata.size(), &metadataLength) != OFSN_OK) return 48;
  std::uint64_t inboundLength = 0;
  if (ofsn_udp_socket_read_operation_take_payload_bytes(readOperation, nullptr, 0, &inboundLength) != OFSN_OK || inboundLength != inbound.size()) return 49;
  std::array<std::uint8_t, 64> inboundCopy{};
  if (ofsn_udp_socket_read_operation_take_payload_bytes(readOperation, inboundCopy.data(), inboundCopy.size(), &inboundLength) != OFSN_OK
      || std::memcmp(inboundCopy.data(), inbound.data(), inbound.size()) != 0) return 50;
  const std::string metadataJson(reinterpret_cast<const char*>(metadata.data()), static_cast<std::size_t>(metadataLength));
  if (metadataJson.find("\"truncated\":false") == std::string::npos
      || metadataJson.find("\"peer\"") == std::string::npos
      || metadataJson.find("payload") != std::string::npos
      || metadataJson.find("base64") != std::string::npos) return 51;
  if (ofsn_udp_socket_read_operation_destroy(readOperation) != OFSN_OK) return 52;

  if (ofsn_udp_socket_destroy(socket) != OFSN_OK) return 60;
  ofsn_context_destroy(denied);
  ofsn_context_destroy(allowed);
  closesocket(receiver);
  WSACleanup();
  std::cout << "NETWORK_UDP_C_ABI_HARNESS_GREEN\n";
  return 0;
}
#endif
