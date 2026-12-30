#pragma once

#include <array>
#include <cerrno>
#include <cstddef>
#include <cstdint>
#include <linux/audit.h>
#include <linux/filter.h>
#include <linux/seccomp.h>
#include <sys/prctl.h>
#include <sys/syscall.h>
#include <unistd.h>

namespace ofsl::host::linux_d05 {

inline constexpr std::uint32_t kX32SyscallBit = 0x40000000U;

inline bool install_guest_filter() noexcept {
  std::array<sock_filter, 64> code{};
  std::size_t length = 0;
  const auto stmt = [&code, &length](std::uint16_t operation, std::uint32_t value) noexcept {
    code[length++] = sock_filter{operation, 0, 0, value};
  };
  const auto jump = [&code, &length](std::uint16_t operation, std::uint32_t value,
                                     std::uint8_t yes, std::uint8_t no) noexcept {
    code[length++] = sock_filter{operation, yes, no, value};
  };
  const auto deny = [&stmt, &jump](std::uint32_t syscall_number) noexcept {
    jump(BPF_JMP | BPF_JEQ | BPF_K, syscall_number, 0, 1);
    stmt(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | static_cast<std::uint32_t>(EPERM));
  };

  stmt(BPF_LD | BPF_W | BPF_ABS, static_cast<std::uint32_t>(offsetof(seccomp_data, arch)));
  jump(BPF_JMP | BPF_JEQ | BPF_K, AUDIT_ARCH_X86_64, 1, 0);
  stmt(BPF_RET | BPF_K, SECCOMP_RET_KILL_PROCESS);
  stmt(BPF_LD | BPF_W | BPF_ABS, static_cast<std::uint32_t>(offsetof(seccomp_data, nr)));
  // AUDIT_ARCH_X86_64也覆盖x32；拒绝兼容ABI，避免其syscall编号穿过精确拒绝表。
  jump(BPF_JMP | BPF_JSET | BPF_K, kX32SyscallBit, 0, 1);
  stmt(BPF_RET | BPF_K, SECCOMP_RET_KILL_PROCESS);

#ifdef SYS_execve
  deny(SYS_execve);
#endif
#ifdef SYS_execveat
  deny(SYS_execveat);
#endif
#ifdef SYS_ptrace
  deny(SYS_ptrace);
#endif
#ifdef SYS_process_vm_readv
  deny(SYS_process_vm_readv);
#endif
#ifdef SYS_process_vm_writev
  deny(SYS_process_vm_writev);
#endif
#ifdef SYS_pidfd_getfd
  deny(SYS_pidfd_getfd);
#endif
#ifdef SYS_unshare
  deny(SYS_unshare);
#endif
#ifdef SYS_setns
  deny(SYS_setns);
#endif
#ifdef SYS_clone3
  deny(SYS_clone3);
#endif
#ifdef SYS_fork
  deny(SYS_fork);
#endif
#ifdef SYS_vfork
  deny(SYS_vfork);
#endif

  // Bootstrap 不创建线程或子进程，封闭所有 clone 形式以维持单进程 READY 阶段。
#ifdef SYS_clone
  deny(SYS_clone);
#endif

#ifdef SYS_prctl
  jump(BPF_JMP | BPF_JEQ | BPF_K, SYS_prctl, 0, 9);
  stmt(BPF_LD | BPF_W | BPF_ABS, static_cast<std::uint32_t>(offsetof(seccomp_data, args[0])));
  jump(BPF_JMP | BPF_JEQ | BPF_K, PR_SET_PTRACER, 0, 1);
  stmt(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | static_cast<std::uint32_t>(EPERM));
  jump(BPF_JMP | BPF_JEQ | BPF_K, PR_SET_DUMPABLE, 0, 3);
  stmt(BPF_LD | BPF_W | BPF_ABS, static_cast<std::uint32_t>(offsetof(seccomp_data, args[1])));
  jump(BPF_JMP | BPF_JEQ | BPF_K, 0, 1, 0);
  stmt(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | static_cast<std::uint32_t>(EPERM));
  jump(BPF_JMP | BPF_JEQ | BPF_K, PR_SET_PDEATHSIG, 0, 1);
  stmt(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | static_cast<std::uint32_t>(EPERM));
#endif

  stmt(BPF_RET | BPF_K, SECCOMP_RET_ALLOW);
  const sock_fprog program{static_cast<unsigned short>(length), code.data()};
  const long result = syscall(SYS_seccomp, SECCOMP_SET_MODE_FILTER, SECCOMP_FILTER_FLAG_TSYNC, &program);
  return result == 0;
}

}  // namespace ofsl::host::linux_d05
