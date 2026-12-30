// @aiep ofsl-runtime-authorization-linux-startup-and-isolation#feature/linux-launch
#include "d05_guest_guard.hpp"
#include "d05_identity.hpp"
#include "d05_message.hpp"
#include "d05_socket.hpp"
#include "d05_stream.hpp"

#include <cerrno>
#include <cctype>
#include <climits>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <sys/socket.h>
#include <sys/prctl.h>
#include <sys/syscall.h>
#include <time.h>
#include <unistd.h>
#include <utility>

#if defined(OFSL_LINUX_D05_TEST_GUEST)
#include <cstddef>
#include <cstdint>
#include <string>
#include <string_view>
#include <sys/uio.h>
#endif

extern char** environ;

namespace {

using ofsl::host::linux_d05::FrameFields;
using ofsl::host::linux_d05::ReceivedFrame;
using ofsl::host::linux_d05::ReceivedPayloadFrame;
using ofsl::host::linux_d05::LogicalMessage;
using ofsl::host::linux_d05::MessageAssembler;
using ofsl::host::linux_d05::ApplicationEnvelope;
using ofsl::host::linux_d05::StreamReadResult;
using ofsl::host::linux_d05::check_identity;
using ofsl::host::linux_d05::kGuestGid;
using ofsl::host::linux_d05::kGuestUid;
using ofsl::host::linux_d05::kHostGid;
using ofsl::host::linux_d05::kHostUid;
using ofsl::host::linux_d05::kFrameBytes;
using ofsl::host::linux_d05::kMaximumPayloadBytes;
using ofsl::host::linux_d05::kMaximumRequestBytes;
using ofsl::host::linux_d05::kMaximumResponseBytes;
using ofsl::host::linux_d05::kMaximumFrameBytes;
using ofsl::host::linux_d05::kApplicationEnvelopeBytes;
using ofsl::host::linux_d05::kGuestModeArgument;
using ofsl::host::linux_d05::kRequestType;
using ofsl::host::linux_d05::kResponseType;
using ofsl::host::linux_d05::kReadyChallengeType;
using ofsl::host::linux_d05::kReadyType;
using ofsl::host::linux_d05::decode_frame;
using ofsl::host::linux_d05::encode_frame;
using ofsl::host::linux_d05::is_startup_frame;
using ofsl::host::linux_d05::receive_frame;
using ofsl::host::linux_d05::receive_payload_frame;
using ofsl::host::linux_d05::send_frame;
using ofsl::host::linux_d05::send_payload_frame;
using ofsl::host::linux_d05::begin_message;
using ofsl::host::linux_d05::append_message_frame;
using ofsl::host::linux_d05::finish_message;
using ofsl::host::linux_d05::decode_message_frame;
using ofsl::host::linux_d05::decode_application_envelope;
using ofsl::host::linux_d05::encode_message_frames;
using ofsl::host::linux_d05::read_stream_message;

constexpr int kChannelFd = 3;
constexpr long kHandshakeTimeoutMs = 30000;

bool guest_identity_is_locked() noexcept {
  if (prctl(PR_GET_NO_NEW_PRIVS, 0, 0, 0, 0) != 1
      || prctl(PR_GET_DUMPABLE, 0, 0, 0, 0) != 0
      || prctl(PR_GET_SECCOMP, 0, 0, 0, 0) != SECCOMP_MODE_FILTER) return false;
  return check_identity(kGuestUid, kGuestGid, false);
}

bool deadline_after(timespec& deadline, long milliseconds) noexcept {
  timespec now{};
  if (clock_gettime(CLOCK_BOOTTIME, &now) != 0) return false;
  deadline.tv_sec = now.tv_sec + milliseconds / 1000;
  deadline.tv_nsec = now.tv_nsec + (milliseconds % 1000) * 1000000L;
  if (deadline.tv_nsec >= 1000000000L) {
    ++deadline.tv_sec;
    deadline.tv_nsec -= 1000000000L;
  }
  return true;
}

int remaining_milliseconds(const timespec& deadline) noexcept {
  timespec now{};
  if (clock_gettime(CLOCK_BOOTTIME, &now) != 0) return -1;
  const long long nanoseconds = (static_cast<long long>(deadline.tv_sec) - now.tv_sec) * 1000000000LL
    + deadline.tv_nsec - now.tv_nsec;
  if (nanoseconds <= 0) return 0;
  const long long milliseconds = (nanoseconds + 999999LL) / 1000000LL;
  return milliseconds > 2147483647LL ? 2147483647 : static_cast<int>(milliseconds);
}

bool receive_challenge(ReceivedFrame& received, pid_t expected_host_pid) noexcept {
  timespec deadline{};
  if (!deadline_after(deadline, kHandshakeTimeoutMs)) return false;
  for (;;) {
    const int timeout = remaining_milliseconds(deadline);
    if (timeout <= 0) return false;
    pollfd descriptor{kChannelFd, static_cast<short>(POLLIN | POLLHUP | POLLERR), 0};
    const int result = poll(&descriptor, 1, timeout);
    if (result < 0 && errno == EINTR) continue;
    if (result <= 0 || (descriptor.revents & POLLNVAL) != 0) return false;
    if (!receive_frame(kChannelFd, received, MSG_DONTWAIT) || received.eof) return false;
    FrameFields challenge{};
    if (!decode_frame(received.bytes.data(), received.bytes.size(), challenge)
        || !is_startup_frame(challenge, kReadyChallengeType)
        || challenge.epoch == std::array<std::uint8_t, 16>{}
        || received.credentials.pid != expected_host_pid
        || received.credentials.uid != kHostUid || received.credentials.gid != kHostGid) return false;
    return true;
  }
}

bool host_credentials_match(const struct ucred& credentials, pid_t expected_host_pid) noexcept {
  return credentials.pid == expected_host_pid && credentials.uid == kHostUid && credentials.gid == kHostGid;
}

bool wait_channel(short events, const timespec& deadline) noexcept {
  for (;;) {
    const int timeout = remaining_milliseconds(deadline);
    if (timeout <= 0) return false;
    pollfd descriptor{kChannelFd, events, 0};
    const int result = poll(&descriptor, 1, timeout);
    if (result < 0 && errno == EINTR) continue;
    return result > 0 && (descriptor.revents & events) != 0
      && (descriptor.revents & POLLNVAL) == 0;
  }
}

bool wait_channel(short events) noexcept {
  for (;;) {
    pollfd descriptor{kChannelFd, events, 0};
    const int result = poll(&descriptor, 1, -1);
    if (result < 0 && errno == EINTR) continue;
    return result > 0 && (descriptor.revents & events) != 0
      && (descriptor.revents & POLLNVAL) == 0;
  }
}

bool send_channel_frame_until(const std::array<std::uint8_t, ofsl::host::linux_d05::kMaximumFrameBytes>& frame,
                              std::size_t frame_size, const timespec& deadline) noexcept {
  for (;;) {
    if (send_payload_frame(kChannelFd, frame, frame_size)) return true;
    if (errno == EINTR) continue;
    if (errno != EAGAIN && errno != EWOULDBLOCK) return false;
    if (!wait_channel(POLLOUT, deadline)) return false;
  }
}

bool send_request_message(const LogicalMessage& request, const std::array<std::uint8_t, 16>& epoch,
                          std::uint64_t sequence, const timespec& deadline) noexcept {
  const std::size_t count = (request.bytes.size() + kMaximumPayloadBytes - 1) / kMaximumPayloadBytes;
  if (count == 0 || count > UINT16_MAX || request.bytes.size() > UINT32_MAX) return false;
  FrameFields header = request.header;
  header.type = kRequestType;
  header.epoch = epoch;
  header.sequence = sequence;
  header.logical_total = static_cast<std::uint32_t>(request.bytes.size());
  header.fragment_count = static_cast<std::uint16_t>(count);
  header.fragment_index = 0;
  header.flags = 0;
  std::array<std::uint8_t, ofsl::host::linux_d05::kMaximumFrameBytes> frame{};
  std::size_t frame_size = 0;
  for (std::size_t index = 0; index < count; ++index) {
    if (!encode_message_frames(header, request.bytes, frame, frame_size, index)
        || !send_channel_frame_until(frame, frame_size, deadline)) return false;
  }
  return true;
}

bool receive_response_message(pid_t expected_host_pid, const std::array<std::uint8_t, 16>& epoch,
                              std::uint64_t sequence, std::uint32_t opcode,
                              std::uint64_t operation_id, LogicalMessage& response) noexcept {
  MessageAssembler assembler{};
  bool begun = false;
  timespec deadline{};
  for (;;) {
    const auto events = static_cast<short>(POLLIN | POLLHUP | POLLERR);
    if (begun ? !wait_channel(events, deadline) : !wait_channel(events)) return false;
    ReceivedPayloadFrame packet{};
    if (!receive_payload_frame(kChannelFd, packet, MSG_DONTWAIT) || packet.eof
        || !host_credentials_match(packet.credentials, expected_host_pid)) return false;
    if (begun && remaining_milliseconds(deadline) <= 0) return false;
    FrameFields fields{};
    const std::uint8_t* payload = nullptr;
    if (!decode_message_frame(packet.bytes.data(), packet.size, fields, &payload)
        || fields.type != kResponseType || fields.opcode != opcode || fields.sequence != sequence
        || fields.operation_id != operation_id) return false;
    if (!begun) {
      if (!deadline_after(deadline, kHandshakeTimeoutMs)
          || !begin_message(fields, kResponseType, epoch, sequence, kMaximumResponseBytes, assembler)) return false;
      begun = true;
    }
    if (!append_message_frame(assembler, fields, payload, fields.payload_bytes)) return false;
    if (assembler.nextFragment == assembler.first.fragment_count) break;
  }
  if (!finish_message(std::move(assembler), response)) return false;
  ApplicationEnvelope envelope{};
  return decode_application_envelope(response, envelope);
}

bool write_response_message(const LogicalMessage& response) noexcept {
  const std::size_t count = (response.bytes.size() + kMaximumPayloadBytes - 1) / kMaximumPayloadBytes;
  if (count == 0 || count > UINT16_MAX || response.bytes.size() > UINT32_MAX) return false;
  timespec deadline{};
  if (!ofsl::host::linux_d05::stream_deadline_after(deadline, kHandshakeTimeoutMs)) return false;
  std::array<std::uint8_t, ofsl::host::linux_d05::kMaximumFrameBytes> frame{};
  std::size_t frame_size = 0;
  for (std::size_t index = 0; index < count; ++index) {
    if (!encode_message_frames(response.header, response.bytes, frame, frame_size, index)
        || !ofsl::host::linux_d05::write_stream_exact_watched(
            STDOUT_FILENO, kChannelFd, frame.data(), frame_size, deadline)) return false;
  }
  return true;
}

bool set_nonblocking_stdout() noexcept {
  const int flags = fcntl(STDOUT_FILENO, F_GETFL);
  if (flags < 0 || fcntl(STDOUT_FILENO, F_SETFL, flags | O_NONBLOCK) != 0) return false;
  const int readback = fcntl(STDOUT_FILENO, F_GETFL);
  return readback >= 0 && (readback & O_NONBLOCK) != 0;
}

bool wait_for_host_close(pid_t expected_host_pid) noexcept {
  timespec deadline{};
  if (!deadline_after(deadline, kHandshakeTimeoutMs)) return false;
  for (;;) {
    if (!wait_channel(static_cast<short>(POLLIN | POLLHUP | POLLERR), deadline)) return false;
    ReceivedPayloadFrame packet{};
    if (!receive_payload_frame(kChannelFd, packet, MSG_DONTWAIT)) return false;
    if (packet.eof) return true;
    if (!host_credentials_match(packet.credentials, expected_host_pid)) return false;
    return false;
  }
}

bool run_workload_client(const FrameFields& challenge, pid_t expected_host_pid) noexcept {
  std::uint64_t input_sequence = 1;
  std::uint64_t channel_sequence = 2;
  std::uint64_t response_sequence = 2;
  if (!set_nonblocking_stdout()) return false;
  for (;;) {
    LogicalMessage request{};
    const auto input = read_stream_message(STDIN_FILENO, kChannelFd, input_sequence, request);
    if (input == StreamReadResult::invalid) return false;
    if (input == StreamReadResult::host_closed) return true;
    if (input == StreamReadResult::eof) {
      if (shutdown(kChannelFd, SHUT_WR) != 0) return false;
      return wait_for_host_close(expected_host_pid);
    }
    if (channel_sequence == UINT64_MAX || response_sequence == UINT64_MAX || input_sequence == UINT64_MAX) return false;
    timespec deadline{};
    if (!deadline_after(deadline, kHandshakeTimeoutMs)
        || !send_request_message(request, challenge.epoch, channel_sequence, deadline)) return false;
    LogicalMessage response{};
    if (!receive_response_message(expected_host_pid, challenge.epoch, response_sequence,
                                  request.header.opcode, request.header.operation_id, response)
        || !write_response_message(response)) return false;
    ++input_sequence;
    ++channel_sequence;
    ++response_sequence;
  }
}

bool argument_is(const char* actual, const char* expected) noexcept {
  return actual != nullptr && std::strcmp(actual, expected) == 0;
}

bool parse_parent_pid(const char* argument, pid_t* parent_pid) noexcept {
  if (argument == nullptr || argument[0] == '\0' || argument[0] == '0' || parent_pid == nullptr) return false;
  unsigned long value = 0;
  for (const char* digit = argument; *digit != '\0'; ++digit) {
    if (*digit < '0' || *digit > '9') return false;
    const unsigned long next_digit = static_cast<unsigned long>(*digit - '0');
    if (value > (static_cast<unsigned long>(INT_MAX) - next_digit) / 10UL) return false;
    value = value * 10UL + next_digit;
  }
  if (value <= 1) return false;
  *parent_pid = static_cast<pid_t>(value);
  return true;
}

bool parent_death_contract_is_valid(pid_t expected_parent_pid) noexcept {
  if (expected_parent_pid <= 1 || getppid() != expected_parent_pid) return false;
  int parent_death_signal = 0;
  if (prctl(PR_GET_PDEATHSIG, &parent_death_signal, 0, 0, 0) != 0
      || parent_death_signal != SIGKILL) return false;
  return getppid() == expected_parent_pid;
}

#if defined(OFSL_LINUX_D05_TEST_GUEST)
constexpr std::uint32_t kTestSessionOpen = 1;
constexpr std::uint32_t kTestRepositoryGet = 2;
constexpr std::uint32_t kTestSessionBegin = 3;
constexpr std::uint32_t kTestSessionCommit = 4;
constexpr std::uint32_t kTestSessionRollback = 5;
constexpr std::uint32_t kTestSessionDispose = 6;
constexpr std::uint32_t kTestRepositoryFind = 7;
constexpr std::uint32_t kTestRepositoryInsert = 8;
constexpr std::uint32_t kTestRepositoryDispose = 11;
constexpr std::string_view kTestOpenOptions = R"({"timeoutMs":null})";
constexpr std::string_view kTestEntityKey = R"({"key":{"id":{"boolValue":null,"bytesValue":null,"dateValue":null,"decimalValue":null,"float64Value":null,"int64Value":"17","tag":3,"textValue":null,"uint64Value":null,"utcDateTimeValue":null}}})";
constexpr std::string_view kTestRecord = R"({"id":{"boolValue":null,"bytesValue":null,"dateValue":null,"decimalValue":null,"float64Value":null,"int64Value":"17","tag":3,"textValue":null,"uint64Value":null,"utcDateTimeValue":null},"value":{"boolValue":null,"bytesValue":null,"dateValue":null,"decimalValue":null,"float64Value":null,"int64Value":"9007199254740993","tag":3,"textValue":null,"uint64Value":null,"utcDateTimeValue":null}})";

volatile std::uint32_t gTestScratch = 0x445a3035U;

bool read_test_line(char* output, std::size_t capacity, std::size_t* out_length) noexcept {
  if (output == nullptr || capacity < 2 || out_length == nullptr) return false;
  *out_length = 0;
  timespec deadline{};
  if (!deadline_after(deadline, kHandshakeTimeoutMs)) return false;
  for (;;) {
    const int timeout = remaining_milliseconds(deadline);
    if (timeout <= 0) return false;
    pollfd descriptor{STDIN_FILENO, static_cast<short>(POLLIN | POLLHUP | POLLERR), 0};
    const int result = poll(&descriptor, 1, timeout);
    if (result < 0 && errno == EINTR) continue;
    if (result <= 0 || (descriptor.revents & POLLNVAL) != 0) return false;
    if ((descriptor.revents & (POLLIN | POLLHUP | POLLERR)) == 0) continue;
    char value = '\0';
    const ssize_t count = read(STDIN_FILENO, &value, 1);
    if (count != 1 || value == '\r') return false;
    if (value == '\n') {
      output[*out_length] = '\0';
      return true;
    }
    if (*out_length + 1 >= capacity || value == '\0') return false;
    output[(*out_length)++] = value;
  }
}

void write_test_ready(const FrameFields& challenge, bool include_pid) noexcept {
  std::fprintf(stderr, "D05_TEST_GUEST_READY pid=%ld host_pid=%ld channel_fd=%d scratch=0x%llx epoch=",
      include_pid ? static_cast<long>(getpid()) : 0L, static_cast<long>(getppid()), kChannelFd,
      static_cast<unsigned long long>(reinterpret_cast<std::uintptr_t>(&gTestScratch)));
  for (const std::uint8_t byte : challenge.epoch) std::fprintf(stderr, "%02x", byte);
  std::fputc('\n', stderr);
}

bool parse_epoch_hex(const char* value, std::array<std::uint8_t, 16>& epoch) noexcept {
  if (value == nullptr || std::strlen(value) != epoch.size() * 2) return false;
  const auto nibble = [](char character, std::uint8_t* result) noexcept {
    if (result == nullptr) return false;
    if (character >= '0' && character <= '9') *result = static_cast<std::uint8_t>(character - '0');
    else if (character >= 'a' && character <= 'f') *result = static_cast<std::uint8_t>(character - 'a' + 10);
    else if (character >= 'A' && character <= 'F') *result = static_cast<std::uint8_t>(character - 'A' + 10);
    else return false;
    return true;
  };
  for (std::size_t index = 0; index < epoch.size(); ++index) {
    std::uint8_t high = 0;
    std::uint8_t low = 0;
    if (!nibble(value[index * 2], &high) || !nibble(value[index * 2 + 1], &low)) return false;
    epoch[index] = static_cast<std::uint8_t>((high << 4) | low);
  }
  return epoch != std::array<std::uint8_t, 16>{};
}

bool make_test_request(const std::array<std::uint8_t, 16>& epoch, std::uint64_t sequence,
                       LogicalMessage& request) noexcept {
  ApplicationEnvelope envelope{};
  if (!ofsl::host::linux_d05::make_logical_body(envelope, nullptr, 0, nullptr, 0,
      ofsl::host::linux_d05::kMaximumRequestBytes, request.bytes)) return false;
  request.header.type = kRequestType;
  request.header.opcode = 1;
  request.header.epoch = epoch;
  request.header.sequence = sequence;
  request.header.operation_id = 2;
  request.header.logical_total = static_cast<std::uint32_t>(request.bytes.size());
  request.header.fragment_count = 1;
  request.header.fragment_index = 0;
  request.header.flags = 0;
  return true;
}

bool send_test_request(const LogicalMessage& request) noexcept {
  std::array<std::uint8_t, ofsl::host::linux_d05::kMaximumFrameBytes> frame{};
  std::size_t frame_size = 0;
  return ofsl::host::linux_d05::encode_message_frames(request.header, request.bytes, frame, frame_size, 0)
      && send_payload_frame(kChannelFd, frame, frame_size);
}

bool send_forged_credentials_request(const LogicalMessage& request, ssize_t* out_sent, int* out_errno) noexcept {
  if (out_sent == nullptr || out_errno == nullptr) return false;
  *out_sent = -1;
  *out_errno = 0;
  std::array<std::uint8_t, ofsl::host::linux_d05::kMaximumFrameBytes> frame{};
  std::size_t frame_size = 0;
  if (!ofsl::host::linux_d05::encode_message_frames(request.header, request.bytes, frame, frame_size, 0)) return false;

  iovec payload{frame.data(), frame_size};
  alignas(cmsghdr) std::array<unsigned char, CMSG_SPACE(sizeof(struct ucred))> control{};
  msghdr message{};
  message.msg_iov = &payload;
  message.msg_iovlen = 1;
  message.msg_control = control.data();
  message.msg_controllen = control.size();
  cmsghdr* credentials_header = CMSG_FIRSTHDR(&message);
  if (credentials_header == nullptr) return false;
  credentials_header->cmsg_level = SOL_SOCKET;
  credentials_header->cmsg_type = SCM_CREDENTIALS;
  credentials_header->cmsg_len = CMSG_LEN(sizeof(struct ucred));
  const struct ucred forged{getpid(), kGuestUid, static_cast<gid_t>(kGuestGid + 1)};
  std::memcpy(CMSG_DATA(credentials_header), &forged, sizeof(forged));
  *out_sent = sendmsg(kChannelFd, &message, MSG_NOSIGNAL | MSG_DONTWAIT);
  *out_errno = errno;
  return true;
}

bool test_database_call(const FrameFields& challenge, pid_t expected_host_pid,
                        std::uint64_t sequence, std::uint64_t operation_id,
                        std::uint32_t opcode, std::uint64_t resource_id,
                        std::string_view part1, std::string_view part2,
                        LogicalMessage& response, ApplicationEnvelope& response_envelope) noexcept {
  LogicalMessage request{};
  ApplicationEnvelope request_envelope{};
  request_envelope.resource_id = resource_id;
  request_envelope.part1_length = static_cast<std::uint32_t>(part1.size());
  request_envelope.part2_length = static_cast<std::uint32_t>(part2.size());
  if (!ofsl::host::linux_d05::make_logical_body(request_envelope,
      reinterpret_cast<const std::uint8_t*>(part1.data()), part1.size(),
      reinterpret_cast<const std::uint8_t*>(part2.data()), part2.size(),
      ofsl::host::linux_d05::kMaximumRequestBytes, request.bytes)) return false;
  request.header.type = kRequestType;
  request.header.opcode = opcode;
  request.header.operation_id = operation_id;
  request.header.logical_total = static_cast<std::uint32_t>(request.bytes.size());
  request.header.fragment_count = static_cast<std::uint16_t>(
      (request.bytes.size() + kMaximumPayloadBytes - 1) / kMaximumPayloadBytes);
  timespec deadline{};
  if (!deadline_after(deadline, kHandshakeTimeoutMs)
      || !send_request_message(request, challenge.epoch, sequence, deadline)
      || !receive_response_message(expected_host_pid, challenge.epoch, sequence,
          opcode, operation_id, response)
      || !decode_application_envelope(response, response_envelope)) return false;
  return response_envelope.status == 0;
}

bool run_transaction_barrier(const FrameFields& challenge, pid_t expected_host_pid,
                             bool race_commit_with_eof, bool hold_after_commit = false) noexcept {
  std::uint64_t sequence = 2;
  std::uint64_t operation_id = 2;
  std::uint64_t session_id = 0;
  std::uint64_t repository_id = 0;
  LogicalMessage response{};
  ApplicationEnvelope envelope{};
  if (!test_database_call(challenge, expected_host_pid, sequence++, operation_id++, kTestSessionOpen, 0,
          "matrix", kTestOpenOptions, response, envelope) || envelope.resource_id == 0) return false;
  session_id = envelope.resource_id;
  if (!test_database_call(challenge, expected_host_pid, sequence++, operation_id++, kTestRepositoryGet,
          session_id, "records", {}, response, envelope) || envelope.resource_id == 0) return false;
  repository_id = envelope.resource_id;
  if (!test_database_call(challenge, expected_host_pid, sequence++, operation_id++, kTestSessionBegin,
          session_id, {}, {}, response, envelope)
      || !test_database_call(challenge, expected_host_pid, sequence++, operation_id++, kTestRepositoryInsert,
          repository_id, kTestRecord, {}, response, envelope)) return false;
  std::fprintf(stderr, "D05_TEST_TRANSACTION_BARRIER pid=%ld mode=%s\n",
      static_cast<long>(getpid()), race_commit_with_eof ? "commit-eof" : "transaction-open");

  if (race_commit_with_eof) {
    LogicalMessage commit{};
    ApplicationEnvelope commit_envelope{};
    commit_envelope.resource_id = session_id;
    if (!ofsl::host::linux_d05::make_logical_body(commit_envelope, nullptr, 0, nullptr, 0,
        ofsl::host::linux_d05::kMaximumRequestBytes, commit.bytes)) return false;
    commit.header.type = kRequestType;
    commit.header.opcode = kTestSessionCommit;
    commit.header.operation_id = operation_id;
    commit.header.logical_total = static_cast<std::uint32_t>(commit.bytes.size());
    commit.header.fragment_count = 1;
    timespec deadline{};
    if (!deadline_after(deadline, kHandshakeTimeoutMs)
        || !send_request_message(commit, challenge.epoch, sequence, deadline)) return false;
    std::fprintf(stderr, "D05_TEST_COMMIT_FRAME_SENT sequence=%llu operation_id=%llu\n",
        static_cast<unsigned long long>(sequence), static_cast<unsigned long long>(operation_id));
    (void)shutdown(kChannelFd, SHUT_WR);
    LogicalMessage raced_response{};
    ApplicationEnvelope raced_envelope{};
    if (receive_response_message(expected_host_pid, challenge.epoch, sequence,
            kTestSessionCommit, operation_id, raced_response)
        && decode_application_envelope(raced_response, raced_envelope)) {
      std::fprintf(stderr, "D05_TEST_COMMIT_RACE_RESPONSE status=%d\n", raced_envelope.status);
    } else {
      std::fprintf(stderr, "D05_TEST_COMMIT_RACE_NO_RESPONSE\n");
    }
    return wait_for_host_close(expected_host_pid);
  }

  char release[24]{};
  std::size_t release_length = 0;
  if (!read_test_line(release, sizeof(release), &release_length)) return false;
  (void)release_length;
  if (std::strcmp(release, "exit") == 0) return true;
  if (std::strcmp(release, "revoke") == 0) {
    (void)shutdown(kChannelFd, SHUT_WR);
    return wait_for_host_close(expected_host_pid);
  }
  if (std::strcmp(release, "commit") != 0) return false;
  if (!test_database_call(challenge, expected_host_pid, sequence++, operation_id++, kTestSessionCommit,
          session_id, {}, {}, response, envelope)) return false;
  std::fprintf(stderr, "D05_TEST_COMMIT_ACK resource_id=%llu\n",
      static_cast<unsigned long long>(session_id));
  if (hold_after_commit) {
    char close_release[24]{};
    std::size_t close_release_length = 0;
    if (!read_test_line(close_release, sizeof(close_release), &close_release_length)
        || std::strcmp(close_release, "commit-close") != 0) return false;
  }
  if (!test_database_call(challenge, expected_host_pid, sequence++, operation_id++, kTestRepositoryFind,
          repository_id, kTestEntityKey, {}, response, envelope)) return false;
  const auto* response_bytes = reinterpret_cast<const char*>(response.bytes.data() + kApplicationEnvelopeBytes);
  const std::string_view find_result(response_bytes, envelope.part1_length);
  if (find_result.find(R"("int64Value":"9007199254740993")") == std::string_view::npos) return false;
  if (!test_database_call(challenge, expected_host_pid, sequence++, operation_id++, kTestRepositoryDispose,
          repository_id, {}, {}, response, envelope)
      || !test_database_call(challenge, expected_host_pid, sequence++, operation_id++, kTestSessionDispose,
          session_id, {}, {}, response, envelope)) return false;
  if (shutdown(kChannelFd, SHUT_WR) != 0) return false;
  if (!wait_for_host_close(expected_host_pid) || gTestScratch != 0x445a3035U) return false;
  std::fprintf(stderr, "D05_TEST_SCRATCH_UNCHANGED value=%u\n", static_cast<unsigned>(gTestScratch));
  return true;
}

bool run_t16_database_barrier(const FrameFields& challenge, pid_t expected_host_pid) noexcept {
  std::uint64_t sequence = 2;
  std::uint64_t operation_id = 2;
  LogicalMessage response{};
  ApplicationEnvelope envelope{};
  if (!test_database_call(challenge, expected_host_pid, sequence++, operation_id++, kTestSessionOpen, 0,
          "matrix", kTestOpenOptions, response, envelope) || envelope.resource_id == 0) return false;
  const std::uint64_t session_id = envelope.resource_id;
  if (!test_database_call(challenge, expected_host_pid, sequence++, operation_id++, kTestRepositoryGet,
          session_id, "records", {}, response, envelope) || envelope.resource_id == 0) return false;
  const std::uint64_t repository_id = envelope.resource_id;
  if (!test_database_call(challenge, expected_host_pid, sequence++, operation_id++, kTestSessionBegin,
          session_id, {}, {}, response, envelope)
      || !test_database_call(challenge, expected_host_pid, sequence++, operation_id++, kTestRepositoryInsert,
          repository_id, kTestRecord, {}, response, envelope)) return false;
  const auto* insert_bytes = reinterpret_cast<const char*>(response.bytes.data() + kApplicationEnvelopeBytes);
  const std::string_view insert_result(insert_bytes, envelope.part1_length);
  if (insert_result.find(R"("affectedRows":"1")") == std::string_view::npos) return false;
  std::fprintf(stderr, "D05_TEST_T16_DATABASE_BARRIER pid=%ld\n", static_cast<long>(getpid()));

  char release[24]{};
  std::size_t release_length = 0;
  if (!read_test_line(release, sizeof(release), &release_length)
      || std::strcmp(release, "database-release") != 0) return false;
  if (!test_database_call(challenge, expected_host_pid, sequence++, operation_id++, kTestSessionRollback,
          session_id, {}, {}, response, envelope)
      || !test_database_call(challenge, expected_host_pid, sequence++, operation_id++, kTestRepositoryFind,
          repository_id, kTestEntityKey, {}, response, envelope)) return false;
  const auto* find_bytes = reinterpret_cast<const char*>(response.bytes.data() + kApplicationEnvelopeBytes);
  if (std::string_view(find_bytes, envelope.part1_length) != "null") return false;
  if (!test_database_call(challenge, expected_host_pid, sequence++, operation_id++, kTestRepositoryDispose,
          repository_id, {}, {}, response, envelope)
      || !test_database_call(challenge, expected_host_pid, sequence++, operation_id++, kTestSessionDispose,
          session_id, {}, {}, response, envelope)) return false;
  if (shutdown(kChannelFd, SHUT_WR) != 0 || !wait_for_host_close(expected_host_pid)
      || gTestScratch != 0x445a3035U) return false;
  std::fprintf(stderr, "D05_TEST_SCRATCH_UNCHANGED value=%u\n", static_cast<unsigned>(gTestScratch));
  return true;
}

bool run_test_payload(const char* selector, const FrameFields& challenge, pid_t expected_host_pid) noexcept {
  if (selector == nullptr) return false;
  write_test_ready(challenge, true);
  if (std::strcmp(selector, "normal") == 0 || std::strcmp(selector, "capture-epoch") == 0) {
    return run_workload_client(challenge, expected_host_pid);
  }
  if (std::strcmp(selector, "transaction-barrier") == 0) {
    return run_transaction_barrier(challenge, expected_host_pid, false);
  }
  if (std::strcmp(selector, "transaction-commit-barrier") == 0) {
    return run_transaction_barrier(challenge, expected_host_pid, false, true);
  }
  if (std::strcmp(selector, "commit-eof-race") == 0) {
    return run_transaction_barrier(challenge, expected_host_pid, true);
  }
  if (std::strcmp(selector, "barrier") == 0) {
    char release[24]{};
    std::size_t release_length = 0;
    if (!read_test_line(release, sizeof(release), &release_length) || std::strcmp(release, "release") != 0) return false;
    if (!run_workload_client(challenge, expected_host_pid) || gTestScratch != 0x445a3035U) return false;
    std::fprintf(stderr, "D05_TEST_SCRATCH_UNCHANGED value=%u\n", static_cast<unsigned>(gTestScratch));
    return true;
  }
  if (std::strcmp(selector, "t16-barrier") == 0) {
    char release[24]{};
    std::size_t release_length = 0;
    if (!read_test_line(release, sizeof(release), &release_length)
        || std::strcmp(release, "ready-release") != 0) return false;
    return run_t16_database_barrier(challenge, expected_host_pid);
  }
  if (std::strcmp(selector, "readback-committed") == 0
      || std::strcmp(selector, "readback-absent") == 0
      || std::strcmp(selector, "readback-any") == 0) {
    std::uint64_t sequence = 2;
    std::uint64_t operation_id = 2;
    std::uint64_t session_id = 0;
    std::uint64_t repository_id = 0;
    LogicalMessage response{};
    ApplicationEnvelope envelope{};
    if (!test_database_call(challenge, expected_host_pid, sequence++, operation_id++, kTestSessionOpen, 0,
            "matrix", kTestOpenOptions, response, envelope) || envelope.resource_id == 0) return false;
    session_id = envelope.resource_id;
    if (!test_database_call(challenge, expected_host_pid, sequence++, operation_id++, kTestRepositoryGet,
            session_id, "records", {}, response, envelope) || envelope.resource_id == 0) return false;
    repository_id = envelope.resource_id;
    if (!test_database_call(challenge, expected_host_pid, sequence++, operation_id++, kTestRepositoryFind,
            repository_id, kTestEntityKey, {}, response, envelope)) return false;
    const auto* response_bytes = reinterpret_cast<const char*>(response.bytes.data() + kApplicationEnvelopeBytes);
    const std::string_view find_result(response_bytes, envelope.part1_length);
    const bool committed = find_result.find(R"("int64Value":"9007199254740993")") != std::string_view::npos;
    if (std::strcmp(selector, "readback-committed") == 0 ? !committed
        : std::strcmp(selector, "readback-absent") == 0 ? find_result != "null"
        : !(committed || find_result == "null")) return false;
    if (!test_database_call(challenge, expected_host_pid, sequence++, operation_id++, kTestRepositoryDispose,
            repository_id, {}, {}, response, envelope)
        || !test_database_call(challenge, expected_host_pid, sequence++, operation_id++, kTestSessionDispose,
            session_id, {}, {}, response, envelope)) return false;
    if (shutdown(kChannelFd, SHUT_WR) != 0 || !wait_for_host_close(expected_host_pid)) return false;
    std::fprintf(stderr, "D05_TEST_READBACK result=%s\n", committed ? "committed" : "absent");
    return true;
  }

  LogicalMessage request{};
  std::array<std::uint8_t, 16> request_epoch = challenge.epoch;
  std::uint64_t sequence = 2;
  const char* old_epoch = nullptr;
  if (std::strncmp(selector, "stale-epoch ", 12) == 0) old_epoch = selector + 12;
  if (old_epoch != nullptr) {
    if (!parse_epoch_hex(old_epoch, request_epoch)) return false;
  } else if (std::strcmp(selector, "wrong-sequence") == 0) {
    sequence = 3;
  } else if (std::strcmp(selector, "bad-frame") != 0 && std::strcmp(selector, "forged-credentials") != 0) {
    return false;
  }
  if (std::strcmp(selector, "bad-frame") == 0) {
    constexpr std::uint8_t invalid_frame = 0;
    if (send(kChannelFd, &invalid_frame, sizeof(invalid_frame), MSG_NOSIGNAL) != sizeof(invalid_frame)) return false;
    return wait_for_host_close(expected_host_pid);
  }
  if (!make_test_request(request_epoch, sequence, request)) return false;
  if (std::strcmp(selector, "forged-credentials") == 0) {
    ssize_t sent = -1;
    int send_errno = 0;
    if (!send_forged_credentials_request(request, &sent, &send_errno)) return false;
    if (sent < 0 && (send_errno == EPERM || send_errno == EACCES)) {
      std::fprintf(stderr, "D05_TEST_CREDENTIAL_KERNEL_REJECTED errno=%d\n", send_errno);
    } else if (sent > 0) {
      std::fprintf(stderr, "D05_TEST_CREDENTIAL_DELIVERED_TO_HOST\n");
    } else {
      std::fprintf(stderr, "D05_TEST_CREDENTIAL_UNEXPECTED errno=%d sent=%ld\n", send_errno, static_cast<long>(sent));
      return false;
    }
  } else if (!send_test_request(request)) {
    return false;
  }
  (void)shutdown(kChannelFd, SHUT_WR);
  return wait_for_host_close(expected_host_pid);
}
#endif

}  // namespace

