#pragma once

#include "d05_identity.hpp"
#include "d05_message.hpp"
#include "d05_socket.hpp"

#include <array>
#include <cerrno>
#include <cstddef>
#include <cstdint>
#include <poll.h>
#include <sys/socket.h>
#include <time.h>
#include <utility>
#include <unistd.h>

namespace ofsl::host::linux_d05 {

enum class StreamReadResult { message, eof, host_closed, invalid };
enum class StreamReadStep { complete, eof, host_closed, invalid };

inline int stream_remaining_milliseconds(const timespec& deadline) noexcept;

inline bool read_stream_exact(int fd, std::uint8_t* output, std::size_t length,
                              std::size_t* out_read) noexcept {
  if (out_read == nullptr || (length != 0 && output == nullptr)) return false;
  *out_read = 0;
  while (*out_read < length) {
    const ssize_t received = read(fd, output + *out_read, length - *out_read);
    if (received < 0) {
      if (errno == EINTR) continue;
      return false;
    }
    if (received == 0) return false;
    *out_read += static_cast<std::size_t>(received);
  }
  return true;
}

inline bool write_stream_exact(int fd, const std::uint8_t* input, std::size_t length) noexcept {
  if (length != 0 && input == nullptr) return false;
  std::size_t written = 0;
  while (written < length) {
    const ssize_t result = write(fd, input + written, length - written);
    if (result < 0) {
      if (errno == EINTR) continue;
      return false;
    }
    if (result == 0) return false;
    written += static_cast<std::size_t>(result);
  }
  return true;
}

inline bool write_stream_exact_watched(int fd, int watchFd, const std::uint8_t* input,
    std::size_t length, const timespec& deadline) noexcept {
  if (fd < 0 || watchFd < 0 || (length != 0 && input == nullptr)) return false;
  std::size_t written = 0;
  while (written < length) {
    const ssize_t result = write(fd, input + written, length - written);
    if (result > 0) {
      written += static_cast<std::size_t>(result);
      continue;
    }
    if (result == 0) return false;
    if (errno == EINTR) continue;
    if (errno != EAGAIN && errno != EWOULDBLOCK) return false;
    const int timeout = stream_remaining_milliseconds(deadline);
    if (timeout <= 0) return false;
    pollfd descriptors[2]{{fd, POLLOUT, 0}, {watchFd, static_cast<short>(POLLIN | POLLHUP | POLLERR), 0}};
    const int ready = poll(descriptors, 2, timeout);
    if (ready < 0) {
      if (errno == EINTR) continue;
      return false;
    }
    if (ready == 0 || (descriptors[0].revents & POLLNVAL) != 0
        || (descriptors[1].revents & POLLNVAL) != 0) return false;
    if ((descriptors[1].revents & (POLLIN | POLLHUP | POLLERR)) != 0) {
      ReceivedPayloadFrame packet{};
      if (!receive_payload_frame(watchFd, packet, MSG_DONTWAIT) || packet.eof) return false;
      return false;
    }
  }
  return true;
}

inline bool stream_deadline_after(timespec& deadline, long milliseconds) noexcept {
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

inline int stream_remaining_milliseconds(const timespec& deadline) noexcept {
  timespec now{};
  if (clock_gettime(CLOCK_BOOTTIME, &now) != 0) return -1;
  const long long nanoseconds = (static_cast<long long>(deadline.tv_sec) - now.tv_sec) * 1'000'000'000LL
      + deadline.tv_nsec - now.tv_nsec;
  if (nanoseconds <= 0) return 0;
  const long long milliseconds = (nanoseconds + 999'999LL) / 1'000'000LL;
  return milliseconds > 2'147'483'647LL ? 2'147'483'647 : static_cast<int>(milliseconds);
}

inline StreamReadStep read_stream_exact_watched(int fd, int watchFd,
    std::uint8_t* output, std::size_t length, std::size_t* outRead,
    bool allowCleanEof, timespec& deadline, bool& deadlineStarted) noexcept {
  if (outRead == nullptr || fd < 0 || watchFd < 0 || (length != 0 && output == nullptr))
    return StreamReadStep::invalid;
  *outRead = 0;
  while (*outRead < length) {
    pollfd descriptors[2]{{fd, static_cast<short>(POLLIN | POLLHUP | POLLERR), 0},
                          {watchFd, static_cast<short>(POLLIN | POLLHUP | POLLERR), 0}};
    int timeout = -1;
    if (deadlineStarted) {
      timeout = stream_remaining_milliseconds(deadline);
      if (timeout <= 0) return StreamReadStep::invalid;
    }
    const int ready = poll(descriptors, 2, timeout);
    if (ready < 0) {
      if (errno == EINTR) continue;
      return StreamReadStep::invalid;
    }
    if (ready == 0 || (descriptors[0].revents & POLLNVAL) != 0
        || (descriptors[1].revents & POLLNVAL) != 0) return StreamReadStep::invalid;
    if ((descriptors[1].revents & (POLLIN | POLLHUP | POLLERR)) != 0) {
      ReceivedPayloadFrame packet{};
      if (!receive_payload_frame(watchFd, packet, MSG_DONTWAIT)) return StreamReadStep::invalid;
      return packet.eof ? StreamReadStep::host_closed : StreamReadStep::invalid;
    }
    if ((descriptors[0].revents & (POLLIN | POLLHUP | POLLERR)) == 0) continue;
    const ssize_t received = read(fd, output + *outRead, length - *outRead);
    if (received < 0) {
      if (errno == EINTR || errno == EAGAIN || errno == EWOULDBLOCK) continue;
      return StreamReadStep::invalid;
    }
    if (received == 0) {
      return allowCleanEof && *outRead == 0 ? StreamReadStep::eof : StreamReadStep::invalid;
    }
    *outRead += static_cast<std::size_t>(received);
    if (!deadlineStarted) {
      if (!stream_deadline_after(deadline, 30'000)) return StreamReadStep::invalid;
      deadlineStarted = true;
    }
  }
  return StreamReadStep::complete;
}

inline StreamReadStep read_stream_frame(int fd, int watchFd, ReceivedPayloadFrame& out,
                                        bool allowCleanEof, timespec& deadline,
                                        bool& deadlineStarted) noexcept {
  out = {};
  std::array<std::uint8_t, kFrameHeaderBytes> header{};
  std::size_t header_read = 0;
  const auto headerResult = read_stream_exact_watched(fd, watchFd, header.data(), header.size(),
      &header_read, allowCleanEof, deadline, deadlineStarted);
  if (headerResult != StreamReadStep::complete) return headerResult;
  FrameFields fields{};
  const std::uint8_t* payload = nullptr;
  std::memcpy(out.bytes.data(), header.data(), header.size());
  if (!decode_frame_header(out.bytes.data(), kFrameHeaderBytes, fields)) return StreamReadStep::invalid;
  if (fields.payload_bytes > kMaximumPayloadBytes) return StreamReadStep::invalid;
  if (fields.payload_bytes != 0) {
    std::size_t payload_read = 0;
    const auto payloadResult = read_stream_exact_watched(fd, watchFd,
        out.bytes.data() + kFrameHeaderBytes, fields.payload_bytes, &payload_read,
        false, deadline, deadlineStarted);
    if (payloadResult != StreamReadStep::complete) return payloadResult;
  }
  out.size = kFrameHeaderBytes + fields.payload_bytes;
  if (!decode_message_frame(out.bytes.data(), out.size, fields, &payload)) return StreamReadStep::invalid;
  return StreamReadStep::complete;
}

inline StreamReadResult read_stream_message(int fd, int watchFd, std::uint64_t expected_sequence,
                                            LogicalMessage& out) noexcept {
  const std::array<std::uint8_t, 16> unbound_epoch{};
  MessageAssembler assembler{};
  timespec deadline{};
  bool deadlineStarted = false;
  ReceivedPayloadFrame frame{};
  auto frameResult = read_stream_frame(fd, watchFd, frame, true, deadline, deadlineStarted);
  if (frameResult == StreamReadStep::eof) return StreamReadResult::eof;
  if (frameResult == StreamReadStep::host_closed) return StreamReadResult::host_closed;
  if (frameResult != StreamReadStep::complete) return StreamReadResult::invalid;
  FrameFields fields{};
  const std::uint8_t* payload = nullptr;
  if (!decode_message_frame(frame.bytes.data(), frame.size, fields, &payload)
      || fields.type != kRequestType || fields.opcode < 1 || fields.opcode > 11
      || !begin_message(fields, kRequestType, unbound_epoch, expected_sequence,
                        kMaximumRequestBytes, assembler)
      || !append_message_frame(assembler, fields, payload, fields.payload_bytes)) return StreamReadResult::invalid;
  for (std::uint16_t index = 1; index < fields.fragment_count; ++index) {
    frameResult = read_stream_frame(fd, watchFd, frame, false, deadline, deadlineStarted);
    if (frameResult != StreamReadStep::complete
        || !decode_message_frame(frame.bytes.data(), frame.size, fields, &payload)
        || !append_message_frame(assembler, fields, payload, fields.payload_bytes)) return StreamReadResult::invalid;
  }
  if (!finish_message(std::move(assembler), out)) return StreamReadResult::invalid;
  ApplicationEnvelope envelope{};
  if (!decode_application_envelope(out, envelope) || envelope.status != 0) return StreamReadResult::invalid;
  return StreamReadResult::message;
}

}  // namespace ofsl::host::linux_d05
