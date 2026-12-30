#pragma once

#include <cstddef>
#include <cctype>
#include <cstdio>
#include <cstdint>
#include <fcntl.h>
#include <linux/capability.h>
#include <sys/fsuid.h>
#include <sys/prctl.h>
#include <sys/syscall.h>
#include <sys/types.h>
#include <unistd.h>

namespace ofsl::host::linux_d05 {

inline constexpr uid_t kHostUid = 61010;
inline constexpr gid_t kHostGid = 61010;
inline constexpr uid_t kGuestUid = 61011;
inline constexpr gid_t kGuestGid = 61011;
inline constexpr std::uint32_t kCapabilityMask = (1U << CAP_SETGID) | (1U << CAP_SETUID);

inline bool identity_map_is_initial(const char* path) noexcept {
  const int fd = open(path, O_RDONLY | O_CLOEXEC);
  if (fd < 0) return false;
  char contents[160]{};
  const ssize_t bytes = read(fd, contents, sizeof(contents) - 1);
  (void)close(fd);
  if (bytes <= 0 || static_cast<std::size_t>(bytes) >= sizeof(contents) - 1) return false;
  unsigned long long inside = 0;
  unsigned long long outside = 0;
  unsigned long long length = 0;
  int consumed = 0;
  if (std::sscanf(contents, "%llu %llu %llu %n", &inside, &outside, &length, &consumed) != 3) return false;
  for (int index = consumed; index < bytes; ++index) {
    if (!std::isspace(static_cast<unsigned char>(contents[index]))) return false;
  }
  return inside == 0 && outside == 0 && length == 4294967295ULL;
}

inline bool capabilities_match(bool entry_context) noexcept {
  __user_cap_header_struct header{_LINUX_CAPABILITY_VERSION_3, 0};
  __user_cap_data_struct data[2]{};
  if (syscall(SYS_capget, &header, data) != 0) return false;
  const std::uint32_t expected = entry_context ? kCapabilityMask : 0;
  if (data[0].inheritable != expected || data[0].permitted != expected || data[0].effective != expected
      || data[1].inheritable != 0 || data[1].permitted != 0 || data[1].effective != 0) return false;
  for (int capability = 0; capability <= CAP_LAST_CAP; ++capability) {
    const int expected_bounding = capability == CAP_SETUID || capability == CAP_SETGID ? 1 : 0;
    if (prctl(PR_CAPBSET_READ, capability, 0, 0, 0) != expected_bounding) return false;
    const int ambient = prctl(PR_CAP_AMBIENT, PR_CAP_AMBIENT_IS_SET, capability, 0, 0);
    if (ambient < 0 || ambient != (entry_context && expected_bounding != 0 ? 1 : 0)) return false;
  }
  return true;
}

inline bool check_identity(uid_t expected_uid, gid_t expected_gid, bool entry_context,
                           bool allow_host_primary_group = false,
                           bool* out_has_host_primary_group = nullptr) noexcept {
  if (out_has_host_primary_group != nullptr) *out_has_host_primary_group = false;
  uid_t real_uid = 0;
  uid_t effective_uid = 0;
  uid_t saved_uid = 0;
  gid_t real_gid = 0;
  gid_t effective_gid = 0;
  gid_t saved_gid = 0;
  if (getresuid(&real_uid, &effective_uid, &saved_uid) != 0
      || getresgid(&real_gid, &effective_gid, &saved_gid) != 0) return false;
  const int supplementary_group_count = getgroups(0, nullptr);
  if (supplementary_group_count < 0) return false;
  bool has_host_primary_group = false;
  if (supplementary_group_count != 0) {
    gid_t supplementary_group = 0;
    if (!allow_host_primary_group || !entry_context || expected_uid != kHostUid || expected_gid != kHostGid
        || supplementary_group_count != 1 || getgroups(1, &supplementary_group) != 1
        || supplementary_group != kHostGid) return false;
    has_host_primary_group = true;
  }
  if (real_uid != expected_uid || effective_uid != expected_uid || saved_uid != expected_uid
      || setfsuid(static_cast<uid_t>(-1)) != expected_uid
      || real_gid != expected_gid || effective_gid != expected_gid || saved_gid != expected_gid
      || setfsgid(static_cast<gid_t>(-1)) != expected_gid) return false;
  if (!capabilities_match(entry_context) || prctl(PR_GET_NO_NEW_PRIVS, 0, 0, 0, 0) != 1) return false;
  if (!identity_map_is_initial("/proc/self/uid_map") || !identity_map_is_initial("/proc/self/gid_map")) return false;
  if (out_has_host_primary_group != nullptr) *out_has_host_primary_group = has_host_primary_group;
  return true;
}

}  // namespace ofsl::host::linux_d05
