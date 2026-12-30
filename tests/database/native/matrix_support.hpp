#ifndef OFSL_TEST_DATABASE_MATRIX_SUPPORT_HPP
#define OFSL_TEST_DATABASE_MATRIX_SUPPORT_HPP

#include "../../../cpp/core/database/database_core.h"
#include "../managed_authority_fixture.hpp"

#include <algorithm>
#include <cstdint>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <random>
#include <stdexcept>
#include <string>
#include <string_view>
#include <soci/soci.h>
#include <soci/session.h>
#include <soci/sqlite3/soci-sqlite3.h>
#include <soci/transaction.h>

#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include "../../../third_party/sqlite3/sqlite3.h"

#include <atomic>
#include <cstdio>
#include <exception>
#include <mutex>
#endif

namespace database_matrix {
using Parsed = ofsl::ofstd::canonical_json_detail::ParsedValue;
using Token = ofsl::test::Token;
namespace json = ofsl::ofstd::canonical_json_detail;
namespace fs = std::filesystem;
constexpr std::string_view kUri = "datafile://database/matrix";

inline const Parsed* member(const Parsed& value, std::string_view key) {
  if (value.kind != Parsed::Kind::object) return nullptr;
  for (const auto& item : value.members) if (item.first == key) return &item.second;
  return nullptr;
}
inline const Parsed& required(const Parsed& value, std::string_view key) {
  const auto* found = member(value, key);
  if (!found) throw std::invalid_argument("matrix 缺少字段");
  return *found;
}
inline std::string_view asString(const Parsed& value) {
  if (value.kind != Parsed::Kind::string) throw std::invalid_argument("matrix 需要字符串");
  return value.text;
}
inline std::uint8_t hexDigit(char value) {
  if (value >= '0' && value <= '9') return static_cast<std::uint8_t>(value - '0');
  if (value >= 'a' && value <= 'f') return static_cast<std::uint8_t>(value - 'a' + 10);
  throw std::invalid_argument("matrix 字节编码无效");
}
inline std::string canonical(const Parsed& value) {
  switch (value.kind) {
    case Parsed::Kind::null_value: return "null";
    case Parsed::Kind::boolean: return value.booleanValue ? "true" : "false";
    case Parsed::Kind::number: return value.text;
    case Parsed::Kind::string: return json::quote(value.text);
    case Parsed::Kind::array: {
      std::string result = "[";
      for (std::size_t i = 0; i < value.elements.size(); ++i) {
        if (i) result += ',';
        result += canonical(value.elements[i]);
      }
      return result + ']';
    }
    case Parsed::Kind::object: {
      if (value.members.size() == 1
          && (value.members[0].first == "$ofslI64" || value.members[0].first == "$ofslU64"))
        return json::quote(std::string(asString(value.members[0].second)));
      if (value.members.size() == 1 && value.members[0].first == "$ofslBytesHex") {
        const auto encoded = asString(value.members[0].second);
        if (encoded.size() % 2) throw std::invalid_argument("matrix 字节长度无效");
        ofsl::ofstd::ByteStorage bytes;
        for (std::size_t i = 0; i < encoded.size(); i += 2) bytes.push_back(static_cast<std::uint8_t>((hexDigit(encoded[i]) << 4U) | hexDigit(encoded[i + 1])));
        return json::quote(json::encodeBase64Url(bytes));
      }
      auto fields = value.members;
      std::sort(fields.begin(), fields.end(), [](const auto& a, const auto& b) { return json::lessUtf8(a.first, b.first); });
      std::string result = "{";
      for (std::size_t i = 0; i < fields.size(); ++i) {
        if (i) result += ',';
        result += json::quote(fields[i].first) + ':' + canonical(fields[i].second);
      }
      return result + '}';
    }
  }
  throw std::invalid_argument("matrix 类型无效");
}
inline Parsed parse(const std::string& line) {
  ofsl::ofstd::ByteStorage bytes(line.begin(), line.end());
  return json::TypedReader(bytes).read();
}
inline const Parsed& arg(const Parsed& request, std::string_view name) {
  const auto& names = required(request, "argNames");
  const auto& args = required(request, "args");
  if (names.kind != Parsed::Kind::array || args.kind != Parsed::Kind::array || names.elements.size() != args.elements.size())
    throw std::invalid_argument("matrix 参数列表无效");
  for (std::size_t i = 0; i < names.elements.size(); ++i) if (asString(names.elements[i]) == name) return args.elements[i];
  throw std::invalid_argument("matrix 缺少方法参数");
}
inline std::string pathUtf8(const fs::path& path) {
  const auto value = path.u8string();
  return {reinterpret_cast<const char*>(value.data()), value.size()};
}
inline bool within(const fs::path& child, const fs::path& root) {
  const auto relative = child.lexically_relative(root);
  return !relative.empty() && !relative.is_absolute() && *relative.begin() != "..";
}

#ifdef _WIN32
struct SqliteDeleteLog final {
  std::mutex mutex;
  std::atomic<bool> captureFailed{false};
  bool active = false;
  unsigned failures = 0;
  std::string message;

