// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1c-biometrics-keystore
// Linux 不可导出硬件密钥库 PAL 后端辅助头：封装 /dev/tpmrm0 原始 TPM 2.0 帧、
// O_NOFOLLOW 安全原子文件 I/O、进程级缓存 libsecret 只读/建键 KEK 与 Botan AES-256-GCM 密封解封。
#ifndef OFSL_PAL_HARDWARE_KEYSTORE_LINUX_BACKEND_HPP
#define OFSL_PAL_HARDWARE_KEYSTORE_LINUX_BACKEND_HPP

#include "../hardware_keystore_pal.hpp"
#include "../hardware_keystore_meta_codec.hpp"
#include "../../../c_api/ofsn_hardware_keystore.h"
#include "../../../runtime/ofsn_exception_status.h"
#include "../../../runtime/ofsn_internal_sha256.hpp"
#include "../../../runtime/ofsn_l0_security.hpp"
#include "../../../runtime/ofsn_random.h"

#include <botan/aead.h>
#include <botan/mem_ops.h>
#include <botan/secmem.h>

#include <atomic>
#include <cerrno>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <mutex>
#include <string>
#include <vector>

#if defined(__linux__)
#include <dirent.h>
#include <dlfcn.h>
#include <fcntl.h>
#include <poll.h>
#include <sys/stat.h>
#include <unistd.h>

