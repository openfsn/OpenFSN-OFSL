// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-provider
// 受控 Linux D05 test-only 探针：直接经同一 ofsl_database_native_objects 核验运行时 SQLite VFS 名称、
// 原版 SOCI nocreate=true 缺库零创建，以及公开 ofsn_host_authority_bind_v1 维持 NOT_SUPPORTED (-5)。
#include "cpp/core/database/database_internal.h"
#include "cpp/runtime/ofsn_authority.h"

#include <array>
#include <cerrno>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <string>
#include <sys/stat.h>

namespace {

bool path_absent(const std::string& path) noexcept {
  struct stat status{};
  errno = 0;
  return lstat(path.c_str(), &status) != 0 && errno == ENOENT;
}

bool database_and_sidecars_absent(const std::string& path) noexcept {
  return path_absent(path)
      && path_absent(path + "-journal")
      && path_absent(path + "-wal")
      && path_absent(path + "-shm");
}

}  // namespace

int main(int argc, char** argv) {
  if (argc != 3) {
    std::fprintf(stderr, "usage: vfs_nocreate_probe <existing-db> <missing-db>\n");
    return 2;
  }
  const std::string existing_path = argv[1];
  const std::string missing_path = argv[2];
  if (existing_path.empty() || existing_path[0] != '/'
      || missing_path.empty() || missing_path[0] != '/') {
    std::fprintf(stderr, "D05_VFS_NOCREATE_PROBE error=invalid_path\n");
    return 2;
  }

  // 1. 公开生产 Bind 必须继续返回 OFSN_ERR_NOT_SUPPORTED (-5)。
  std::array<std::uint8_t, OFSN_AUTHORITY_TOKEN_BYTES> authority_token{};
  std::uint64_t authority_length = 0;
  const ofsn_status_t bind_status = ofsn_host_authority_bind_v1(
      authority_token.data(), authority_token.size(), &authority_length);
  if (bind_status != OFSN_ERR_NOT_SUPPORTED) {
    std::fprintf(stderr, "D05_VFS_NOCREATE_PROBE error=unexpected_bind_status bind_status=%d\n",
        static_cast<int>(bind_status));
    return 1;
  }

  const sqlite3_vfs* default_vfs = sqlite3_vfs_find(nullptr);
  const char* default_vfs_name = (default_vfs != nullptr && default_vfs->zName != nullptr)
      ? default_vfs->zName : "";
  if (std::strcmp(default_vfs_name, "unix") != 0) {
    std::fprintf(stderr, "D05_VFS_NOCREATE_PROBE error=unexpected_default_vfs default_vfs=%s\n",
        default_vfs_name);
    return 1;
  }

  const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(30);

  // 2. 通过原版 SOCI + 仓内 SQLite 打开预置主库，从同一 sqlite3* 读回运行时 VFS 名称与 schema version。
  std::string runtime_vfs_name;
  std::int64_t schema_version = -1;
  {
    ofsl::database::NativeMapping trusted{};
    trusted.backend = ofsl::runtime::DatabaseBackendKind::Sqlite;
    trusted.path.assign(existing_path.data(), existing_path.size());
    ofsn_database_session_t session{};
    session.backend = ofsl::runtime::DatabaseBackendKind::Sqlite;
    session.writable = false;
    const ofsn_status_t opened = ofsl::database::openNativeDatabase(trusted, session, deadline);
    if (opened != OFSN_OK || session.db == nullptr || !session.connection) {
      std::fprintf(stderr, "D05_VFS_NOCREATE_PROBE error=open_existing_failed status=%d\n",
          static_cast<int>(opened));
      return 1;
    }
    char* vfs_name = nullptr;
    const int fcntl_rc = sqlite3_file_control(session.db, "main", SQLITE_FCNTL_VFSNAME, &vfs_name);
    if (fcntl_rc != SQLITE_OK || vfs_name == nullptr) {
      if (vfs_name != nullptr) sqlite3_free(vfs_name);
      std::fprintf(stderr, "D05_VFS_NOCREATE_PROBE error=vfs_fcntl_failed rc=%d\n", fcntl_rc);
      return 1;
    }
    runtime_vfs_name.assign(vfs_name);
    sqlite3_free(vfs_name);
    const ofsn_status_t version_status =
        ofsl::database::readSessionSchemaVersion(session, deadline, &schema_version);
    session.connection.reset();
    session.db = nullptr;
    if (version_status != OFSN_OK || schema_version != 1) {
      std::fprintf(stderr, "D05_VFS_NOCREATE_PROBE error=schema_version_mismatch status=%d version=%lld\n",
          static_cast<int>(version_status), static_cast<long long>(schema_version));
      return 1;
    }
  }
  if (runtime_vfs_name != "unix") {
    std::fprintf(stderr, "D05_VFS_NOCREATE_PROBE error=unexpected_runtime_vfs runtime_vfs=%s\n",
        runtime_vfs_name.c_str());
    return 1;
  }

  // 3. 绕过 D05_DATABASE_ROOT 早拒，直接测试原版 SOCI nocreate=true 对缺库的只读/读写打开均拒绝且零创建。
  if (!database_and_sidecars_absent(missing_path)) {
    std::fprintf(stderr, "D05_VFS_NOCREATE_PROBE error=missing_target_preexists\n");
    return 2;
  }
  ofsn_status_t nocreate_ro_status = OFSN_OK;
  ofsn_status_t nocreate_rw_status = OFSN_OK;
  for (int pass = 0; pass < 2; ++pass) {
    const bool writable = (pass == 1);
    ofsl::database::NativeMapping trusted{};
    trusted.backend = ofsl::runtime::DatabaseBackendKind::Sqlite;
    trusted.path.assign(missing_path.data(), missing_path.size());
    ofsn_database_session_t session{};
    session.backend = ofsl::runtime::DatabaseBackendKind::Sqlite;
    session.writable = writable;
    const ofsn_status_t status = ofsl::database::openNativeDatabase(trusted, session, deadline);
    if (status == OFSN_OK || session.db != nullptr || session.connection != nullptr) {
      std::fprintf(stderr, "D05_VFS_NOCREATE_PROBE error=nocreate_unexpectedly_succeeded writable=%d status=%d\n",
          writable ? 1 : 0, static_cast<int>(status));
      return 1;
    }
    if (writable) nocreate_rw_status = status;
    else nocreate_ro_status = status;
  }
  const bool zero_created = database_and_sidecars_absent(missing_path);
  if (!zero_created) {
    std::fprintf(stderr, "D05_VFS_NOCREATE_PROBE error=nocreate_created_file\n");
    return 1;
  }

  std::fprintf(stdout,
      "D05_VFS_NOCREATE_PROBE bind_status=%d default_vfs=%s runtime_vfs=%s schema_version=%lld nocreate_ro_status=%d nocreate_rw_status=%d zero_created=1\n",
      static_cast<int>(bind_status),
      default_vfs_name,
      runtime_vfs_name.c_str(),
      static_cast<long long>(schema_version),
      static_cast<int>(nocreate_ro_status),
      static_cast<int>(nocreate_rw_status));
  return 0;
}
