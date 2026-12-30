// @aiep ofsl-runtime-authorization-linux-startup-and-isolation#feature/linux-launch
#include "d05_identity.hpp"
#include "d05_host_config.hpp"
#include "d05_host_policy.hpp"
#include "d05_host_transport.hpp"
#include "d05_database_dispatch.hpp"
#include "d05_protocol.hpp"
#include "d05_protected_database.hpp"
#include "d05_socket.hpp"

#include "ofsn_abi.h"
#include "ofsn_database.h"
#include "ofsn_status.h"

#include <array>
#include <cerrno>
#include <cctype>
#include <climits>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <dlfcn.h>
#include <fcntl.h>
#include <grp.h>
#include <link.h>
#include <linux/close_range.h>
#include <linux/openat2.h>
#include <poll.h>
#include <signal.h>
#include <sys/random.h>
#include <sys/prctl.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>
#include <utility>

namespace ofsl::host::linux_d05 {

class ReadyProofIssuer final {
public:
  static ofsl::ofstd::Optional<ofsl::runtime::linux_d05::ProtectedReadyProof> from_config(
      ofsl::ofstd::TextStorage bytes) noexcept {
    try {
      ofsl::ofstd::ByteStorage ownedBytes(bytes.begin(), bytes.end());
      auto proof = ofsl::runtime::linux_d05::ProtectedReadyProof(std::move(ownedBytes));
      return ofsl::ofstd::Optional<ofsl::runtime::linux_d05::ProtectedReadyProof>(std::move(proof));
    } catch (...) {
      return {};
    }
  }
};

}  // namespace ofsl::host::linux_d05

