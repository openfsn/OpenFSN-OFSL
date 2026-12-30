// storage Core 声明：基于 crypto 模块 Botan 3 共享原语提供 AES-256-GCM 加密 KV 与 OFSLST2 容器。
// @aiep ofsl-storage-plan-0001-overview#feature/core-real
#ifndef OFSL_STORAGE_CORE_H
#define OFSL_STORAGE_CORE_H

#include <cstddef>
#include <cstdint>

#include "../ofstd/ofstd_storage.h"

namespace ofsl::storage {

class StorageCore final {
public:
  enum class Status : std::uint8_t {
    ok,
    invalid_argument,
    not_initialized,
    not_found,
    corrupt_blob,
    not_supported,
    resource_exhausted,
    io_error,
  };

  // WHY：字节存储须经 Runtime allocator 成对分配与释放，保持分配所有者一致。
  using Bytes = ofsl::ofstd::ByteStorage;

  StorageCore() = default;
  ~StorageCore() noexcept;
  StorageCore(const StorageCore&) = delete;
  StorageCore& operator=(const StorageCore&) = delete;

  Status create(const Bytes& payload);
  Status set(const Bytes& key, const Bytes& value);
  Status get(const Bytes& key, Bytes& value);
  Status remove(const Bytes& key);
  Status clear();
  Status exportSnapshot(Bytes& snapshot) const;
  Status importSnapshot(const Bytes& snapshot);

  // WHY：供 C ABI 锚点层安全清零临时明文口令与值缓冲，无需在锚点层直接引入 crypto 头文件。
  static void scrubBytes(Bytes& bytes) noexcept;

private:
  struct Entry final {
    Bytes key;
    Bytes sealed;
  };

  using Entries = ofsl::ofstd::ValueStorage<Entry>;

  static bool validateKey(const Bytes& key) noexcept;
  static bool keyLess(const Bytes& left, const Bytes& right) noexcept;
  static bool keysEqual(const Bytes& left, const Bytes& right) noexcept;
  static Entries::iterator findEntry(Entries& entries, const Bytes& key);
  static Entries::const_iterator findEntry(const Entries& entries, const Bytes& key);
  static Status sealValueWithKey(const Bytes& masterKey, const Bytes& key, const Bytes& value, Bytes& sealed);
  static Status openValueWithKey(const Bytes& masterKey, const Bytes& key, const Bytes& sealed, Bytes& value);
  static Status exportEntriesContainer(
      const Bytes& password,
      const Bytes& masterKey,
      const Entries& entries,
      Bytes& snapshot);
  static Status decodeContainerEntries(
      const Bytes& password,
      const Bytes& masterKey,
      const Bytes& snapshot,
      Entries& outEntries);

  Status persistEntriesIfEnabled(const Entries& candidateEntries) const;
  void wipeSecrets() noexcept;

  bool initialized_ = false;
  Bytes password_;
  Bytes masterKey_;
  Bytes persistencePath_;
  Entries store_;
};

std::int32_t ownerCleanup() noexcept;

}  // namespace ofsl::storage

#endif  // OFSL_STORAGE_CORE_H