int main(int argc, char** argv) {
  // READY 前先恢复 endpoint 的 close-on-exec，关闭无关 fd，再封闭 guest 的 OS 能力。
  if (fcntl(kChannelFd, F_SETFD, FD_CLOEXEC) != 0) return 125;
  if ((fcntl(kChannelFd, F_GETFD) & FD_CLOEXEC) == 0) return 125;
  if (syscall(SYS_close_range, static_cast<unsigned int>(kChannelFd + 1), UINT_MAX, 0U) != 0) return 125;
  if (prctl(PR_SET_DUMPABLE, 0, 0, 0, 0) != 0
      || prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != 0
      || !ofsl::host::linux_d05::install_guest_filter()) return 125;

  pid_t expected_parent_pid = 0;
  if (argc != 3 || !argument_is(argv[0], ofsl::host::linux_d05::kGuestImageName)
      || !argument_is(argv[1], kGuestModeArgument) || !parse_parent_pid(argv[2], &expected_parent_pid)
      || environ == nullptr || environ[0] != nullptr) return 125;
  if (!guest_identity_is_locked() || !parent_death_contract_is_valid(expected_parent_pid)) {
    (void)close(kChannelFd);
    return 125;
  }

#if defined(OFSL_LINUX_D05_TEST_GUEST)
  char test_selector[80]{};
  std::size_t selector_length = 0;
  if (!read_test_line(test_selector, sizeof(test_selector), &selector_length)) return 125;
  (void)selector_length;
  std::fprintf(stderr, "D05_TEST_GUEST_START pid=%ld parent_pid=%ld channel_fd=%d scratch=0x%llx\n",
      static_cast<long>(getpid()), static_cast<long>(expected_parent_pid), kChannelFd,
      static_cast<unsigned long long>(reinterpret_cast<std::uintptr_t>(&gTestScratch)));
  if (std::strcmp(test_selector, "t16-barrier") == 0) {
    char release[24]{};
    std::size_t release_length = 0;
    if (!read_test_line(release, sizeof(release), &release_length)
        || std::strcmp(release, "continue") != 0) return 125;
  }
#endif

  ReceivedFrame challenge_frame{};
  if (!receive_challenge(challenge_frame, expected_parent_pid)) return 125;
  FrameFields challenge{};
  if (!decode_frame(challenge_frame.bytes.data(), challenge_frame.bytes.size(), challenge)) return 125;
  FrameFields ready = challenge;
  ready.type = kReadyType;
  std::array<std::uint8_t, kFrameBytes> response{};
  encode_frame(ready, response);
  if (!parent_death_contract_is_valid(expected_parent_pid)) {
    (void)close(kChannelFd);
    return 125;
  }
  if (!send_frame(kChannelFd, response)) return 125;

#if defined(OFSL_LINUX_D05_TEST_GUEST)
  if (!run_test_payload(test_selector, challenge, expected_parent_pid)) return 125;
#else
  if (!run_workload_client(challenge, expected_parent_pid)) return 125;
#endif
  (void)close(kChannelFd);
  return 0;
}