namespace ofsl::pal::hardware_keystore::linux_detail {

inline std::atomic<std::uint64_t>& tempSeq() noexcept {
  static std::atomic<std::uint64_t> seq{1U};
  return seq;
}

inline std::mutex& tpmDeviceMutex() noexcept {
  static std::mutex* const mu = new std::mutex();
  return *mu;
}

inline std::uint16_t loadBe16(const std::uint8_t* const p) noexcept {
  return static_cast<std::uint16_t>((static_cast<std::uint16_t>(p[0]) << 8U) | p[1]);
}

inline std::uint32_t loadBe32(const std::uint8_t* const p) noexcept {
  return (static_cast<std::uint32_t>(p[0]) << 24U) | (static_cast<std::uint32_t>(p[1]) << 16U)
      | (static_cast<std::uint32_t>(p[2]) << 8U) | static_cast<std::uint32_t>(p[3]);
}

inline void pushBe16(std::vector<std::uint8_t>& b, const std::uint16_t v) {
  b.push_back(static_cast<std::uint8_t>((v >> 8U) & 0xFFU));
  b.push_back(static_cast<std::uint8_t>(v & 0xFFU));
}

inline void pushBe32(std::vector<std::uint8_t>& b, const std::uint32_t v) {
  b.push_back(static_cast<std::uint8_t>((v >> 24U) & 0xFFU));
  b.push_back(static_cast<std::uint8_t>((v >> 16U) & 0xFFU));
  b.push_back(static_cast<std::uint8_t>((v >> 8U) & 0xFFU));
  b.push_back(static_cast<std::uint8_t>(v & 0xFFU));
}

inline void patchCmdSize(std::vector<std::uint8_t>& b) noexcept {
  const std::uint32_t sz = static_cast<std::uint32_t>(b.size());
  b[2] = static_cast<std::uint8_t>((sz >> 24U) & 0xFFU);
  b[3] = static_cast<std::uint8_t>((sz >> 16U) & 0xFFU);
  b[4] = static_cast<std::uint8_t>((sz >> 8U) & 0xFFU);
  b[5] = static_cast<std::uint8_t>(sz & 0xFFU);
}

inline void appendEmptyPwAuth(std::vector<std::uint8_t>& cmd) {
  pushBe32(cmd, 9U);
  pushBe32(cmd, 0x40000009U);
  pushBe16(cmd, 0U);
  cmd.push_back(0U);
  pushBe16(cmd, 0U);
}

inline bool waitFdReady(const int fd, const short events, const int timeoutMs) noexcept {
  struct pollfd pfd{fd, events, 0};
  while (true) {
    const int rc = poll(&pfd, 1, timeoutMs);
    if (rc < 0) { if (errno == EINTR) continue; return false; }
    return rc > 0 && (pfd.revents & events) != 0;
  }
}

inline int openLinuxTpmRw() noexcept {
  const int fd = open("/dev/tpmrm0", O_RDWR | O_CLOEXEC | O_NONBLOCK | O_NOFOLLOW);
  if (fd < 0) return -1;
  struct stat st{};
  if (fstat(fd, &st) != 0 || !S_ISCHR(st.st_mode)) { close(fd); return -1; }
  return fd;
}

inline bool submitTpmCmd(const int fd, const std::vector<std::uint8_t>& cmd, std::vector<std::uint8_t>& resp) {
  std::size_t off = 0U;
  while (off < cmd.size()) {
    if (!waitFdReady(fd, POLLOUT, 2000)) return false;
    const ssize_t n = write(fd, cmd.data() + off, cmd.size() - off);
    if (n < 0) { if (errno == EINTR || errno == EAGAIN || errno == EWOULDBLOCK) continue; return false; }
    if (n == 0) return false;
    off += static_cast<std::size_t>(n);
  }
  resp.assign(4096U, 0U);
  std::size_t total = 0U, expected = 10U;
  while (total < expected && total < resp.size()) {
    if (!waitFdReady(fd, POLLIN, 3000)) return false;
    const ssize_t n = read(fd, resp.data() + total, resp.size() - total);
    if (n < 0) { if (errno == EINTR || errno == EAGAIN || errno == EWOULDBLOCK) continue; return false; }
    if (n == 0) break;
    total += static_cast<std::size_t>(n);
    if (total >= 10U) {
      const std::uint32_t sz = loadBe32(resp.data() + 2U);
      if (sz < 10U || sz > resp.size()) return false;
      expected = sz;
    }
  }
  if (total < 10U || total < expected) return false;
  resp.resize(expected);
  return true;
}

inline void tpmFlushContext(const int fd, const std::uint32_t handle) {
  if (fd < 0 || handle == 0U) return;
  std::vector<std::uint8_t> cmd, resp;
  pushBe16(cmd, 0x8001U); pushBe32(cmd, 14U); pushBe32(cmd, 0x00000165U); pushBe32(cmd, handle);
  static_cast<void>(submitTpmCmd(fd, cmd, resp));
}

inline bool tpmCreateEccSrk(const int fd, std::uint32_t& outSrk) {
  outSrk = 0U;
  std::vector<std::uint8_t> cmd, resp;
  pushBe16(cmd, 0x8002U); pushBe32(cmd, 0U); pushBe32(cmd, 0x00000131U); pushBe32(cmd, 0x40000001U);
  appendEmptyPwAuth(cmd);
  pushBe16(cmd, 4U); pushBe16(cmd, 0U); pushBe16(cmd, 0U);
  pushBe16(cmd, 26U); pushBe16(cmd, 0x0023U); pushBe16(cmd, 0x000BU); pushBe32(cmd, 0x00030472U);
  pushBe16(cmd, 0U); pushBe16(cmd, 0x0006U); pushBe16(cmd, 128U); pushBe16(cmd, 0x0043U);
  pushBe16(cmd, 0x0010U); pushBe16(cmd, 0x0003U); pushBe16(cmd, 0x0010U);
  pushBe16(cmd, 0U); pushBe16(cmd, 0U); pushBe16(cmd, 0U); pushBe32(cmd, 0U);
  patchCmdSize(cmd);
  if (!submitTpmCmd(fd, cmd, resp) || resp.size() < 18U || loadBe16(resp.data()) != 0x8002U || loadBe32(resp.data() + 6U) != 0U) {
    return false;
  }
  outSrk = loadBe32(resp.data() + 10U);
  return outSrk != 0U;
}

inline bool extractEccP256SpkiFromTpmtPublic(const std::uint8_t* const pub, const std::size_t pubLen, std::string& outB64) {
  if (pub == nullptr || pubLen < 24U || loadBe16(pub) != 0x0023U) return false;
  std::size_t off = 8U;
  const std::uint16_t authPolLen = loadBe16(pub + off); off += 2U;
  if (off + authPolLen + 10U > pubLen) return false;
  off += authPolLen;
  if (loadBe16(pub + off) != 0x0010U) off += 6U; else off += 2U;
  if (off + 2U > pubLen) return false;
  if (loadBe16(pub + off) == 0x0018U) off += 4U; else off += 2U;
  if (off + 4U > pubLen || loadBe16(pub + off) != 0x0003U) return false;
  off += 2U;
  if (loadBe16(pub + off) != 0x0010U) off += 4U; else off += 2U;
  if (off + 2U > pubLen) return false;
  const std::uint16_t xLen = loadBe16(pub + off); off += 2U;
  if (xLen == 0U || xLen > 32U || off + xLen + 2U > pubLen) return false;
  std::uint8_t xy[64]{};
  std::memcpy(xy + (32U - xLen), pub + off, xLen); off += xLen;
  const std::uint16_t yLen = loadBe16(pub + off); off += 2U;
  if (yLen == 0U || yLen > 32U || off + yLen > pubLen) return false;
  std::memcpy(xy + 32U + (32U - yLen), pub + off, yLen);
  return detail::encodeEccP256XyToSpkiBase64(xy, outB64);
}

inline bool tpmCreateUnrestrictedEcdsaKey(std::vector<std::uint8_t>& outBlob, std::string& outSpkiB64) {
  outBlob.clear();
  std::lock_guard<std::mutex> lock(tpmDeviceMutex());
  const int fd = openLinuxTpmRw();
  if (fd < 0) return false;
  std::uint32_t srk = 0U;
  if (!tpmCreateEccSrk(fd, srk)) { close(fd); return false; }

  std::vector<std::uint8_t> cmd, resp;
  pushBe16(cmd, 0x8002U); pushBe32(cmd, 0U); pushBe32(cmd, 0x00000153U); pushBe32(cmd, srk);
  appendEmptyPwAuth(cmd);
  pushBe16(cmd, 4U); pushBe16(cmd, 0U); pushBe16(cmd, 0U);
  pushBe16(cmd, 24U); pushBe16(cmd, 0x0023U); pushBe16(cmd, 0x000BU); pushBe32(cmd, 0x00040472U);
  pushBe16(cmd, 0U); pushBe16(cmd, 0x0010U); pushBe16(cmd, 0x0018U); pushBe16(cmd, 0x000BU);
  pushBe16(cmd, 0x0003U); pushBe16(cmd, 0x0010U); pushBe16(cmd, 0U); pushBe16(cmd, 0U);
  pushBe16(cmd, 0U); pushBe32(cmd, 0U);
  patchCmdSize(cmd);

  const bool ok = submitTpmCmd(fd, cmd, resp);
  tpmFlushContext(fd, srk);
  close(fd);
  if (!ok || resp.size() < 20U || loadBe16(resp.data()) != 0x8002U || loadBe32(resp.data() + 6U) != 0U) return false;
  std::size_t off = 14U;
  const std::uint16_t privLen = loadBe16(resp.data() + off); off += 2U;
  if (privLen == 0U || off + privLen + 2U > resp.size()) return false;
  const std::uint8_t* const privPtr = resp.data() + off; off += privLen;
  const std::uint16_t pubLen = loadBe16(resp.data() + off); off += 2U;
  if (pubLen == 0U || off + pubLen > resp.size()) return false;
  const std::uint8_t* const pubPtr = resp.data() + off;
  if (!extractEccP256SpkiFromTpmtPublic(pubPtr, pubLen, outSpkiB64)) return false;

  outBlob.insert(outBlob.end(), {'O', 'F', 'T', '2'});
  pushBe16(outBlob, privLen);
  outBlob.insert(outBlob.end(), privPtr, privPtr + privLen);
  pushBe16(outBlob, pubLen);
  outBlob.insert(outBlob.end(), pubPtr, pubPtr + pubLen);
  return true;
}

inline bool tpmSignWithSealedBlob(
    const std::vector<std::uint8_t>& blob,
    const std::uint8_t digest[32],
    std::uint8_t* const outDer,
    const std::size_t outCap,
    std::size_t* const outLen) {
  if (blob.size() < 10U || std::memcmp(blob.data(), "OFT2", 4U) != 0) return false;
  std::size_t off = 4U;
  const std::uint16_t privLen = loadBe16(blob.data() + off); off += 2U;
  if (off + privLen + 2U > blob.size()) return false;
  const std::uint8_t* const privPtr = blob.data() + off; off += privLen;
  const std::uint16_t pubLen = loadBe16(blob.data() + off); off += 2U;
  if (off + pubLen != blob.size()) return false;
  const std::uint8_t* const pubPtr = blob.data() + off;

  std::lock_guard<std::mutex> lock(tpmDeviceMutex());
  const int fd = openLinuxTpmRw();
  if (fd < 0) return false;
  std::uint32_t srk = 0U, keyHandle = 0U;
  bool signedOk = false;
  do {
    if (!tpmCreateEccSrk(fd, srk)) break;
    std::vector<std::uint8_t> loadCmd, signCmd, resp;
    pushBe16(loadCmd, 0x8002U); pushBe32(loadCmd, 0U); pushBe32(loadCmd, 0x00000157U); pushBe32(loadCmd, srk);
    appendEmptyPwAuth(loadCmd);
    pushBe16(loadCmd, privLen); loadCmd.insert(loadCmd.end(), privPtr, privPtr + privLen);
    pushBe16(loadCmd, pubLen); loadCmd.insert(loadCmd.end(), pubPtr, pubPtr + pubLen);
    patchCmdSize(loadCmd);
    if (!submitTpmCmd(fd, loadCmd, resp) || resp.size() < 18U || loadBe16(resp.data()) != 0x8002U || loadBe32(resp.data() + 6U) != 0U) break;
    keyHandle = loadBe32(resp.data() + 10U);
    if (keyHandle == 0U) break;

    pushBe16(signCmd, 0x8002U); pushBe32(signCmd, 0U); pushBe32(signCmd, 0x0000015DU); pushBe32(signCmd, keyHandle);
    appendEmptyPwAuth(signCmd);
    pushBe16(signCmd, 32U); signCmd.insert(signCmd.end(), digest, digest + 32U);
    pushBe16(signCmd, 0x0010U); pushBe16(signCmd, 0x8024U); pushBe32(signCmd, 0x40000007U); pushBe16(signCmd, 0U);
    patchCmdSize(signCmd);
    if (!submitTpmCmd(fd, signCmd, resp) || resp.size() < 24U || loadBe16(resp.data()) != 0x8002U || loadBe32(resp.data() + 6U) != 0U) break;
    std::size_t roff = 14U;
    if (roff + 6U > resp.size() || loadBe16(resp.data() + roff) != 0x0018U) break;
    roff += 4U;
    const std::uint16_t rLen = loadBe16(resp.data() + roff); roff += 2U;
    if (rLen == 0U || rLen > 32U || roff + rLen + 2U > resp.size()) break;
    std::uint8_t p1363[64]{};
    std::memcpy(p1363 + (32U - rLen), resp.data() + roff, rLen); roff += rLen;
    const std::uint16_t sLen = loadBe16(resp.data() + roff); roff += 2U;
    if (sLen == 0U || sLen > 32U || roff + sLen > resp.size()) break;
    std::memcpy(p1363 + 32U + (32U - sLen), resp.data() + roff, sLen);
    signedOk = detail::encodeP1363ToAsn1Der(p1363, outDer, outCap, outLen);
    ofsl::runtime::l0::secure_zero(p1363, sizeof(p1363));
  } while (false);

  if (keyHandle != 0U) tpmFlushContext(fd, keyHandle);
  if (srk != 0U) tpmFlushContext(fd, srk);
  close(fd);
  return signedOk;
}

inline bool isSafeLinuxAbsPath(const std::string& p) noexcept {
  if (p.empty() || p[0] != '/') return false;
  std::size_t i = 1U;
  while (i <= p.size()) {
    std::size_t next = i;
    while (next < p.size() && p[next] != '/') {
      const unsigned char c = static_cast<unsigned char>(p[next]);
      if (c < 0x20U || c == 0x7FU) return false;
      ++next;
    }
    if ((next - i) == 2U && p[i] == '.' && p[i + 1U] == '.') return false;
    i = next + 1U;
  }
  return true;
}

inline bool isSafeSingleFileName(const std::string& name) noexcept {
  if (name.empty() || name.size() > 240U || name == "." || name == "..") return false;
  for (const char c : name) {
    const unsigned char u = static_cast<unsigned char>(c);
    if (u < 0x20U || u == 0x7FU || c == '/' || c == '\\') return false;
  }
  return name.find("..") == std::string::npos;
}

inline std::string generateLinuxGenTag() {
  std::uint8_t rnd[8]{};
  if (ofsn_random_fill(rnd, sizeof(rnd)) != OFSN_OK) {
    const std::uint64_t fallback = (static_cast<std::uint64_t>(getpid()) << 32U)
        ^ tempSeq().fetch_add(1U, std::memory_order_relaxed);
    std::memcpy(rnd, &fallback, sizeof(rnd));
  }
  static constexpr char kHex[] = "0123456789abcdef";
  std::string out(16U, '0');
  for (std::size_t i = 0U; i < 8U; ++i) {
    out[i * 2U] = kHex[(rnd[i] >> 4U) & 0x0FU];
    out[i * 2U + 1U] = kHex[rnd[i] & 0x0FU];
  }
  return out;
}

inline std::string resolveLinuxBlobPath(
    const std::string& dir, const std::string& base, const detail::PersistedMetaRecord& pm) {
  if (isSafeSingleFileName(pm.providerKeyName)) return dir + "/" + pm.providerKeyName;
  return (pm.meta.providerKind == static_cast<std::int32_t>(PalKeyProviderKind::LINUX_TPM2_CHARDEV))
      ? (base + ".tpm2.bin") : (base + ".key.bin");
}

inline bool ensureLinuxDir(const std::string& dir) {
  for (std::size_t i = 1U; i <= dir.size(); ++i) {
    if (i == dir.size() || dir[i] == '/') {
      const std::string cur = dir.substr(0U, i);
      struct stat st{};
      if (lstat(cur.c_str(), &st) == 0) {
        if (S_ISLNK(st.st_mode) || !S_ISDIR(st.st_mode)) return false;
      } else if (mkdir(cur.c_str(), 0700) != 0 && errno != EEXIST) {
        return false;
      }
    }
  }
  return true;
}

inline bool resolveLinuxStorageDir(std::string& outDir) {
  outDir.clear();
  auto tryPath = [&](std::string p) -> bool {
    while (p.size() > 1U && p.back() == '/') p.pop_back();
    if (!isSafeLinuxAbsPath(p) || !ensureLinuxDir(p)) return false;
    outDir = std::move(p);
    return true;
  };
  if (const char* const custom = std::getenv("OFSL_HARDWARE_KEYSTORE_DIR"); custom != nullptr && custom[0] != '\0') {
    return tryPath(custom);
  }
  if (const char* const xdg = std::getenv("XDG_DATA_HOME"); xdg != nullptr && xdg[0] != '\0') {
    return tryPath(std::string(xdg) + "/openfsn/ofsl/hardware_keystore");
  }
  if (const char* const home = std::getenv("HOME"); home != nullptr && home[0] != '\0') {
    return tryPath(std::string(home) + "/.local/share/openfsn/ofsl/hardware_keystore");
  }
  return false;
}

inline bool readFileNoFollow(const std::string& path, std::vector<std::uint8_t>& out, const std::size_t maxBytes) {
  out.clear();
  const int fd = open(path.c_str(), O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
  if (fd < 0) return false;
  struct stat st{};
  if (fstat(fd, &st) != 0 || !S_ISREG(st.st_mode) || st.st_size <= 0
      || static_cast<std::uint64_t>(st.st_size) > maxBytes) {
    close(fd);
    return false;
  }
  out.resize(static_cast<std::size_t>(st.st_size));
  std::size_t off = 0U;
  while (off < out.size()) {
    const ssize_t n = read(fd, out.data() + off, out.size() - off);
    if (n < 0) { if (errno == EINTR) continue; close(fd); out.clear(); return false; }
    if (n == 0) break;
    off += static_cast<std::size_t>(n);
  }
  close(fd);
  return off == out.size();
}

inline bool writeFileAtomicLinux(const std::string& path, const std::uint8_t* const data, const std::size_t len) {
  const std::string tmp = path + ".tmp." + std::to_string(static_cast<long>(getpid()))
      + "." + std::to_string(tempSeq().fetch_add(1U, std::memory_order_relaxed));
  const int fd = open(tmp.c_str(), O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC | O_NOFOLLOW, 0600);
  if (fd < 0) return false;
  std::size_t off = 0U;
  while (off < len) {
    const ssize_t n = write(fd, data + off, len - off);
    if (n < 0) { if (errno == EINTR) continue; close(fd); unlink(tmp.c_str()); return false; }
    off += static_cast<std::size_t>(n);
  }
  static_cast<void>(fsync(fd));
  close(fd);
  if (rename(tmp.c_str(), path.c_str()) != 0) { unlink(tmp.c_str()); return false; }
  return true;
}

struct LibsecretAttr final { const char* name; int type; };
struct LibsecretSchema final { const char* name; int flags; LibsecretAttr attrs[32]; };

struct LibsecretApi final {
  using LookupFn = char* (*)(const LibsecretSchema*, void*, void**, ...);
  using StoreFn = int (*)(const LibsecretSchema*, const char*, const char*, const char*, void*, void**, ...);
  using FreeFn = void (*)(char*);
  using GErrorFreeFn = void (*)(void*);

  std::mutex initMutex;
  bool initialized = false;
  void* handle = nullptr;
  LookupFn lookup = nullptr;
  StoreFn store = nullptr;
  FreeFn freeSecret = nullptr;
  GErrorFreeFn gErrorFree = nullptr;

  // 进程级单次 dlopen 并缓存符号指针，避免反复 dlopen/dlclose 触发 GLib 类型系统风险。
  void ensureLoaded() noexcept {
    std::lock_guard<std::mutex> lock(initMutex);
    if (initialized) return;
    initialized = true;
    handle = dlopen("libsecret-1.so.0", RTLD_LAZY | RTLD_LOCAL);
    if (handle == nullptr) return;
    lookup = reinterpret_cast<LookupFn>(dlsym(handle, "secret_password_lookup_sync"));
    store = reinterpret_cast<StoreFn>(dlsym(handle, "secret_password_store_sync"));
    freeSecret = reinterpret_cast<FreeFn>(dlsym(handle, "secret_password_free"));
    gErrorFree = reinterpret_cast<GErrorFreeFn>(dlsym(handle, "g_error_free"));
    if (gErrorFree == nullptr) {
      gErrorFree = reinterpret_cast<GErrorFreeFn>(dlsym(RTLD_DEFAULT, "g_error_free"));
    }
  }

  bool ready() const noexcept { return lookup != nullptr && store != nullptr && freeSecret != nullptr; }
  void freeGError(void*& err) const noexcept {
    if (err != nullptr) { if (gErrorFree != nullptr) gErrorFree(err); err = nullptr; }
  }
};

inline LibsecretApi& libsecretApi() noexcept {
  static LibsecretApi* const inst = new LibsecretApi();
  inst->ensureLoaded();
  return *inst;
}

inline const LibsecretSchema& libsecretKekSchema() noexcept {
  static const LibsecretSchema kSchema{
      "org.openfsn.ofsl.HardwareKeystoreKek", 0, {{"service", 0}, {"scope", 0}, {nullptr, 0}}};
  return kSchema;
}

inline void computeStorageScopeHash(const std::string& storageDir, char outHex65[65]) noexcept {
  ofsl::runtime::InternalSha256 dsha;
  dsha.update(reinterpret_cast<const std::uint8_t*>(storageDir.data()), storageDir.size());
  dsha.finalHex(outHex65);
}

inline bool decodeHexKek32(const char* const hex, std::uint8_t outKek[32]) noexcept {
  if (hex == nullptr || std::strlen(hex) != 64U) return false;
  auto nib = [](char c) noexcept -> int {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
  };
  for (std::size_t i = 0U; i < 32U; ++i) {
    const int hi = nib(hex[i * 2U]), lo = nib(hex[i * 2U + 1U]);
    if (hi < 0 || lo < 0) return false;
    outKek[i] = static_cast<std::uint8_t>((hi << 4) | lo);
  }
  return true;
}

// 严格只读查询 libsecret KEK（unseal 路径专用，严禁在查询未命中时创建或覆写新 KEK）。
inline bool lookupLibsecretKekReadOnly(const std::string& storageDir, std::uint8_t outKek[32]) noexcept {
  LibsecretApi& api = libsecretApi();
  if (!api.ready()) return false;
  char dirHash[65]{};
  computeStorageScopeHash(storageDir, dirHash);
  void* gerr = nullptr;
  char* const existing = api.lookup(
      &libsecretKekSchema(), nullptr, &gerr, "service", "openfsn-ofsl-hwks", "scope", dirHash, nullptr);
  api.freeGError(gerr);
  if (existing == nullptr) return false;
  const bool ok = decodeHexKek32(existing, outKek);
  ofsl::runtime::l0::secure_zero(existing, std::strlen(existing));
  api.freeSecret(existing);
  return ok;
}

// 仅在 seal 路径允许：查无 KEK 且无错误时生成随机 KEK 写入 libsecret。
inline bool resolveOrCreateLibsecretKek(const std::string& storageDir, std::uint8_t outKek[32]) noexcept {
  LibsecretApi& api = libsecretApi();
  if (!api.ready()) return false;
  char dirHash[65]{};
  computeStorageScopeHash(storageDir, dirHash);
  void* gerr = nullptr;
  char* const existing = api.lookup(
      &libsecretKekSchema(), nullptr, &gerr, "service", "openfsn-ofsl-hwks", "scope", dirHash, nullptr);
  if (existing != nullptr) {
    api.freeGError(gerr);
    const bool ok = decodeHexKek32(existing, outKek);
    ofsl::runtime::l0::secure_zero(existing, std::strlen(existing));
    api.freeSecret(existing);
    return ok;
  }
  const bool hadLookupErr = (gerr != nullptr);
  api.freeGError(gerr);
  if (hadLookupErr || ofsn_random_fill(outKek, 32ULL) != OFSN_OK) return false;

  static constexpr char kHex[] = "0123456789abcdef";
  char kekHex[65]{};
  for (std::size_t i = 0U; i < 32U; ++i) {
    kekHex[i * 2U] = kHex[(outKek[i] >> 4U) & 0x0FU];
    kekHex[i * 2U + 1U] = kHex[outKek[i] & 0x0FU];
  }
  void* serr = nullptr;
  const int stored = api.store(
      &libsecretKekSchema(), "default", "OpenFSN OFSL Hardware Keystore KEK", kekHex, nullptr, &serr,
      "service", "openfsn-ofsl-hwks", "scope", dirHash, nullptr);
  ofsl::runtime::l0::secure_zero(kekHex, sizeof(kekHex));
  const bool ok = (stored != 0 && serr == nullptr);
  api.freeGError(serr);
  if (!ok) ofsl::runtime::l0::secure_zero(outKek, 32U);
  return ok;
}

inline void deriveMachineKek(const std::string& storageDir, std::uint8_t outKek[32]) {
  std::vector<std::uint8_t> mid;
  if (!readFileNoFollow("/etc/machine-id", mid, 256U)) {
    static_cast<void>(readFileNoFollow("/var/lib/dbus/machine-id", mid, 256U));
  }
  static constexpr char kSalt[] = "ofsl-linux-hwks-machine-kek-v1";
  const std::uint32_t uid = static_cast<std::uint32_t>(getuid());
  ofsl::runtime::InternalSha256 sha;
  sha.update(reinterpret_cast<const std::uint8_t*>(kSalt), sizeof(kSalt));
  sha.update(reinterpret_cast<const std::uint8_t*>(&uid), sizeof(uid));
  sha.update(reinterpret_cast<const std::uint8_t*>(storageDir.data()), storageDir.size());
  if (!mid.empty()) sha.update(mid.data(), mid.size());
  sha.final(outKek);
}

inline bool hasLinuxAliasConflict(
    const std::string& dir, const std::string& aliasTag16,
    const char* const alias, const std::size_t aliasLen,
    const char* const principalId, const std::size_t principalLen) {
  DIR* const dp = opendir(dir.c_str());
  if (dp == nullptr) return false;
  const std::string prefix = "a-" + aliasTag16 + "-";
  const std::string suffix = ".meta.json";
  bool conflict = false;
  while (struct dirent* const ent = readdir(dp)) {
    const std::string name(ent->d_name);
    if (name.size() <= prefix.size() + suffix.size()
        || name.compare(0U, prefix.size(), prefix) != 0
        || name.compare(name.size() - suffix.size(), suffix.size(), suffix) != 0) continue;
    std::vector<std::uint8_t> raw;
    detail::PersistedMetaRecord pm{};
    if (!readFileNoFollow(dir + "/" + name, raw, 16'384U) || !detail::parsePersistedMeta(raw, pm)) continue;
    const bool sameA = (std::strlen(pm.meta.alias) == aliasLen) && ofsl::runtime::l0::ct_equal(pm.meta.alias, alias, aliasLen);
    const bool sameP = (std::strlen(pm.meta.principalId) == principalLen)
        && ofsl::runtime::l0::ct_equal(pm.meta.principalId, principalId, principalLen);
    if (sameA && !sameP) { conflict = true; break; }
  }
  closedir(dp);
  return conflict;
}

inline bool sealPkcs8WithAead(
    const std::string& dir, const std::string& keyId, const std::string& blobPath,
    const std::uint8_t* const pkcs8, const std::size_t pkcs8Len, bool& outLibsecretUsed) {
  std::uint8_t kek[32]{};
  outLibsecretUsed = resolveOrCreateLibsecretKek(dir, kek);
  if (!outLibsecretUsed) deriveMachineKek(dir, kek);
  bool ok = false;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    std::uint8_t iv[12]{};
    if (ofsn_random_fill(iv, sizeof(iv)) != OFSN_OK) return;
    auto enc = Botan::AEAD_Mode::create("AES-256/GCM", Botan::Cipher_Dir::Encryption);
    if (!enc) return;
    enc->set_key(kek, sizeof(kek));
    enc->set_associated_data(reinterpret_cast<const std::uint8_t*>(keyId.data()), keyId.size());
    enc->start(iv, sizeof(iv));
    Botan::secure_vector<std::uint8_t> buf(pkcs8, pkcs8 + pkcs8Len);
    enc->finish(buf);
    std::vector<std::uint8_t> out{'O', 'F', 'A', '1'};
    out.insert(out.end(), iv, iv + sizeof(iv));
    out.insert(out.end(), buf.begin(), buf.end());
    ok = writeFileAtomicLinux(blobPath, out.data(), out.size());
  });
  ofsl::runtime::l0::secure_zero(kek, sizeof(kek));
  return exSt == OFSN_OK && ok;
}

// 严格按持久化 providerKind 路由解封 KEK，绝不在 unseal 路径写入或覆写 libsecret KEK。
inline bool unsealPkcs8WithAead(
    const std::string& dir, const std::string& keyId, const std::string& blobPath,
    const std::int32_t providerKind, Botan::secure_vector<std::uint8_t>& outPkcs8) {
  outPkcs8.clear();
  std::vector<std::uint8_t> fileData;
  if (!readFileNoFollow(blobPath, fileData, 65'536U) || fileData.size() < 32U || std::memcmp(fileData.data(), "OFA1", 4U) != 0) {
    return false;
  }
  std::uint8_t kek[32]{};
  if (providerKind == static_cast<std::int32_t>(PalKeyProviderKind::LINUX_LIBSECRET_AEAD)) {
    if (!lookupLibsecretKekReadOnly(dir, kek)) return false;
  } else if (providerKind == static_cast<std::int32_t>(PalKeyProviderKind::LINUX_MACHINE_AEAD)) {
    deriveMachineKek(dir, kek);
  } else {
    return false;
  }
  bool ok = false;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    auto dec = Botan::AEAD_Mode::create("AES-256/GCM", Botan::Cipher_Dir::Decryption);
    if (!dec) return;
    dec->set_key(kek, sizeof(kek));
    dec->set_associated_data(reinterpret_cast<const std::uint8_t*>(keyId.data()), keyId.size());
    dec->start(fileData.data() + 4U, 12U);
    outPkcs8.assign(fileData.begin() + 16U, fileData.end());
    dec->finish(outPkcs8);
    ok = !outPkcs8.empty();
  });
  ofsl::runtime::l0::secure_zero(kek, sizeof(kek));
  if (exSt != OFSN_OK || !ok) {
    if (!outPkcs8.empty()) Botan::secure_scrub_memory(outPkcs8.data(), outPkcs8.size());
    outPkcs8.clear();
    return false;
  }
  return true;
}

}  // namespace ofsl::pal::hardware_keystore::linux_detail

#endif  // defined(__linux__)
#endif  // OFSL_PAL_HARDWARE_KEYSTORE_LINUX_BACKEND_HPP
