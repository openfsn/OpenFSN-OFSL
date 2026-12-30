#pragma once

#include "d05_protocol.hpp"

#include <array>
#include <cerrno>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <sys/socket.h>
#include <unistd.h>

namespace ofsl::host::linux_d05 {

struct ReceivedFrame final {
  std::array<std::uint8_t, kFrameBytes> bytes{};
  struct ucred credentials{};
  bool eof = false;
};

struct ReceivedPayloadFrame final {
  std::array<std::uint8_t, kMaximumFrameBytes> bytes{};
  std::size_t size = 0;
  struct ucred credentials{};
  bool eof = false;
};

inline bool collect_credentials(msghdr& message, struct ucred& credentials) noexcept {
  bool valid = (message.msg_flags & (MSG_TRUNC | MSG_CTRUNC)) == 0;
  unsigned credential_count = 0;
  for (cmsghdr* header = CMSG_FIRSTHDR(&message); header != nullptr; header = CMSG_NXTHDR(&message, header)) {
    if (header->cmsg_level == SOL_SOCKET && header->cmsg_type == SCM_CREDENTIALS
        && header->cmsg_len == CMSG_LEN(sizeof(struct ucred))) {
      credentials = *reinterpret_cast<const struct ucred*>(CMSG_DATA(header));
      ++credential_count;
      continue;
    }
    if (header->cmsg_level == SOL_SOCKET && header->cmsg_type == SCM_RIGHTS
        && header->cmsg_len >= CMSG_LEN(0)) {
      const std::size_t bytes = header->cmsg_len - CMSG_LEN(0);
      const auto* descriptors = reinterpret_cast<const int*>(CMSG_DATA(header));
      for (std::size_t index = 0; index < bytes / sizeof(int); ++index) (void)close(descriptors[index]);
    }
    valid = false;
  }
  return valid && credential_count == 1;
}

inline bool receive_frame(int socket_fd, ReceivedFrame& out, int flags = 0, bool diagnose = false) noexcept {
  alignas(cmsghdr) std::array<unsigned char,
      CMSG_SPACE(sizeof(struct ucred)) + CMSG_SPACE(sizeof(int) * 16)> control{};
  iovec vector{out.bytes.data(), out.bytes.size()};
  msghdr message{};
  message.msg_iov = &vector;
  message.msg_iovlen = 1;
  message.msg_control = control.data();
  message.msg_controllen = control.size();
  const ssize_t received = recvmsg(socket_fd, &message, flags | MSG_CMSG_CLOEXEC);
  if (received < 0) {
    const int receive_errno = errno;
    if (diagnose) {
      std::fprintf(stderr,
                   "D05_DIAG G event=post_ready_recvmsg_failed errno=%d result=%zd flags=%d control_capacity=%zu\n",
                   receive_errno, received, message.msg_flags, message.msg_controllen);
    }
    return false;
  }
  if (received == 0) {
    if (message.msg_controllen == 0
        && (message.msg_flags == 0 || message.msg_flags == MSG_CMSG_CLOEXEC)) {
      out.eof = true;
      return true;
    }
    (void)collect_credentials(message, out.credentials);
    if (diagnose) {
      std::fprintf(stderr,
                   "D05_DIAG G event=post_ready_recvmsg_invalid_eof result=%zd flags=%d control_bytes=%zu\n",
                   received, message.msg_flags, message.msg_controllen);
    }
    return false;
  }
  if (static_cast<std::size_t>(received) != out.bytes.size()) {
    (void)collect_credentials(message, out.credentials);
    if (diagnose) {
      std::fprintf(stderr,
                   "D05_DIAG G event=post_ready_recvmsg_invalid_size result=%zd flags=%d control_bytes=%zu\n",
                   received, message.msg_flags, message.msg_controllen);
    }
    return false;
  }
  const bool credentials_valid = collect_credentials(message, out.credentials);
  if (!credentials_valid && diagnose) {
    std::fprintf(stderr,
                 "D05_DIAG G event=post_ready_recvmsg_invalid_control result=%zd flags=%d control_bytes=%zu\n",
                 received, message.msg_flags, message.msg_controllen);
  }
  return credentials_valid;
}

inline bool receive_payload_frame(int socket_fd, ReceivedPayloadFrame& out, int flags = 0) noexcept {
  alignas(cmsghdr) std::array<unsigned char,
      CMSG_SPACE(sizeof(struct ucred)) + CMSG_SPACE(sizeof(int) * 16)> control{};
  iovec vector{out.bytes.data(), out.bytes.size()};
  msghdr message{};
  message.msg_iov = &vector;
  message.msg_iovlen = 1;
  message.msg_control = control.data();
  message.msg_controllen = control.size();
  const ssize_t received = recvmsg(socket_fd, &message, flags | MSG_CMSG_CLOEXEC);
  if (received < 0) return false;
  if (received == 0) {
    if (message.msg_controllen == 0
        && (message.msg_flags == 0 || message.msg_flags == MSG_CMSG_CLOEXEC)) {
      out.eof = true;
      out.size = 0;
      return true;
    }
    (void)collect_credentials(message, out.credentials);
    return false;
  }
  if (static_cast<std::size_t>(received) < kFrameHeaderBytes
      || static_cast<std::size_t>(received) > out.bytes.size()) {
    (void)collect_credentials(message, out.credentials);
    return false;
  }
  const bool credentials_valid = collect_credentials(message, out.credentials);
  if (!credentials_valid || (message.msg_flags & (MSG_TRUNC | MSG_CTRUNC)) != 0) return false;
  out.size = static_cast<std::size_t>(received);
  return true;
}

inline bool send_frame(int socket_fd, const std::array<std::uint8_t, kFrameBytes>& bytes) noexcept {
  iovec vector{const_cast<std::uint8_t*>(bytes.data()), bytes.size()};
  msghdr message{};
  message.msg_iov = &vector;
  message.msg_iovlen = 1;
  return sendmsg(socket_fd, &message, MSG_NOSIGNAL | MSG_DONTWAIT) == static_cast<ssize_t>(bytes.size());
}

inline bool send_payload_frame(int socket_fd,
                               const std::array<std::uint8_t, kMaximumFrameBytes>& bytes,
                               std::size_t size) noexcept {
  if (size < kFrameHeaderBytes || size > bytes.size()) return false;
  iovec vector{const_cast<std::uint8_t*>(bytes.data()), size};
  msghdr message{};
  message.msg_iov = &vector;
  message.msg_iovlen = 1;
  return sendmsg(socket_fd, &message, MSG_NOSIGNAL | MSG_DONTWAIT) == static_cast<ssize_t>(size);
}

inline bool receive_gate(int socket_fd, uid_t expected_uid, gid_t expected_gid) noexcept {
  std::array<std::uint8_t, 2> bytes{};
  alignas(cmsghdr) std::array<unsigned char, CMSG_SPACE(sizeof(struct ucred)) + CMSG_SPACE(sizeof(int) * 4)> control{};
  iovec vector{bytes.data(), bytes.size()};
  msghdr message{};
  message.msg_iov = &vector;
  message.msg_iovlen = 1;
  message.msg_control = control.data();
  message.msg_controllen = control.size();
  const ssize_t received = recvmsg(socket_fd, &message, MSG_CMSG_CLOEXEC);
  struct ucred credentials{};
  return received == 1 && bytes[0] == static_cast<std::uint8_t>('G')
    && collect_credentials(message, credentials)
    && credentials.uid == expected_uid && credentials.gid == expected_gid;
}

}  // namespace ofsl::host::linux_d05
