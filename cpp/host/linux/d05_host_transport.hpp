#pragma once

#if defined(__linux__)

#include "d05_message.hpp"
#include "d05_identity.hpp"
#include "d05_socket.hpp"

#include <array>
#include <cerrno>
#include <cstddef>
#include <cstdint>
#include <poll.h>
#include <sys/types.h>
#include <time.h>
#include <utility>

namespace ofsl::host::linux_d05 {

enum class GuestMessageResult { message, eof, invalid };

struct TransportWatchState final {
  int channelFd = -1;
  int pidFd = -1;
  pid_t childPid = -1;
  bool lost = false;
  bool halfClosed = false;
};

inline bool transport_deadline_after(timespec& deadline, long milliseconds) noexcept {
  timespec now{};
  if (clock_gettime(CLOCK_BOOTTIME, &now) != 0) return false;
  deadline.tv_sec = now.tv_sec + milliseconds / 1000;
  deadline.tv_nsec = now.tv_nsec + (milliseconds % 1000) * 1'000'000L;
  if (deadline.tv_nsec >= 1'000'000'000L) {
    ++deadline.tv_sec;
    deadline.tv_nsec -= 1'000'000'000L;
  }
  return true;
}

inline int transport_remaining_milliseconds(const timespec& deadline) noexcept {
  timespec now{};
  if (clock_gettime(CLOCK_BOOTTIME, &now) != 0) return -1;
  const long long nanoseconds = (static_cast<long long>(deadline.tv_sec) - now.tv_sec) * 1'000'000'000LL
      + deadline.tv_nsec - now.tv_nsec;
  if (nanoseconds <= 0) return 0;
  const long long milliseconds = (nanoseconds + 999'999LL) / 1'000'000LL;
  return milliseconds > 2'147'483'647LL ? 2'147'483'647 : static_cast<int>(milliseconds);
}

inline bool watch_guest_transport(void* userData) noexcept {
  auto* watch = static_cast<TransportWatchState*>(userData);
  if (watch == nullptr || watch->channelFd < 0 || watch->pidFd < 0 || watch->lost) return false;
  const short channelEvents = watch->halfClosed
      ? static_cast<short>(POLLHUP | POLLERR)
      : static_cast<short>(POLLIN | POLLHUP | POLLERR);
  pollfd descriptors[2]{{watch->channelFd, channelEvents, 0},
                        {watch->pidFd, static_cast<short>(POLLIN | POLLHUP | POLLERR), 0}};
  const int result = poll(descriptors, 2, 5);
  if (result < 0) {
    if (errno == EINTR) return !watch->lost;
    watch->lost = true;
    return false;
  }
  if (result == 0) return !watch->lost;
  if (descriptors[1].revents != 0 || (descriptors[0].revents & (POLLERR | POLLHUP | POLLNVAL)) != 0) {
    watch->lost = true;
    return false;
  }
  if (!watch->halfClosed && (descriptors[0].revents & POLLIN) != 0) {
    ReceivedPayloadFrame packet{};
    if (!receive_payload_frame(watch->channelFd, packet, MSG_DONTWAIT)) {
      watch->lost = true;
      return false;
    }
    if (packet.eof) {
      // Guest 半关闭写端（SHUT_WR）等待当前在途响应，保留读端以收口响应帧。
      watch->halfClosed = true;
      return true;
    }
    // G 不会在上一响应完成前发下一请求；待处理操作期间任何数据都属于越序输入。
    watch->lost = true;
    return false;
  }
  return true;
}

inline GuestMessageResult receive_guest_message(int channelFd, int pidFd, pid_t childPid,
    const std::array<std::uint8_t, 16>& epoch, std::uint64_t sequence,
    LogicalMessage& out, timespec& deadline) noexcept {
  if (channelFd < 0 || pidFd < 0 || childPid <= 1) return GuestMessageResult::invalid;
  MessageAssembler assembler{};
  bool begun = false;
  for (;;) {
    const int timeout = begun ? transport_remaining_milliseconds(deadline) : -1;
    if (begun && timeout <= 0) return GuestMessageResult::invalid;
    pollfd descriptors[2]{{channelFd, static_cast<short>(POLLIN | POLLHUP | POLLERR), 0},
                          {pidFd, static_cast<short>(POLLIN | POLLHUP | POLLERR), 0}};
    const int ready = poll(descriptors, 2, timeout);
    if (ready < 0) {
      if (errno == EINTR) continue;
      return GuestMessageResult::invalid;
    }
    if (ready == 0 || (descriptors[0].revents & POLLNVAL) != 0) return GuestMessageResult::invalid;
    if (!begun && (descriptors[0].revents & (POLLIN | POLLHUP)) != 0) {
      ReceivedPayloadFrame packet{};
      if (receive_payload_frame(channelFd, packet, MSG_DONTWAIT) && packet.eof) {
        return GuestMessageResult::eof;
      }
      if (descriptors[1].revents != 0) return GuestMessageResult::invalid;
      if (packet.size == 0) return GuestMessageResult::invalid;
      if (packet.credentials.pid != childPid || packet.credentials.uid != kGuestUid
          || packet.credentials.gid != kGuestGid) return GuestMessageResult::invalid;
      FrameFields fields{};
      const std::uint8_t* payload = nullptr;
      if (!decode_message_frame(packet.bytes.data(), packet.size, fields, &payload)
          || fields.type != kRequestType || fields.opcode < 1 || fields.opcode > 11) return GuestMessageResult::invalid;
      if (!transport_deadline_after(deadline, 30'000)
          || !begin_message(fields, kRequestType, epoch, sequence, kMaximumRequestBytes, assembler))
        return GuestMessageResult::invalid;
      begun = true;
      if (!append_message_frame(assembler, fields, payload, fields.payload_bytes)) return GuestMessageResult::invalid;
      if (assembler.nextFragment == assembler.first.fragment_count) break;
      continue;
    }
    if (descriptors[1].revents != 0) return GuestMessageResult::invalid;
    if (begun && transport_remaining_milliseconds(deadline) <= 0) return GuestMessageResult::invalid;
    if ((descriptors[0].revents & (POLLIN | POLLHUP | POLLERR)) == 0) continue;
    ReceivedPayloadFrame packet{};
    if (!receive_payload_frame(channelFd, packet, MSG_DONTWAIT)) return GuestMessageResult::invalid;
    if (packet.eof) return begun ? GuestMessageResult::invalid : GuestMessageResult::eof;
    if (packet.credentials.pid != childPid || packet.credentials.uid != kGuestUid
        || packet.credentials.gid != kGuestGid) return GuestMessageResult::invalid;
    FrameFields fields{};
    const std::uint8_t* payload = nullptr;
    if (!decode_message_frame(packet.bytes.data(), packet.size, fields, &payload)
        || fields.type != kRequestType || fields.opcode < 1 || fields.opcode > 11) return GuestMessageResult::invalid;
    if (!begun) {
      if (!transport_deadline_after(deadline, 30'000)
          || !begin_message(fields, kRequestType, epoch, sequence, kMaximumRequestBytes, assembler))
        return GuestMessageResult::invalid;
      begun = true;
    }
    if (!append_message_frame(assembler, fields, payload, fields.payload_bytes)) return GuestMessageResult::invalid;
    if (assembler.nextFragment == assembler.first.fragment_count) break;
  }
  if (!finish_message(std::move(assembler), out)) return GuestMessageResult::invalid;
  ApplicationEnvelope envelope{};
  if (!decode_application_envelope(out, envelope) || envelope.status != 0) return GuestMessageResult::invalid;
  return GuestMessageResult::message;
}

inline bool send_guest_message(int channelFd, int pidFd, pid_t childPid, LogicalMessage& response,
                               const timespec& deadline) noexcept {
  if (channelFd < 0 || pidFd < 0 || response.bytes.empty()
      || response.bytes.size() > kMaximumResponseBytes || response.bytes.size() > UINT32_MAX) return false;
  const std::size_t count = (response.bytes.size() + kMaximumPayloadBytes - 1) / kMaximumPayloadBytes;
  if (count == 0 || count > UINT16_MAX) return false;
  response.header.type = kResponseType;
  response.header.logical_total = static_cast<std::uint32_t>(response.bytes.size());
  response.header.fragment_count = static_cast<std::uint16_t>(count);
  response.header.fragment_index = 0;
  response.header.flags = 0;
  std::array<std::uint8_t, kMaximumFrameBytes> frame{};
  std::size_t frameLength = 0;
  for (std::size_t index = 0; index < count; ++index) {
    if (!encode_message_frames(response.header, response.bytes, frame, frameLength, index)) return false;
    for (;;) {
      if (send_payload_frame(channelFd, frame, frameLength)) break;
      if (errno == EINTR) continue;
      if (errno != EAGAIN && errno != EWOULDBLOCK) return false;
      const int timeout = transport_remaining_milliseconds(deadline);
      if (timeout <= 0) return false;
      pollfd descriptors[2]{{channelFd, POLLOUT, 0}, {pidFd, POLLIN, 0}};
      const int ready = poll(descriptors, 2, timeout);
      if (ready < 0) {
        if (errno == EINTR) continue;
        return false;
      }
      if (ready == 0 || descriptors[1].revents != 0 || (descriptors[0].revents & POLLNVAL) != 0) return false;
    }
  }
  return true;
}

}  // namespace ofsl::host::linux_d05

#endif  // defined(__linux__)