namespace {

using ofsl::host::linux_d05::FrameFields;
using ofsl::host::linux_d05::ReceivedFrame;
using ofsl::host::linux_d05::kGuestGid;
using ofsl::host::linux_d05::kGuestImageName;
using ofsl::host::linux_d05::kGuestModeArgument;
using ofsl::host::linux_d05::kGuestUid;
using ofsl::host::linux_d05::kHostGid;
using ofsl::host::linux_d05::kHostUid;
using ofsl::host::linux_d05::kFrameBytes;
using ofsl::host::linux_d05::kReadyChallengeType;
using ofsl::host::linux_d05::kReadyType;
using ofsl::host::linux_d05::kStartupOperationId;
using ofsl::host::linux_d05::check_identity;
using ofsl::host::linux_d05::decode_frame;
using ofsl::host::linux_d05::encode_frame;
using ofsl::host::linux_d05::equal_epoch;
using ofsl::host::linux_d05::is_startup_frame;
using ofsl::host::linux_d05::receive_frame;
using ofsl::host::linux_d05::send_frame;
using ofsl::host::linux_d05::ProtectedDeployment;
using ofsl::host::linux_d05::ProtectedDatabaseFiles;
using ofsl::host::linux_d05::ManagedHostAuthorization;
using ofsl::host::linux_d05::TransportWatchState;
using ofsl::host::linux_d05::DatabaseDispatcher;
using ofsl::host::linux_d05::TransportWatch;
using ofsl::host::linux_d05::GuestMessageResult;
using ofsl::host::linux_d05::read_protected_deployment;
using ofsl::host::linux_d05::receive_guest_message;
using ofsl::host::linux_d05::watch_guest_transport;
using ofsl::host::linux_d05::send_guest_message;
using ofsl::host::linux_d05::transport_deadline_after;

constexpr int kChannelFd = 3;
constexpr long kHandshakeTimeoutMs = 30000;
constexpr char kYamaPath[] = "/proc/sys/kernel/yama/ptrace_scope";
constexpr char kSelfImagePath[] = "/proc/self/exe";

enum class StartupFailureStage {
  unknown,
  arguments,
  host_identity,
  yama_scope,
  dumpability,
  close_range,
  host_image,
  loaded_objects,
  guest_image,
  abi_version,
  environment,
  deployment_files,
  linked_symbols,
  socketpair,
  passcred,
  parent_pid,
  fork,
  pidfd_open,
  pidfd_liveness,
  guest_startup,
  activation_prepare,
  database_root,
  authority_activation,
  policy_activation,
  database_dispatch,
  guest_channel,
  guest_exit,
  ready_output,
};

const char* startup_failure_stage_name(StartupFailureStage stage) noexcept {
  switch (stage) {
    case StartupFailureStage::arguments: return "D05_ARGS";
    case StartupFailureStage::host_identity: return "D05_HOST_IDENTITY";
    case StartupFailureStage::yama_scope: return "D05_YAMA_SCOPE";
    case StartupFailureStage::dumpability: return "D05_DUMPABILITY";
    case StartupFailureStage::close_range: return "D05_CLOSE_RANGE";
    case StartupFailureStage::host_image: return "D05_HOST_IMAGE";
    case StartupFailureStage::loaded_objects: return "D05_LOADED_OBJECTS";
    case StartupFailureStage::guest_image: return "D05_GUEST_IMAGE";
    case StartupFailureStage::abi_version: return "D05_ABI_VERSION";
    case StartupFailureStage::environment: return "D05_ENVIRONMENT";
    case StartupFailureStage::deployment_files: return "D05_DEPLOYMENT_FILES";
    case StartupFailureStage::linked_symbols: return "D05_LINKED_SYMBOLS";
    case StartupFailureStage::socketpair: return "D05_SOCKETPAIR";
    case StartupFailureStage::passcred: return "D05_PASSCRED";
    case StartupFailureStage::parent_pid: return "D05_PARENT_PID";
    case StartupFailureStage::fork: return "D05_FORK";
    case StartupFailureStage::pidfd_open: return "D05_PIDFD_OPEN";
    case StartupFailureStage::pidfd_liveness: return "D05_PIDFD_LIVENESS";
    case StartupFailureStage::guest_startup: return "D05_GUEST_STARTUP";
    case StartupFailureStage::activation_prepare: return "D05_ACTIVATION_PREPARE";
    case StartupFailureStage::database_root: return "D05_DATABASE_ROOT";
    case StartupFailureStage::authority_activation: return "D05_AUTHORITY_ACTIVATION";
    case StartupFailureStage::policy_activation: return "D05_POLICY_ACTIVATION";
    case StartupFailureStage::database_dispatch: return "D05_DATABASE_DISPATCH";
    case StartupFailureStage::guest_channel: return "D05_GUEST_CHANNEL";
    case StartupFailureStage::guest_exit: return "D05_GUEST_EXIT";
    case StartupFailureStage::ready_output: return "D05_READY_OUTPUT";
    case StartupFailureStage::unknown: return "D05_UNKNOWN";
  }
  return "D05_UNKNOWN";
}

void fail_message(StartupFailureStage stage) noexcept {
  constexpr char prefix[] = "OFSL Linux D05 启动前置未满足 [stage=";
  constexpr char suffix[] = "]\n";
  const char* const stage_name = startup_failure_stage_name(stage);
  (void)write(STDERR_FILENO, prefix, sizeof(prefix) - 1);
  (void)write(STDERR_FILENO, stage_name, std::strlen(stage_name));
  (void)write(STDERR_FILENO, suffix, sizeof(suffix) - 1);
}

void record_undelivered_database_response(
    const ofsl::host::linux_d05::LogicalMessage& request,
    const ofsl::host::linux_d05::LogicalMessage& response,
    const char* phase, const char* delivery) noexcept {
  using namespace ofsl::host::linux_d05;
  const bool mutation = request.header.opcode == kDatabaseOpcodeRepositoryInsert
      || request.header.opcode == kDatabaseOpcodeRepositoryUpdate
      || request.header.opcode == kDatabaseOpcodeRepositoryRemove;
  auto receipt = mutation ? unknown_mutation_receipt_summary() : MutationReceiptSummary{};
  ApplicationEnvelope envelope{};
  const bool valid = decode_application_envelope(response, envelope);
  if (valid && mutation && envelope.part1_length != 0) {
    receipt = summarize_mutation_receipt(response.bytes.data() + kApplicationEnvelopeBytes,
        envelope.part1_length);
  }
  record_local_database_terminal(request.header.operation_id, phase,
      valid ? envelope.status : OFSN_DATABASE_ERR_OUTCOME_UNKNOWN, receipt, delivery);
}

bool check_yama_scope() noexcept {
  const int fd = open(kYamaPath, O_RDONLY | O_CLOEXEC);
  if (fd < 0) return false;
  char value[16]{};
  const ssize_t bytes = read(fd, value, sizeof(value) - 1);
  (void)close(fd);
  if (bytes <= 0) return false;
  int parsed = -1;
  int consumed = 0;
  if (std::sscanf(value, "%d %n", &parsed, &consumed) != 1 || parsed != 2) return false;
  for (int index = consumed; index < bytes; ++index) {
    if (!std::isspace(static_cast<unsigned char>(value[index]))) return false;
  }
  return true;
}

bool path_components_are_protected(const char* path, bool final_file) noexcept {
  if (path == nullptr || path[0] != '/' || std::strlen(path) >= PATH_MAX) return false;
  if (path[1] == '\0') return !final_file;
  char prefix[PATH_MAX] = "/";
  std::size_t prefix_length = 1;
  const char* component = path + 1;
  while (*component != '\0') {
    const char* end = std::strchr(component, '/');
    const std::size_t length = end == nullptr ? std::strlen(component) : static_cast<std::size_t>(end - component);
    if (length == 0 || length >= NAME_MAX || (length == 1 && component[0] == '.')
        || (length == 2 && component[0] == '.' && component[1] == '.')) return false;
    if (prefix_length > 1) prefix[prefix_length++] = '/';
    std::memcpy(prefix + prefix_length, component, length);
    prefix_length += length;
    prefix[prefix_length] = '\0';
    const bool last = end == nullptr;
    struct stat link_status{};
    struct stat target_status{};
    if (lstat(prefix, &link_status) != 0 || link_status.st_uid != 0) return false;
    if (!S_ISLNK(link_status.st_mode) && (link_status.st_mode & (S_IWGRP | S_IWOTH)) != 0) return false;
    if (stat(prefix, &target_status) != 0 || target_status.st_uid != 0
        || (target_status.st_mode & (S_IWGRP | S_IWOTH)) != 0) return false;
    if (last) {
      if (!final_file || !S_ISREG(target_status.st_mode)
          || (target_status.st_mode & (S_ISUID | S_ISGID)) != 0) return false;
    } else if (!S_ISDIR(target_status.st_mode)) {
      return false;
    }
    if (last) break;
    component = end + 1;
  }
  return true;
}

bool open_protected_file_with_flags(const char* path, int* out_fd, const struct stat* expected,
                                    int access_flags) noexcept {
  if (path == nullptr || out_fd == nullptr || path[0] != '/') return false;
  char resolved[PATH_MAX]{};
  if (realpath(path, resolved) == nullptr || !path_components_are_protected(path, true)
      || !path_components_are_protected(resolved, true)) return false;
  const int root_fd = open("/", O_PATH | O_DIRECTORY | O_CLOEXEC);
  if (root_fd < 0) return false;
  open_how how{};
  how.flags = static_cast<std::uint64_t>(access_flags | O_CLOEXEC);
  how.resolve = RESOLVE_IN_ROOT | RESOLVE_NO_MAGICLINKS;
  const long opened = syscall(SYS_openat2, root_fd, resolved + 1, &how, sizeof(how));
  (void)close(root_fd);
  if (opened < 0 || opened > INT_MAX) return false;
  const int fd = static_cast<int>(opened);
  struct stat status{};
  const bool valid = fstat(fd, &status) == 0 && S_ISREG(status.st_mode) && status.st_uid == 0
    && (status.st_mode & (S_IWGRP | S_IWOTH | S_ISUID | S_ISGID)) == 0
    && (expected == nullptr || (status.st_dev == expected->st_dev && status.st_ino == expected->st_ino));
  if (!valid) {
    (void)close(fd);
    return false;
  }
  *out_fd = fd;
  return true;
}

bool open_protected_file(const char* path, int* out_fd, const struct stat* expected) noexcept {
  return open_protected_file_with_flags(path, out_fd, expected, O_PATH);
}

bool open_protected_read_file(const char* path, int* out_fd, const struct stat* expected) noexcept {
  return open_protected_file_with_flags(path, out_fd, expected, O_RDONLY);
}

bool open_self_image(int* out_fd, char* out_path, std::size_t path_capacity) noexcept {
  if (out_fd == nullptr || out_path == nullptr || path_capacity < 2) return false;
  const int fd = open(kSelfImagePath, O_PATH | O_CLOEXEC);
  if (fd < 0) return false;
  const ssize_t length = readlink(kSelfImagePath, out_path, path_capacity - 1);
  if (length <= 0 || static_cast<std::size_t>(length) >= path_capacity - 1) {
    (void)close(fd);
    return false;
  }
  out_path[length] = '\0';
  if (std::strstr(out_path, " (deleted)") != nullptr) {
    (void)close(fd);
    return false;
  }
  struct stat expected{};
  if (fstat(fd, &expected) != 0 || !S_ISREG(expected.st_mode) || expected.st_uid != 0
      || (expected.st_mode & (S_IWGRP | S_IWOTH | S_ISUID | S_ISGID)) != 0) {
    (void)close(fd);
    return false;
  }
  int named_fd = -1;
  if (!open_protected_file(out_path, &named_fd, &expected)) {
    (void)close(fd);
    return false;
  }
  (void)close(named_fd);
  *out_fd = fd;
  return true;
}

template <typename Symbol>
bool symbol_belongs_to_image(Symbol symbol, const struct stat& expected) noexcept {
  Dl_info information{};
  if (dladdr(reinterpret_cast<const void*>(symbol), &information) == 0
      || information.dli_fname == nullptr || information.dli_fname[0] == '\0') return false;
  char resolved[PATH_MAX]{};
  if (realpath(information.dli_fname, resolved) == nullptr) return false;
  struct stat actual{};
  return stat(resolved, &actual) == 0 && actual.st_dev == expected.st_dev && actual.st_ino == expected.st_ino;
}

bool database_and_runtime_symbols_are_in_host_image(int image_fd) noexcept {
  struct stat image{};
  if (image_fd < 0 || fstat(image_fd, &image) != 0) return false;
  return symbol_belongs_to_image(&ofsn_database_session_open, image)
      && symbol_belongs_to_image(&ofsn_database_session_open_operation_poll, image)
      && symbol_belongs_to_image(&ofsn_policy_publish_v1, image)
      && symbol_belongs_to_image(&ofsl::runtime::linux_d05::prepareProtectedGuest, image)
      && symbol_belongs_to_image(&ofsl::runtime::linux_d05::activateProtectedGuest, image);
}

struct LoadedObjectCheck final {
  bool valid = true;
};

int verify_loaded_object(dl_phdr_info* information, std::size_t, void* user_data) noexcept {
  auto* check = static_cast<LoadedObjectCheck*>(user_data);
  if (information->dlpi_name == nullptr || information->dlpi_name[0] == '\0'
      || std::strcmp(information->dlpi_name, "linux-vdso.so.1") == 0) return 0;
  int fd = -1;
  if (!open_protected_file(information->dlpi_name, &fd, nullptr)) {
    check->valid = false;
    return 1;
  }
  (void)close(fd);
  return 0;
}

bool loaded_objects_are_protected() noexcept {
  LoadedObjectCheck check{};
  (void)dl_iterate_phdr(verify_loaded_object, &check);
  return check.valid;
}

bool open_guest_image(const char* host_path, int* out_fd) noexcept {
  if (host_path == nullptr || out_fd == nullptr) return false;
  const char* slash = std::strrchr(host_path, '/');
  if (slash == nullptr) return false;
  const std::size_t directory_length = static_cast<std::size_t>(slash - host_path) + 1;
  char guest_path[PATH_MAX]{};
  if (directory_length + std::strlen(kGuestImageName) >= sizeof(guest_path)) return false;
  std::memcpy(guest_path, host_path, directory_length);
  std::memcpy(guest_path + directory_length, kGuestImageName, std::strlen(kGuestImageName) + 1);
  return open_protected_file(guest_path, out_fd, nullptr);
}

bool drop_current_capabilities() noexcept {
  if (prctl(PR_CAP_AMBIENT, PR_CAP_AMBIENT_CLEAR_ALL, 0, 0, 0) != 0) return false;
  __user_cap_header_struct header{_LINUX_CAPABILITY_VERSION_3, 0};
  __user_cap_data_struct data[2]{};
  if (syscall(SYS_capset, &header, data) != 0) return false;
  return check_identity(kHostUid, kHostGid, false);
}

bool set_guest_identity() noexcept {
  if (setgroups(0, nullptr) != 0 || setresgid(kGuestGid, kGuestGid, kGuestGid) != 0) return false;
  (void)setfsgid(kGuestGid);
  if (setresuid(kGuestUid, kGuestUid, kGuestUid) != 0) return false;
  (void)setfsuid(kGuestUid);
  if (prctl(PR_CAP_AMBIENT, PR_CAP_AMBIENT_CLEAR_ALL, 0, 0, 0) != 0) return false;
  __user_cap_header_struct header{_LINUX_CAPABILITY_VERSION_3, 0};
  __user_cap_data_struct data[2]{};
  if (syscall(SYS_capset, &header, data) != 0 || prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != 0) return false;
  return check_identity(kGuestUid, kGuestGid, false);
}

bool format_parent_pid(pid_t parent_pid, char* output, std::size_t capacity) noexcept {
  if (parent_pid <= 1 || output == nullptr || capacity < 2) return false;
  unsigned long value = static_cast<unsigned long>(parent_pid);
  char reversed[sizeof(pid_t) * 3]{};
  std::size_t digits = 0;
  while (value != 0 && digits < sizeof(reversed)) {
    reversed[digits++] = static_cast<char>('0' + value % 10UL);
    value /= 10UL;
  }
  if (value != 0 || digits + 1 > capacity) return false;
  for (std::size_t index = 0; index < digits; ++index) output[index] = reversed[digits - index - 1];
  output[digits] = '\0';
  return true;
}

bool install_parent_death_signal(pid_t parent_pid) noexcept {
  if (parent_pid <= 1 || getppid() != parent_pid
      || prctl(PR_SET_PDEATHSIG, SIGKILL, 0, 0, 0) != 0) return false;
  return getppid() == parent_pid;
}

[[noreturn]] void child_exit() noexcept {
  _exit(125);
}

[[noreturn]] void start_guest_child(int host_socket, int guest_socket, int image_fd, int guest_image_fd,
                                    pid_t parent_pid, char* parent_pid_argument) noexcept {
  (void)close(host_socket);
  (void)close(image_fd);
  if (guest_socket != kChannelFd) {
    if (dup3(guest_socket, kChannelFd, O_CLOEXEC) < 0) child_exit();
    (void)close(guest_socket);
  } else if (fcntl(kChannelFd, F_SETFD, FD_CLOEXEC) != 0) {
    child_exit();
  }
  if (!ofsl::host::linux_d05::receive_gate(kChannelFd, kHostUid, kHostGid)) child_exit();
  if (!set_guest_identity() || !install_parent_death_signal(parent_pid)) child_exit();
  if (syscall(SYS_close_range, static_cast<unsigned int>(kChannelFd), UINT_MAX, CLOSE_RANGE_CLOEXEC) != 0
      || fcntl(kChannelFd, F_SETFD, 0) != 0 || (fcntl(kChannelFd, F_GETFD) & FD_CLOEXEC) != 0) child_exit();

  char guest_name[sizeof(kGuestImageName)]{};
  char guest_mode[sizeof(kGuestModeArgument)]{};
  std::memcpy(guest_name, kGuestImageName, sizeof(kGuestImageName));
  std::memcpy(guest_mode, kGuestModeArgument, sizeof(kGuestModeArgument));
  char* arguments[] = {guest_name, guest_mode, parent_pid_argument, nullptr};
  char* environment[] = {nullptr};
  const long result = syscall(SYS_execveat, guest_image_fd, "", arguments, environment, AT_EMPTY_PATH);
  (void)result;
  child_exit();
}

bool set_passcred(int socket_fd) noexcept {
  const int enabled = 1;
  return setsockopt(socket_fd, SOL_SOCKET, SO_PASSCRED, &enabled, sizeof(enabled)) == 0;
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
  return milliseconds > INT_MAX ? INT_MAX : static_cast<int>(milliseconds);
}

bool ready_matches(const ReceivedFrame& packet, const FrameFields& expected, pid_t child_pid) noexcept {
  FrameFields actual{};
  return !packet.eof && decode_frame(packet.bytes.data(), packet.bytes.size(), actual)
    && is_startup_frame(actual, kReadyType) && equal_epoch(actual, expected)
    && packet.credentials.pid == child_pid && packet.credentials.uid == kGuestUid
    && packet.credentials.gid == kGuestGid;
}

bool send_challenge_and_wait(int host_socket, int pid_fd, pid_t child_pid,
                             FrameFields* out_challenge) noexcept {
  if (out_challenge == nullptr) return false;
  FrameFields challenge{};
  challenge.type = kReadyChallengeType;
  challenge.sequence = 1;
  challenge.operation_id = kStartupOperationId;
  challenge.fragment_count = 1;
  if (getrandom(challenge.epoch.data(), challenge.epoch.size(), 0) != static_cast<ssize_t>(challenge.epoch.size())) return false;
  challenge.epoch[6] = static_cast<std::uint8_t>((challenge.epoch[6] & 0x0fU) | 0x40U);
  challenge.epoch[8] = static_cast<std::uint8_t>((challenge.epoch[8] & 0x3fU) | 0x80U);
  bool nonzero = false;
  for (const std::uint8_t value : challenge.epoch) nonzero = nonzero || value != 0;
  if (!nonzero) return false;
  std::array<std::uint8_t, kFrameBytes> bytes{};
  encode_frame(challenge, bytes);
  if (!send_frame(host_socket, bytes)) return false;

  timespec deadline{};
  if (!deadline_after(deadline, kHandshakeTimeoutMs)) return false;
  for (;;) {
    const int timeout = remaining_milliseconds(deadline);
    if (timeout <= 0) return false;
    pollfd descriptors[2]{{host_socket, static_cast<short>(POLLIN | POLLHUP | POLLERR), 0},
                          {pid_fd, static_cast<short>(POLLIN | POLLHUP | POLLERR), 0}};
    const int result = poll(descriptors, 2, timeout);
    if (result < 0 && errno == EINTR) continue;
    if (result <= 0 || descriptors[1].revents != 0 || (descriptors[0].revents & POLLNVAL) != 0) return false;
    if ((descriptors[0].revents & (POLLIN | POLLHUP | POLLERR)) == 0) continue;
    ReceivedFrame packet{};
    if (!receive_frame(host_socket, packet, MSG_DONTWAIT) || !ready_matches(packet, challenge, child_pid)) return false;
    pollfd child_state{pid_fd, POLLIN, 0};
    if (poll(&child_state, 1, 0) != 0 || child_state.revents != 0) return false;
    *out_challenge = challenge;
    return true;
  }
}

bool pidfd_is_alive(int pid_fd) noexcept {
  pollfd descriptor{pid_fd, POLLIN, 0};
  const int result = poll(&descriptor, 1, 0);
  if (result < 0) {
    const int poll_errno = errno;
    std::fprintf(stderr, "D05_DIAG H event=pidfd_liveness_poll_failed errno=%d revents=%d\n",
                 poll_errno, static_cast<int>(descriptor.revents));
    return false;
  }
  if (result != 0 || descriptor.revents != 0) {
    std::fprintf(stderr, "D05_DIAG H event=pidfd_liveness_poll_state result=%d revents=%d\n",
                 result, static_cast<int>(descriptor.revents));
    return false;
  }
  return true;
}

bool wait_child_until_exit(int pid_fd, pid_t child_pid, const timespec& deadline, int* status) noexcept {
  for (;;) {
    const int timeout = remaining_milliseconds(deadline);
    if (timeout < 0) {
      const int clock_errno = errno;
      std::fprintf(stderr, "D05_DIAG H event=pidfd_wait_deadline_clock_failed errno=%d\n", clock_errno);
      return false;
    }
    if (timeout == 0) {
      std::fprintf(stderr, "D05_DIAG H event=pidfd_wait_deadline_expired\n");
      return false;
    }
    pollfd descriptor{pid_fd, POLLIN, 0};
    const int result = poll(&descriptor, 1, timeout);
    if (result < 0) {
      const int poll_errno = errno;
      if (poll_errno == EINTR) continue;
      std::fprintf(stderr, "D05_DIAG H event=pidfd_wait_poll_failed errno=%d result=%d revents=%d\n",
                   poll_errno, result, static_cast<int>(descriptor.revents));
      return false;
    }
    if (result == 0) {
      std::fprintf(stderr, "D05_DIAG H event=pidfd_wait_poll_timeout result=%d revents=%d\n",
                   result, static_cast<int>(descriptor.revents));
      return false;
    }
    if ((descriptor.revents & POLLIN) == 0) {
      std::fprintf(stderr, "D05_DIAG H event=pidfd_wait_poll_state result=%d revents=%d\n",
                   result, static_cast<int>(descriptor.revents));
      return false;
    }
    for (;;) {
      const int remaining = remaining_milliseconds(deadline);
      if (remaining < 0) {
        const int clock_errno = errno;
        std::fprintf(stderr, "D05_DIAG H event=waitpid_deadline_clock_failed errno=%d\n", clock_errno);
        return false;
      }
      if (remaining == 0) {
        std::fprintf(stderr, "D05_DIAG H event=waitpid_deadline_expired\n");
        return false;
      }
      const pid_t waited = waitpid(child_pid, status, WNOHANG);
      if (waited == child_pid) return true;
      if (waited < 0) {
        const int wait_errno = errno;
        if (wait_errno == EINTR) continue;
        std::fprintf(stderr, "D05_DIAG H event=waitpid_failed result=%ld errno=%d\n",
                     static_cast<long>(waited), wait_errno);
        return false;
      }
      std::fprintf(stderr, "D05_DIAG H event=waitpid_not_reaped result=%ld\n", static_cast<long>(waited));
      return false;
    }
  }
}

bool restrictive_umask_is_active() noexcept {
  (void)umask(0077);
  return umask(0077) == 0077;
}

bool serve_guest_session(int host_socket, int pid_fd, pid_t child_pid,
                         const FrameFields& challenge, ProtectedDeployment& deployment,
                         StartupFailureStage& failure_stage, bool& saw_request) noexcept {
  using ofsl::runtime::linux_d05::ActivationResult;
  using ofsl::runtime::linux_d05::PreparedGuest;
  using ofsl::host::linux_d05::LogicalMessage;
  PreparedGuest prepared{};
  ProtectedDatabaseFiles databaseFiles{};
  ManagedHostAuthorization authorization{};
  DatabaseDispatcher dispatcher{};
  bool databaseFilesOpened = false;
  bool dispatcherInitialized = false;
  bool sessionSucceeded = false;

  timespec bootTime{};
  if (clock_gettime(CLOCK_BOOTTIME, &bootTime) != 0 || bootTime.tv_sec < 0 || bootTime.tv_nsec < 0
      || !restrictive_umask_is_active()) {
    failure_stage = StartupFailureStage::activation_prepare;
  } else {
    auto proof = ofsl::host::linux_d05::ReadyProofIssuer::from_config(
        std::move(deployment.activationConfig));
    if (!proof || ofsl::runtime::linux_d05::prepareProtectedGuest(std::move(*proof), &prepared) != OFSN_OK) {
      failure_stage = StartupFailureStage::activation_prepare;
    } else {
      const auto& databaseInfo = prepared.database();
      const std::uint64_t maxSessionTtlMs = databaseInfo.maxSessionTtlMs;
      const std::uint64_t maxGrantTtlMs = databaseInfo.maxGrantTtlMs;
      const std::uint64_t contextsPerOwner = databaseInfo.contextsPerOwner;
      ofsl::ofstd::TextStorage logicalDatabaseId;
      ofsl::ofstd::TextStorage resourceDomain;
      ofsl::ofstd::TextStorage databaseUri;
      bool metadataCopied = false;
      try {
        logicalDatabaseId.assign(databaseInfo.logicalDatabaseId);
        resourceDomain.assign(databaseInfo.resourceDomain);
        databaseUri.assign(databaseInfo.databaseUri);
        metadataCopied = !logicalDatabaseId.empty() && !resourceDomain.empty() && !databaseUri.empty();
      } catch (...) {
        metadataCopied = false;
      }
      if (!metadataCopied || !databaseFiles.open(databaseInfo)) {
        failure_stage = StartupFailureStage::database_root;
      } else {
        databaseFilesOpened = true;
        ActivationResult activation{};
        if (ofsl::runtime::linux_d05::activateProtectedGuest(std::move(prepared), &activation) != OFSN_OK) {
          failure_stage = StartupFailureStage::authority_activation;
        } else if (!authorization.initialize(activation, deployment.policy, resourceDomain,
                                              databaseUri, challenge.epoch, maxSessionTtlMs,
                                              maxGrantTtlMs, contextsPerOwner)) {
          failure_stage = StartupFailureStage::policy_activation;
        } else {
          const auto initStatus = dispatcher.initialize(authorization.authority(), authorization.owner(),
              logicalDatabaseId, databaseUri, authorization.contexts());
          if (initStatus != OFSN_OK) {
            failure_stage = StartupFailureStage::database_dispatch;
          } else {
            dispatcherInitialized = true;
            std::uint64_t sequence = 2;
            for (;;) {
              LogicalMessage request{};
              timespec requestDeadline{};
              const auto received = ofsl::host::linux_d05::receive_guest_message(host_socket, pid_fd, child_pid,
                  challenge.epoch, sequence, request, requestDeadline);
              if (received == GuestMessageResult::eof) {
                sessionSucceeded = true;
                break;
              }
              if (received != GuestMessageResult::message || sequence == UINT64_MAX) {
                failure_stage = StartupFailureStage::guest_channel;
                break;
              }
              saw_request = true;
              TransportWatchState watchState{host_socket, pid_fd, child_pid, false, false};
              LogicalMessage response{};
              const TransportWatch watch{watch_guest_transport, &watchState};
              const auto dispatchStatus = dispatcher.dispatch(request, response, watch);
              if (watchState.lost) {
                failure_stage = StartupFailureStage::guest_channel;
                break;
              }
              if (dispatchStatus != OFSN_OK) {
                failure_stage = StartupFailureStage::database_dispatch;
                break;
              }
              if (!databaseFiles.revalidate()) {
                record_undelivered_database_response(request, response,
                    "database_root_revalidation", "not_sent");
                failure_stage = StartupFailureStage::database_root;
                break;
              }
              timespec responseDeadline{};
              if (!transport_deadline_after(responseDeadline, kHandshakeTimeoutMs)) {
                record_undelivered_database_response(request, response,
                    "response_deadline_create", "not_sent");
                failure_stage = StartupFailureStage::guest_channel;
                break;
              }
              if (!send_guest_message(host_socket, pid_fd, child_pid, response, responseDeadline)) {
                record_undelivered_database_response(request, response,
                    "response_delivery", "uncertain");
                failure_stage = StartupFailureStage::guest_channel;
                break;
              }
              ++sequence;
              if (watchState.halfClosed) {
                sessionSucceeded = true;
                break;
              }
            }
          }
        }
      }
    }
  }

  if (!authorization.revoke_grants_and_destroy_contexts()) {
    if (failure_stage == StartupFailureStage::unknown)
      failure_stage = StartupFailureStage::database_dispatch;
    fail_message(failure_stage);
    // 撤权或context销毁未确认时不得排空/释放数据库状态，保留对象、锁和FD并停止新请求。
    for (;;) (void)pause();
  }
  const ofsn_status_t shutdownStatus = dispatcherInitialized ? dispatcher.shutdown() : OFSN_OK;
  // 活跃事务会话的显式 dispose 必返 BUSY；若已无在途操作与子 Repository，须由 owner shutdown 触发 cleanup 回滚关闭。
  const bool needsOwnerTxCleanup = dispatcherInitialized
      && shutdownStatus == OFSN_ERR_BUSY
      && !dispatcher.hasPendingOrRepositories();
  const bool dispatcherClosed = shutdownStatus == OFSN_OK || needsOwnerTxCleanup;
  const bool authorizationRevoked = authorization.revoke_grants_and_destroy_contexts();
  const bool ownerShutdown = dispatcherClosed && authorizationRevoked
      && authorization.shutdown_owner_and_authority();
  if (ownerShutdown && needsOwnerTxCleanup) dispatcher.clearAfterOwnerShutdown();
  const bool databaseProtected = !databaseFilesOpened || databaseFiles.revalidate();
  if (!ownerShutdown || !databaseProtected) {
    if (failure_stage == StartupFailureStage::unknown) failure_stage = StartupFailureStage::database_dispatch;
    fail_message(failure_stage);
    // 不能确认Runtime/DB资源已关闭时，保留本地对象、FD、channel与pidfd并停止一切新请求。
    for (;;) (void)pause();
  }
  databaseFiles.close();
  return sessionSucceeded;
}

void close_channel(int& channel_fd) noexcept {
  if (channel_fd < 0) return;
  (void)shutdown(channel_fd, SHUT_RDWR);
  (void)close(channel_fd);
  channel_fd = -1;
}

void stop_child(int& host_socket, int pid_fd, pid_t child_pid) noexcept {
  close_channel(host_socket);
  // 没有pidfd时不按数字PID发信号或等待；H退出后由既有systemd cgroup收口。
  if (pid_fd < 0 || child_pid <= 0) return;
  timespec deadline{};
  if (!deadline_after(deadline, kHandshakeTimeoutMs)) return;
  int status = 0;
  (void)wait_child_until_exit(pid_fd, child_pid, deadline, &status);
}

bool host_entry(int argc, char** argv, StartupFailureStage& failure_stage) noexcept {
  const auto fail = [&failure_stage](StartupFailureStage stage) noexcept {
    failure_stage = stage;
    return false;
  };
  if (argc != 1 || argv == nullptr || argv[0] == nullptr) return fail(StartupFailureStage::arguments);
  bool has_host_primary_group = false;
  if (!check_identity(kHostUid, kHostGid, true, true, &has_host_primary_group)) {
    return fail(StartupFailureStage::host_identity);
  }
  if (has_host_primary_group && setgroups(0, nullptr) != 0) return fail(StartupFailureStage::host_identity);
  if (!check_identity(kHostUid, kHostGid, true)) return fail(StartupFailureStage::host_identity);
  if (!check_yama_scope()) return fail(StartupFailureStage::yama_scope);
  if (prctl(PR_SET_DUMPABLE, 0, 0, 0, 0) != 0 || prctl(PR_GET_DUMPABLE, 0, 0, 0, 0) != 0) {
    return fail(StartupFailureStage::dumpability);
  }
  if (syscall(SYS_close_range, static_cast<unsigned int>(kChannelFd), UINT_MAX, 0U) != 0) {
    return fail(StartupFailureStage::close_range);
  }

  int image_fd = -1;
  char image_path[PATH_MAX]{};
  if (!open_self_image(&image_fd, image_path, sizeof(image_path))) {
    if (image_fd >= 0) (void)close(image_fd);
    return fail(StartupFailureStage::host_image);
  }
  if (!loaded_objects_are_protected()) {
    (void)close(image_fd);
    return fail(StartupFailureStage::loaded_objects);
  }
  if (!database_and_runtime_symbols_are_in_host_image(image_fd)) {
    (void)close(image_fd);
    return fail(StartupFailureStage::linked_symbols);
  }
  ProtectedDeployment deployment{};
  if (!read_protected_deployment(image_path, open_protected_read_file, deployment)) {
    (void)close(image_fd);
    return fail(StartupFailureStage::deployment_files);
  }
  int guest_image_fd = -1;
  if (!open_guest_image(image_path, &guest_image_fd)) {
    (void)close(image_fd);
    return fail(StartupFailureStage::guest_image);
  }
  ofsn_version_t abi_version = 0;
  if (ofsn_version_get(&abi_version) != OFSN_OK || abi_version != OFSN_ABI_VERSION) {
    (void)close(guest_image_fd);
    (void)close(image_fd);
    return fail(StartupFailureStage::abi_version);
  }

  // 清除服务管理器未声明的环境，guest exec 仍明确使用空 envp。
  if (clearenv() != 0) {
    (void)close(guest_image_fd);
    (void)close(image_fd);
    return fail(StartupFailureStage::environment);
  }
  int sockets[2] = {-1, -1};
  if (socketpair(AF_UNIX, SOCK_SEQPACKET | SOCK_CLOEXEC, 0, sockets) != 0) {
    if (sockets[0] >= 0) (void)close(sockets[0]);
    if (sockets[1] >= 0) (void)close(sockets[1]);
    (void)close(guest_image_fd);
    (void)close(image_fd);
    return fail(StartupFailureStage::socketpair);
  }
  if (!set_passcred(sockets[0]) || !set_passcred(sockets[1])) {
    (void)close(sockets[0]);
    (void)close(sockets[1]);
    (void)close(guest_image_fd);
    (void)close(image_fd);
    return fail(StartupFailureStage::passcred);
  }

  const pid_t parent_pid = getpid();
  char parent_pid_argument[sizeof(pid_t) * 3 + 1]{};
  if (!format_parent_pid(parent_pid, parent_pid_argument, sizeof(parent_pid_argument))) {
    (void)close(sockets[0]);
    (void)close(sockets[1]);
    (void)close(guest_image_fd);
    (void)close(image_fd);
    return fail(StartupFailureStage::parent_pid);
  }
  const pid_t child_pid = fork();
  if (child_pid < 0) {
    (void)close(sockets[0]);
    (void)close(sockets[1]);
    (void)close(guest_image_fd);
    (void)close(image_fd);
    return fail(StartupFailureStage::fork);
  }
  if (child_pid == 0) start_guest_child(sockets[0], sockets[1], image_fd, guest_image_fd,
                                        parent_pid, parent_pid_argument);
  (void)close(sockets[1]);

#ifdef SYS_pidfd_open
  const long pidfd_result = syscall(SYS_pidfd_open, child_pid, 0U);
#else
  const long pidfd_result = -1;
  errno = ENOSYS;
#endif
  if (pidfd_result < 0 || pidfd_result > INT_MAX) {
    stop_child(sockets[0], -1, child_pid);
    (void)close(guest_image_fd);
    (void)close(image_fd);
    return fail(StartupFailureStage::pidfd_open);
  }
  const int pid_fd = static_cast<int>(pidfd_result);
  if (!pidfd_is_alive(pid_fd)) {
    stop_child(sockets[0], pid_fd, child_pid);
    (void)close(pid_fd);
    (void)close(guest_image_fd);
    (void)close(image_fd);
    return fail(StartupFailureStage::pidfd_liveness);
  }
  FrameFields challenge{};
  if (!drop_current_capabilities() || send(sockets[0], "G", 1, MSG_NOSIGNAL | MSG_DONTWAIT) != 1
      || !send_challenge_and_wait(sockets[0], pid_fd, child_pid, &challenge)) {
    stop_child(sockets[0], pid_fd, child_pid);
    (void)close(pid_fd);
    (void)close(guest_image_fd);
    (void)close(image_fd);
    return fail(StartupFailureStage::guest_startup);
  }

  bool sawRequest = false;
  const bool sessionClean = serve_guest_session(sockets[0], pid_fd, child_pid,
      challenge, deployment, failure_stage, sawRequest);
  close_channel(sockets[0]);
  int child_status = 0;
  timespec exit_deadline{};
  const bool exit_deadline_created = deadline_after(exit_deadline, kHandshakeTimeoutMs);
  if (!exit_deadline_created) {
    const int deadline_errno = errno;
    std::fprintf(stderr, "D05_DIAG H event=guest_exit_deadline_failed errno=%d\n", deadline_errno);
  }
  const bool exited = exit_deadline_created
    && wait_child_until_exit(pid_fd, child_pid, exit_deadline, &child_status);
  (void)close(pid_fd);
  (void)close(guest_image_fd);
  (void)close(image_fd);
  if (exited && (!WIFEXITED(child_status) || WEXITSTATUS(child_status) != 0)) {
    std::fprintf(stderr,
                 "D05_DIAG H event=guest_exit_rejected raw_wait_status=%d exited_normally=%d exit_code=%d signal=%d\n",
                 child_status, WIFEXITED(child_status) ? 1 : 0,
                 WIFEXITED(child_status) ? WEXITSTATUS(child_status) : -1,
                 WIFSIGNALED(child_status) ? WTERMSIG(child_status) : -1);
  }
  if (!sessionClean) return fail(failure_stage == StartupFailureStage::unknown
      ? StartupFailureStage::guest_channel : failure_stage);
  if (!exited || !WIFEXITED(child_status) || WEXITSTATUS(child_status) != 0) {
    return fail(StartupFailureStage::guest_exit);
  }
  if (!sawRequest) {
    constexpr char message[] = "OFSL Linux D05 bootstrap READY；生产 Bind 未启用\n";
    if (write(STDOUT_FILENO, message, sizeof(message) - 1) != static_cast<ssize_t>(sizeof(message) - 1)) {
      return fail(StartupFailureStage::ready_output);
    }
  }
  return true;
}

}  // namespace

int main(int argc, char** argv) {
  StartupFailureStage failure_stage = StartupFailureStage::unknown;
  if (!host_entry(argc, argv, failure_stage)) {
    fail_message(failure_stage);
    return 78;
  }
  return 0;
}