  static void record(void* state, int code, const char* text) noexcept {
    auto& log = *static_cast<SqliteDeleteLog*>(state);
    try {
      std::lock_guard lock(log.mutex);
      if (!log.active || code != SQLITE_IOERR_DELETE || !text
          || std::string_view(text).find("winDelete(") == std::string_view::npos) return;
      ++log.failures;
      if (log.failures == 1) log.message = text;
    } catch (...) {
      log.captureFailed = true;
    }
  }

  void install() {
    if (sqlite3_config(SQLITE_CONFIG_LOG, &record, this) != SQLITE_OK)
      throw std::runtime_error("SQLite 日志必须在引擎初始化前配置");
  }
  void begin() {
    std::lock_guard lock(mutex);
    failures = 0;
    message.clear();
    captureFailed = false;
    active = true;
  }
  bool finish(const fs::path& journal) {
    std::lock_guard lock(mutex);
    active = false;
    if (captureFailed || failures != 1) return false;
    constexpr std::string_view prefix = "winDelete(";
    const auto start = message.find(prefix);
    if (start == std::string::npos) return false;
    const auto pathStart = start + prefix.size();
    const auto end = message.find(") - ", pathStart);
    if (end == std::string::npos) return false;
    std::error_code failure;
    const auto rawPath = message.substr(pathStart, end - pathStart);
    const fs::path loggedPath(std::u8string(reinterpret_cast<const char8_t*>(rawPath.data()), rawPath.size()));
    const bool same = fs::equivalent(loggedPath, journal, failure);
    message.clear();
    return same && !failure;
  }
  void stop() noexcept {
    std::lock_guard lock(mutex);
    active = false;
    message.clear();
  }
};

struct JournalDeleteBlock final {
  SqliteDeleteLog& log;
  fs::path journal;
  HANDLE file = INVALID_HANDLE_VALUE;
  sqlite3* control = nullptr;
  int previousRetry[2]{};
  bool retryChanged = false;

  void closeControl() noexcept {
    if (!control) return;
    bool restored = true;
    if (retryChanged) {
      int requested[] = {previousRetry[0], previousRetry[1]};
      int actual[] = {-1, -1};
      const auto setStatus = sqlite3_file_control(control, "main", SQLITE_FCNTL_WIN32_AV_RETRY, requested);
      const auto readStatus = sqlite3_file_control(control, "main", SQLITE_FCNTL_WIN32_AV_RETRY, actual);
      restored = setStatus == SQLITE_OK && readStatus == SQLITE_OK
          && actual[0] == previousRetry[0] && actual[1] == previousRetry[1];
      retryChanged = false;
    }
    const auto closeStatus = sqlite3_close(control);
    if (closeStatus != SQLITE_OK) (void)sqlite3_close_v2(control);
    control = nullptr;
    if (!restored || closeStatus != SQLITE_OK) {
      std::fputs("SQLite 重试参数恢复或控制连接关闭失败\n", stderr);
      std::terminate();
    }
  }

