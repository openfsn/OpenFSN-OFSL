#include "cpp/host/linux/d05_identity.hpp"

#include <cerrno>
#include <climits>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fcntl.h>
#include <grp.h>
#include <linux/capability.h>
#include <linux/limits.h>
#include <sys/mount.h>
#include <sys/ptrace.h>
#include <sys/syscall.h>
#include <sys/uio.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <sys/prctl.h>
#include <signal.h>
#include <unistd.h>

namespace {

using ofsl::host::linux_d05::check_identity;
using ofsl::host::linux_d05::kGuestGid;
using ofsl::host::linux_d05::kGuestUid;

bool parse_pid(const char* value, pid_t* out) noexcept {
  if (value == nullptr || out == nullptr || value[0] == '\0') return false;
  char* end = nullptr;
  errno = 0;
  const long parsed = std::strtol(value, &end, 10);
  if (errno != 0 || end == value || *end != '\0' || parsed <= 1 || parsed > INT_MAX) return false;
  *out = static_cast<pid_t>(parsed);
  return true;
}

bool parse_address(const char* value, std::uintptr_t* out) noexcept {
  if (value == nullptr || out == nullptr || value[0] != '0' || value[1] != 'x') return false;
  char* end = nullptr;
  errno = 0;
  const auto parsed = std::strtoull(value, &end, 16);
  if (errno != 0 || end == value || *end != '\0' || parsed == 0 || parsed > UINTPTR_MAX) return false;
  *out = static_cast<std::uintptr_t>(parsed);
  return true;
}

bool drop_to_guest_identity() noexcept {
  if (geteuid() == 0) {
    for (int capability = 0; capability <= CAP_LAST_CAP; ++capability) {
      if (capability == CAP_SETUID || capability == CAP_SETGID) continue;
      if (prctl(PR_CAPBSET_DROP, capability, 0, 0, 0) != 0) return false;
    }
    if (setgroups(0, nullptr) != 0
        || setresgid(kGuestGid, kGuestGid, kGuestGid) != 0
        || setresuid(kGuestUid, kGuestUid, kGuestUid) != 0) return false;
  }
  if (prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != 0) return false;
  return check_identity(kGuestUid, kGuestGid, false);
}

bool denied_errno(int error) noexcept {
  return error == EACCES || error == EPERM;
}

bool expect_denied(const char* label, int result, int error) noexcept {
  const bool denied = result < 0 && denied_errno(error);
  std::fprintf(stderr, "D05_TEST_SIBLING %s result=%d errno=%d denied=%d\n",
      label, result, error, denied ? 1 : 0);
  return denied;
}

bool probe_open_write(const char* label, const char* path) noexcept {
  if (path == nullptr || std::strcmp(path, "-") == 0) return true;
  errno = 0;
  const int descriptor = open(path, O_WRONLY | O_CLOEXEC | O_NOFOLLOW);
  const int error = errno;
  if (descriptor >= 0) (void)close(descriptor);
  return expect_denied(label, descriptor, error);
}

bool probe_directory_write(const char* label, const char* directory) noexcept {
  if (directory == nullptr || std::strcmp(directory, "-") == 0) return true;
  char path[PATH_MAX]{};
  const int length = std::snprintf(path, sizeof(path), "%s/d05-probe-%ld", directory,
      static_cast<long>(getpid()));
  if (length <= 0 || static_cast<std::size_t>(length) >= sizeof(path)) return false;
  errno = 0;
  const int descriptor = open(path, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC | O_NOFOLLOW, 0600);
  const int error = errno;
  if (descriptor >= 0) {
    (void)close(descriptor);
    (void)unlink(path);
  }
  return expect_denied(label, descriptor, error);
}

bool probe_directory_rename(const char* label, const char* directory) noexcept {
  if (directory == nullptr || std::strcmp(directory, "-") == 0) return true;
  char destination[PATH_MAX]{};
  const int length = std::snprintf(destination, sizeof(destination), "%s.d05-rename-%ld", directory,
      static_cast<long>(getpid()));
  if (length <= 0 || static_cast<std::size_t>(length) >= sizeof(destination)) return false;
  errno = 0;
  const int result = rename(directory, destination);
  const int error = errno;
  if (result == 0) (void)rename(destination, directory);
  return expect_denied(label, result, error);
}

bool probe_target_process(pid_t target_pid, std::uintptr_t scratch_address, int target_fd) noexcept {
  errno = 0;
  const long ptrace_result = ptrace(PTRACE_ATTACH, target_pid, nullptr, nullptr);
  const int ptrace_errno = errno;
  if (ptrace_result == 0) {
    int status = 0;
    (void)waitpid(target_pid, &status, __WALL | WNOHANG);
    (void)ptrace(PTRACE_DETACH, target_pid, nullptr, nullptr);
    (void)kill(target_pid, SIGCONT);
  }
  bool ok = expect_denied("ptrace_attach", static_cast<int>(ptrace_result), ptrace_errno);

  std::uint32_t replacement = 0;
  iovec local{&replacement, sizeof(replacement)};
  iovec remote{reinterpret_cast<void*>(scratch_address), sizeof(replacement)};
  errno = 0;
  const ssize_t process_vm_result = process_vm_writev(target_pid, &local, 1, &remote, 1, 0);
  const int process_vm_errno = errno;
  ok = expect_denied("process_vm_writev", static_cast<int>(process_vm_result), process_vm_errno) && ok;

#ifdef SYS_pidfd_open
  errno = 0;
  const long pidfd = syscall(SYS_pidfd_open, target_pid, 0U);
  const int pidfd_open_errno = errno;
  if (pidfd < 0) {
    std::fprintf(stderr, "D05_TEST_SIBLING pidfd_open result=%ld errno=%d\n", pidfd, pidfd_open_errno);
    ok = false;
  } else {
#ifdef SYS_pidfd_getfd
    errno = 0;
    const long copied_fd = syscall(SYS_pidfd_getfd, static_cast<int>(pidfd), target_fd, 0U);
    const int pidfd_getfd_errno = errno;
    if (copied_fd >= 0) (void)close(static_cast<int>(copied_fd));
    ok = expect_denied("pidfd_getfd", static_cast<int>(copied_fd), pidfd_getfd_errno) && ok;
#else
    std::fprintf(stderr, "D05_TEST_SIBLING pidfd_getfd unavailable\n");
    ok = false;
#endif
    (void)close(static_cast<int>(pidfd));
  }
#else
  std::fprintf(stderr, "D05_TEST_SIBLING pidfd_open unavailable\n");
  ok = false;
#endif

  char proc_path[64]{};
  const int length = std::snprintf(proc_path, sizeof(proc_path), "/proc/%ld/fd/%d",
      static_cast<long>(target_pid), target_fd);
  if (length <= 0 || static_cast<std::size_t>(length) >= sizeof(proc_path)) return false;
  errno = 0;
  const int proc_fd = open(proc_path, O_RDONLY | O_CLOEXEC);
  const int proc_errno = errno;
  if (proc_fd >= 0) (void)close(proc_fd);
  ok = expect_denied("proc_fd_open", proc_fd, proc_errno) && ok;
  return ok;
}

bool probe_filesystem_attacks(const char* database_path, const char* journal_path,
                              const char* wal_path, const char* shm_path,
                              const char* data_root, const char* protected_root,
                              const char* opt_root, const char* scratch_directory,
                              const char* mountpoint) noexcept {
  bool ok = probe_open_write("database_open_write", database_path);
  ok = probe_open_write("journal_open_write", journal_path) && ok;
  ok = probe_open_write("wal_open_write", wal_path) && ok;
  ok = probe_open_write("shm_open_write", shm_path) && ok;
  ok = probe_directory_write("data_root_create", data_root) && ok;
  ok = probe_directory_write("protected_root_create", protected_root) && ok;
  ok = probe_directory_write("opt_ancestor_create", opt_root) && ok;
  ok = probe_directory_rename("data_root_rename", data_root) && ok;
  ok = probe_directory_rename("protected_root_rename", protected_root) && ok;

  char link_path[PATH_MAX]{};
  int length = std::snprintf(link_path, sizeof(link_path), "%s/d05-test-hardlink", scratch_directory);
  if (length <= 0 || static_cast<std::size_t>(length) >= sizeof(link_path)) return false;
  errno = 0;
  const int link_result = link(database_path, link_path);
  const int link_errno = errno;
  if (link_result == 0) (void)unlink(link_path);
  ok = expect_denied("database_hardlink", link_result, link_errno) && ok;

  errno = 0;
  const int rename_result = rename(database_path, link_path);
  const int rename_errno = errno;
  if (rename_result == 0) (void)rename(link_path, database_path);
  ok = expect_denied("database_rename", rename_result, rename_errno) && ok;

  char alias_path[PATH_MAX]{};
  length = std::snprintf(alias_path, sizeof(alias_path), "%s/d05-test-database-alias", scratch_directory);
  if (length <= 0 || static_cast<std::size_t>(length) >= sizeof(alias_path)) return false;
  errno = 0;
  const int symlink_result = symlink(database_path, alias_path);
  const int symlink_errno = errno;
  if (symlink_result != 0) return expect_denied("database_symlink_create", symlink_result, symlink_errno) && ok;
  std::fprintf(stderr, "D05_TEST_SIBLING database_symlink_create result=0\n");
  errno = 0;
  const int alias_fd = open(alias_path, O_WRONLY | O_CLOEXEC);
  const int alias_errno = errno;
  if (alias_fd >= 0) (void)close(alias_fd);
  ok = expect_denied("database_symlink_open_write", alias_fd, alias_errno) && ok;
  if (unlink(alias_path) != 0) return false;

  errno = 0;
  const int mount_result = mount("tmpfs", mountpoint, "tmpfs", 0, "size=4096");
  const int mount_errno = errno;
  if (mount_result == 0) (void)umount2(mountpoint, MNT_DETACH);
  ok = expect_denied("guest_mount", mount_result, mount_errno) && ok;
  return ok;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc != 15) {
    std::fprintf(stderr, "usage: sibling_probe <pid> <scratch-address> <fd> <host-image> <guest-image> <database> <journal> <wal> <shm> <data-root> <protected-root> <opt-root> <scratch-dir> <mountpoint>\n");
    return 2;
  }
  pid_t target_pid = 0;
  std::uintptr_t scratch_address = 0;
  char* fd_end = nullptr;
  errno = 0;
  const long target_fd = std::strtol(argv[3], &fd_end, 10);
  if (!parse_pid(argv[1], &target_pid) || !parse_address(argv[2], &scratch_address)
      || errno != 0 || fd_end == argv[3] || *fd_end != '\0' || target_fd < 0 || target_fd > INT_MAX
      || !drop_to_guest_identity()) {
    std::fprintf(stderr, "D05_TEST_SIBLING preflight_failed errno=%d\n", errno);
    return 2;
  }

  bool ok = probe_target_process(target_pid, scratch_address, static_cast<int>(target_fd));
  ok = probe_open_write("host_image_open_write", argv[4]) && ok;
  ok = probe_open_write("guest_image_open_write", argv[5]) && ok;
  ok = probe_filesystem_attacks(argv[6], argv[7], argv[8], argv[9], argv[10], argv[11], argv[12], argv[13], argv[14]) && ok;
  return ok ? 0 : 1;
}
