#pragma once

#if defined(__linux__)

#include "../../runtime/ofsn_linux_d05_activation_internal.hpp"
#include "d05_host_policy.hpp"

#include <cerrno>
#include <climits>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <cstdio>
#include <string>
#include <sys/stat.h>
#include <unistd.h>
#include <utility>

namespace ofsl::host::linux_d05 {

inline constexpr char kD05HostConfigFile[] = "ofsl-linux-d05-host.json";
inline constexpr char kD05PolicyConfigFile[] = "ofsl-linux-d05-policy.json";
inline constexpr std::uint64_t kMaximumPolicyConfigBytes = 1'048'576;

using ProtectedReadOpen = bool (*)(const char*, int*, const struct stat*) noexcept;

inline bool read_bounded_protected_fd(int descriptor, std::uint64_t maximumBytes,
                                      std::string& out) noexcept {
  if (descriptor < 0 || maximumBytes == 0 || maximumBytes > static_cast<std::uint64_t>(SIZE_MAX)) return false;
  struct stat before{};
  if (fstat(descriptor, &before) != 0 || !S_ISREG(before.st_mode) || before.st_size <= 0
      || static_cast<std::uint64_t>(before.st_size) > maximumBytes) return false;
  try {
    std::string bytes(static_cast<std::size_t>(before.st_size), '\0');
    std::size_t readBytes = 0;
    while (readBytes < bytes.size()) {
      const ssize_t count = pread(descriptor, bytes.data() + readBytes, bytes.size() - readBytes,
                                  static_cast<off_t>(readBytes));
      if (count < 0) {
        if (errno == EINTR) continue;
        return false;
      }
      if (count == 0) return false;
      readBytes += static_cast<std::size_t>(count);
    }
    char extra = 0;
    ssize_t extraBytes = 0;
    do { extraBytes = pread(descriptor, &extra, 1, before.st_size); } while (extraBytes < 0 && errno == EINTR);
    struct stat after{};
    if (extraBytes != 0 || fstat(descriptor, &after) != 0
        || before.st_dev != after.st_dev || before.st_ino != after.st_ino
        || before.st_size != after.st_size || before.st_mtim.tv_sec != after.st_mtim.tv_sec
        || before.st_mtim.tv_nsec != after.st_mtim.tv_nsec || before.st_ctim.tv_sec != after.st_ctim.tv_sec
        || before.st_ctim.tv_nsec != after.st_ctim.tv_nsec) return false;
    out.swap(bytes);
    return true;
  } catch (...) {
    return false;
  }
}

inline bool read_protected_sibling(const char* imagePath, const char* fileName,
                                   std::uint64_t maximumBytes, ProtectedReadOpen openRead,
                                   std::string& out) noexcept {
  if (imagePath == nullptr || fileName == nullptr || openRead == nullptr
      || fileName[0] == '\0' || std::strchr(fileName, '/') != nullptr) return false;
  char resolvedImage[PATH_MAX]{};
  if (realpath(imagePath, resolvedImage) == nullptr) return false;
  const char* slash = std::strrchr(resolvedImage, '/');
  if (slash == nullptr) return false;
  const std::size_t directoryLength = static_cast<std::size_t>(slash - resolvedImage) + 1;
  const std::size_t nameLength = std::strlen(fileName);
  if (directoryLength + nameLength >= sizeof(resolvedImage)) return false;
  char path[PATH_MAX]{};
  std::memcpy(path, resolvedImage, directoryLength);
  std::memcpy(path + directoryLength, fileName, nameLength + 1);
  int descriptor = -1;
  if (!openRead(path, &descriptor, nullptr)) return false;
  const bool read = read_bounded_protected_fd(descriptor, maximumBytes, out);
  (void)close(descriptor);
  return read;
}

struct ProtectedDeployment final {
  std::string activationConfig;
  ProtectedPolicy policy;
};

inline bool read_protected_deployment(const char* imagePath, ProtectedReadOpen openRead,
                                      ProtectedDeployment& out) noexcept {
  ProtectedDeployment result{};
  std::string policyBytes;
  if (!read_protected_sibling(imagePath, kD05HostConfigFile,
          ofsl::runtime::linux_d05::kMaximumActivationConfigBytes, openRead, result.activationConfig)
      || !read_protected_sibling(imagePath, kD05PolicyConfigFile,
          kMaximumPolicyConfigBytes, openRead, policyBytes)
      || !parse_protected_policy(policyBytes, result.policy)) return false;
  out = std::move(result);
  return true;
}

}  // namespace ofsl::host::linux_d05

#endif  // defined(__linux__)