  JournalDeleteBlock(SqliteDeleteLog& capture, const fs::path& database)
      : log(capture), journal(database.native() + fs::path("-journal").native()) {
    // 保持读写共享，仅阻止 DELETE，确保 SQLite 实际尝试删除该回滚日志。
    file = CreateFileW(journal.c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE,
        nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) throw std::runtime_error("无法持有真实 SQLite 回滚日志");
    try {
      const auto path = pathUtf8(database);
      if (sqlite3_open_v2(path.c_str(), &control, SQLITE_OPEN_READONLY | SQLITE_OPEN_FULLMUTEX | SQLITE_OPEN_NOFOLLOW, nullptr) != SQLITE_OK)
        throw std::runtime_error("无法打开只读 SQLite 控制连接");
      int current[] = {-1, -1};
      if (sqlite3_file_control(control, "main", SQLITE_FCNTL_WIN32_AV_RETRY, current) != SQLITE_OK
          || current[0] <= 0 || current[1] <= 0)
        throw std::runtime_error("无法读取可恢复的 SQLite 重试参数");
      previousRetry[0] = current[0];
      previousRetry[1] = current[1];
      // 此 SQLite 版本仅接受正间隔；1ms 保留真实重试并避免夹具超出请求期限。
      int requested[] = {-1, 1};
      retryChanged = true;
      if (sqlite3_file_control(control, "main", SQLITE_FCNTL_WIN32_AV_RETRY, requested) != SQLITE_OK)
        throw std::runtime_error("无法设置 SQLite 重试间隔");
      int actual[] = {-1, -1};
      if (sqlite3_file_control(control, "main", SQLITE_FCNTL_WIN32_AV_RETRY, actual) != SQLITE_OK
          || actual[0] != previousRetry[0] || actual[1] != 1)
        throw std::runtime_error("SQLite 重试参数与夹具预期不符");
      log.begin();
    } catch (...) {
      closeControl();
      CloseHandle(file);
      file = INVALID_HANDLE_VALUE;
      throw;
    }
  }
  JournalDeleteBlock(const JournalDeleteBlock&) = delete;
  JournalDeleteBlock& operator=(const JournalDeleteBlock&) = delete;
  ~JournalDeleteBlock() {
    log.stop();
    closeControl();
    if (file != INVALID_HANDLE_VALUE) CloseHandle(file);
  }
  bool observed() {
    const bool result = log.finish(journal);
    closeControl();
    return result;
  }
};
#endif

struct Fixture final {
  Token authority{}, owner{};
  fs::path root, database;
  std::uint32_t schemaVersion = 1;
  bool ownsDatabase = true;
  std::uint64_t expires = 0;
  void makeOwner(Token& target) {
    ofsl::test::expectStatus(ofsl::test::database::createOwner(authority,target,expires,512),OFSN_OK,"受管 owner");
  }
  explicit Fixture(std::uint32_t version = 1, fs::path sharedDatabase = {}, bool initializeSharedDatabase = true)
      : schemaVersion(version), ownsDatabase(sharedDatabase.empty()) {
    std::uint64_t length = 0;
    ofsl::test::expectStatus(ofsl::test::bindFunctionalAuthority(authority.data(), authority.size(), &length), OFSN_OK, "测试 authority");
    ofsl::test::check(length == authority.size() && !ofsl::test::zero(authority), "测试 authority token");
    const auto project = fs::canonical(fs::path(OFSL_DATABASE_PROJECT_ROOT));
    const auto temp = fs::canonical(project / "temp");
    if (temp != project / "temp") throw std::runtime_error("项目 temp 路径穿越链接");
    fs::path base = temp;
#ifdef _WIN32
    char* selectedBuf = nullptr;
    std::size_t selectedLen = 0U;
    if (_dupenv_s(&selectedBuf, &selectedLen, "OFSL_COVERAGE_TEMP_ROOT") == 0 && selectedBuf != nullptr) {
      std::string selected(selectedBuf);
      std::free(selectedBuf);
      if (!selected.empty()) {
        base = fs::canonical(fs::path(std::u8string(reinterpret_cast<const char8_t*>(selected.data()), selected.size())));
        if (base != temp && !within(base, temp)) throw std::runtime_error("测试目录超出项目 temp");
      }
    }
#else
    if (const char* selected = std::getenv("OFSL_COVERAGE_TEMP_ROOT"); selected && *selected) {
      const std::string_view sv(selected);
      base = fs::canonical(fs::path(std::u8string(reinterpret_cast<const char8_t*>(sv.data()), sv.size())));
      if (base != temp && !within(base, temp)) throw std::runtime_error("测试目录超出项目 temp");
    }
#endif
    static constexpr char hex[] = "0123456789abcdef";
    std::random_device random;
    bool created = false;
    for (int attempt = 0; attempt < 8 && !created; ++attempt) {
      std::string suffix;
      for (std::size_t i = 0; i < 24; ++i) suffix += hex[random() & 15U];
      root = base / ("database-matrix-" + suffix);
      created = fs::create_directory(root);
    }
    if (!created) throw std::runtime_error("测试目录创建失败");
    std::ofstream readme(root / "README.md", std::ios::binary);
    readme << "# Database matrix 临时目录\n\n仅用于本次 SQLite Native 矩阵，进程退出且连接关闭后可清理。\n";
    readme.close();
    if (!readme) throw std::runtime_error("测试目录说明写入失败");
    database = root / "database.sqlite3";
    if (!sharedDatabase.empty()) {
      const auto requested = fs::absolute(sharedDatabase).lexically_normal();
      if (requested.filename().empty()) throw std::runtime_error("跨进程数据库路径缺少文件名");
      const auto parent = fs::canonical(requested.parent_path());
      if (parent != temp && !within(parent, temp)) throw std::runtime_error("跨进程数据库路径超出项目 temp");
      database = parent / requested.filename();
      const auto status = fs::symlink_status(database);
      const bool exists = fs::exists(status);
      if (fs::is_symlink(status)) throw std::runtime_error("跨进程数据库路径不得是链接");
      if (initializeSharedDatabase && exists) throw std::runtime_error("跨进程写入夹具拒绝复用已有数据库");
      if (!initializeSharedDatabase && (!exists || !fs::is_regular_file(status)))
        throw std::runtime_error("跨进程读回夹具要求已存在的普通数据库文件");
    }
    const auto path = pathUtf8(database);
    const auto wall = ofsl::runtime::policy::wallMs(); expires = wall + 3300000;
    ofsl::test::check(wall != 0,"测试时钟");
    if (sharedDatabase.empty() || initializeSharedDatabase) {
      soci::connection_parameters parameters(soci::sqlite3,path.c_str());
      soci::session databaseFile(parameters);
      databaseFile << ("PRAGMA user_version = " + std::to_string(schemaVersion));
      databaseFile << "CREATE TABLE records (id INTEGER PRIMARY KEY, value INTEGER NOT NULL) STRICT";
      databaseFile << "CREATE TABLE uint64_records (id INTEGER PRIMARY KEY, value INTEGER NOT NULL) STRICT";
      databaseFile << "CREATE TABLE text_records (id TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT";
      databaseFile << "CREATE TABLE float_records (id INTEGER PRIMARY KEY, value REAL NOT NULL) STRICT";
      databaseFile << "CREATE TABLE float_key_records (id REAL NOT NULL PRIMARY KEY, value INTEGER NOT NULL) STRICT";
      databaseFile << "CREATE TABLE composite_key_records (id INTEGER NOT NULL, scope TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (scope, id)) STRICT";
      databaseFile << "CREATE TABLE typed_value_records (binary_key BLOB NOT NULL, date_key TEXT NOT NULL, decimal_text TEXT NOT NULL, utc_datetime TEXT NOT NULL, payload BLOB, PRIMARY KEY (binary_key, date_key)) STRICT";
    }
    ofsl::test::database::setup(authority,std::string(kUri),path,expires,schemaVersion);
    makeOwner(owner);
  }
  void seedFindReadbackBudgetRows() const {
    const auto path = pathUtf8(database);
    soci::connection_parameters parameters(soci::sqlite3,path.c_str());
    soci::session databaseFile(parameters);
    soci::transaction transaction(databaseFile);
    const auto insert = [&databaseFile](const std::string& recordId, const std::string& value) {
      soci::statement statement = (databaseFile.prepare
          << "INSERT INTO text_records (id, value) VALUES (:record_id, :text_value)",
          soci::use(recordId, "record_id"), soci::use(value, "text_value"));
      statement.execute(true);
    };
    std::string oversizedValue;
    oversizedValue.reserve(262145);
    for (std::uint32_t i = 0; i < 131072; ++i) oversizedValue.append("\xC3\xA9", 2);
    oversizedValue.push_back('A');
    if (oversizedValue.size() != 262145) throw std::runtime_error("超限文本夹具字节数错误");
    insert("find-budget-over-value", oversizedValue);
    insert("find-budget-over-result", std::string(262144, '\x01'));
    std::string validValue("A");
    validValue.push_back('\0');
    validValue.append("\xC3\xA9", 2);
    validValue.append("\xE7\x8C\xAB", 3);
    validValue.append("\xF0\x9F\x99\x82", 4);
    insert("find-budget-nul-multibyte", validValue);
    std::string multibyteValue("A");
    multibyteValue.append("\xC3\xA9", 2);
    multibyteValue.append("\xE7\x8C\xAB", 3);
    multibyteValue.append("\xF0\x9F\x99\x82", 4);
    insert("find-budget-multibyte", multibyteValue);
    insert("find-budget-at-limit", std::string(262144, 'A'));

    const char binaryKeyByte = 'B';
    soci::blob binaryKey(databaseFile);
    if (binaryKey.append(&binaryKeyByte, 1) != 1) throw std::runtime_error("BLOB 主键夹具长度错误");
    std::string oversizedBlobBytes(262145, static_cast<char>(0xA5));
    if (oversizedBlobBytes.size() != 262145) throw std::runtime_error("超限 BLOB 夹具字节数错误");
    soci::blob oversizedBlob(databaseFile);
    if (oversizedBlob.append(oversizedBlobBytes.data(), oversizedBlobBytes.size()) != oversizedBlobBytes.size())
      throw std::runtime_error("超限 BLOB 夹具写入长度错误");
    const std::string blobDateKey = "2024-02-29";
    const std::string blobDecimalText = "1.00";
    const std::string blobUtcDateTime = "2024-02-29T23:59:58.120000+00:00";
    soci::statement insertBlob = (databaseFile.prepare
        << "INSERT INTO typed_value_records (binary_key, date_key, decimal_text, utc_datetime, payload) "
           "VALUES (:binary_key, :date_key, :decimal_text, :utc_datetime, :payload)",
        soci::use(binaryKey, "binary_key"), soci::use(blobDateKey, "date_key"),
        soci::use(blobDecimalText, "decimal_text"), soci::use(blobUtcDateTime, "utc_datetime"),
        soci::use(oversizedBlob, "payload"));
    insertBlob.execute(true);
    transaction.commit();
  }
  ~Fixture() {
    (void)ofsn_resource_owner_shutdown_v1(owner.data(), owner.size());
    (void)ofsn_host_authority_shutdown_v1(authority.data(), authority.size());
    std::error_code ignored;
    if (ownsDatabase) {
      fs::remove(database, ignored);
      fs::remove(fs::path(database.native() + fs::path("-journal").native()), ignored);
      fs::remove(fs::path(database.native() + fs::path("-wal").native()), ignored);
      fs::remove(fs::path(database.native() + fs::path("-shm").native()), ignored);
    }
    fs::remove(root / "README.md", ignored);
    fs::remove(root, ignored);
  }
};

struct Context final {
  Fixture& fixture;
  Token grant{}, alternateOwner{};
  const Token* owner = nullptr;
  ofsn_context_t* value = nullptr;
  explicit Context(Fixture& state, const Parsed& request, std::string_view requiredScope) : fixture(state) {
    std::string scopes;
    owner = &fixture.owner;
    if (const auto* context = member(request, "context")) {
      if (const auto* permissions = member(*context, "permissions")) scopes = canonical(*permissions);
      if (const auto* identity = member(*context, "owner"); identity && asString(*identity) == "other") {
        fixture.makeOwner(alternateOwner);
        owner = &alternateOwner;
      }
    }
    if (scopes.empty()) scopes = "[" + json::quote(std::string(requiredScope)) + "]";
    if (scopes == "[]") scopes = requiredScope == "database.open" ? "[\"database.query\"]" : "[\"database.open\"]";
    std::uint64_t length = 0, generation = 0;
    ofsl::test::expectStatus(ofsn_grant_issue_v1(fixture.authority.data(), fixture.authority.size(),
        owner->data(), owner->size(), kUri.data(), kUri.size(), OFSN_GRANT_SCOPE_EXACT,
        reinterpret_cast<const std::uint8_t*>(scopes.data()), scopes.size(), fixture.expires, grant.data(), grant.size(), &length, &generation),
        OFSN_OK, "真实 exact grant");
    ofsl::test::check(length == grant.size() && generation == 1 && !ofsl::test::zero(grant), "真实 grant token");
    ofsl::test::expectStatus(ofsn_verified_context_bind_v1(fixture.authority.data(), fixture.authority.size(),
        owner->data(), owner->size(), grant.data(), grant.size(), generation, &value), OFSN_OK, "可信 Context");
  }
  ~Context() {
    (void)ofsn_verified_context_destroy_v1(owner->data(), owner->size(), &value);
    std::uint64_t generation = 0;
    (void)ofsn_grant_revoke_v1(fixture.authority.data(), fixture.authority.size(), grant.data(), grant.size(), 1, &generation);
    if (owner == &alternateOwner) (void)ofsn_resource_owner_shutdown_v1(alternateOwner.data(), alternateOwner.size());
  }
};
}  // namespace database_matrix
#endif
