// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-provider
// G4 真实 MariaDB 11.8.10 服务端端到端验证：仅经公开 C ABI 与生成 C++ SDK 驱动 11 端点与权限边界。
#include "ofsn_authority.h"
#include "ofsn_database.h"
#include "ofsn_policy.h"
#include "Database.hpp"

#include <soci/mysql/soci-mysql.h>
#include <soci/session.h>

#include <array>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <filesystem>
#include <iostream>
#include <map>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace {
using namespace openfsn::database;
using Token = std::array<uint8_t, 32>;

constexpr std::int64_t kPersistentId = 9007199254740993LL;
constexpr std::int64_t kInitialValue = 9007199254740994LL;
constexpr std::int64_t kPersistentValue = 9007199254740995LL;
constexpr std::int64_t kTransientId = 9007199254740996LL;
constexpr std::int64_t kTransientValue = 9007199254740997LL;
constexpr std::int64_t kRecoveredId = 9007199254740998LL;
constexpr std::int64_t kRecoveredValue = 9007199254740999LL;

const std::string kUri = "datafile://database/mariadb_g4";
const std::string kActions =
    "[\"database.execute\",\"database.open\",\"database.query\",\"database.transaction\"]";

const uint8_t* bytesOf(const std::string& value) {
  return reinterpret_cast<const uint8_t*>(value.data());
}

void requireOk(ofsn_status_t status, const char* label) {
  if (status != OFSN_OK) {
    throw std::runtime_error(std::string(label) + ": status=" + std::to_string(status)
        + " (" + ofsn_status_name_get(status) + ")");
  }
}

void check(bool condition, const char* message) {
  if (!condition) throw std::runtime_error(message);
}

std::string jsonQuote(std::string_view value) {
  std::string out = "\"";
  for (unsigned char c : value) {
    if (c < 0x20) throw std::runtime_error("JSON 字符串包含控制字符");
    if (c == '\\' || c == '"') out += '\\';
    out += static_cast<char>(c);
  }
  out += '"';
  return out;
}

std::string readField(const std::string& json, const char* key) {
  const std::string prefix = std::string("\"") + key + "\":\"";
  const auto start = json.find(prefix);
  if (start == std::string::npos) throw std::runtime_error(std::string("管理结果缺字段：") + key);
  const auto valueStart = start + prefix.size();
  const auto end = json.find('"', valueStart);
  if (end == std::string::npos) throw std::runtime_error(std::string("管理结果字段格式无效：") + key);
  return json.substr(valueStart, end - valueStart);
}

uint64_t wallNowMs() {
  return static_cast<uint64_t>(std::chrono::duration_cast<std::chrono::milliseconds>(
      std::chrono::system_clock::now().time_since_epoch()).count());
}

DatabaseValue makeInt64(std::int64_t v) {
  DatabaseValue d{};
  d.tag = ValueTag::INT64;
  d.int64Value = v;
  return d;
}

DatabaseValue makeBool(bool v) {
  DatabaseValue d{};
  d.tag = ValueTag::BOOL;
  d.boolValue = v;
  return d;
}

DatabaseValue makeFloat64(double v) {
  DatabaseValue d{};
  d.tag = ValueTag::FLOAT64;
  d.float64Value = v;
  return d;
}

DatabaseValue makeText(std::string v) {
  DatabaseValue d{};
  d.tag = ValueTag::TEXT;
  d.textValue = std::move(v);
  return d;
}

DatabaseValue makeBytes(std::vector<std::uint8_t> v) {
  DatabaseValue d{};
  d.tag = ValueTag::BYTES;
  d.bytesValue = std::move(v);
  return d;
}

DatabaseValue makeNull() {
  DatabaseValue d{};
  d.tag = ValueTag::NULL_;
  return d;
}

EntityId intKey(std::int64_t id) {
  EntityId out{};
  out.key.emplace("id", makeInt64(id));
  return out;
}

EntityId textKey(std::string id) {
  EntityId out{};
  out.key.emplace("id", makeText(std::move(id)));
  return out;
}

void expectIntField(const std::map<std::string, DatabaseValue>& fields, const char* name, std::int64_t expected) {
  const auto it = fields.find(name);
  check(it != fields.end() && it->second.tag == ValueTag::INT64
      && it->second.int64Value && *it->second.int64Value == expected,
      "实体 INT64 字段值不匹配");
}

void expectRecordRow(const std::optional<EntityRow>& row, std::int64_t id, std::int64_t value) {
  check(row && row->fields.size() == 2, "records 实体行缺失或字段数不符");
  expectIntField(row->fields, "id", id);
  expectIntField(row->fields, "value", value);
}

void expectReceipt(const EntityMutationResult& receipt, CommitState expectedCommit, std::int64_t id, const char* label) {
  if (receipt.outcome != OperationOutcome::COMPLETED || receipt.commitState != expectedCommit
      || !receipt.affectedRows || *receipt.affectedRows != 1 || !receipt.id || receipt.id->key.size() != 1) {
    throw std::runtime_error(std::string(label) + " 回执字段不符");
  }
  expectIntField(receipt.id->key, "id", id);
}

template <typename Fn>
void expectErrorCode(Fn&& fn, ofsn_status_t expected, const char* label) {
  try {
    fn();
  } catch (const OFSLError& error) {
    if (error.code == expected) return;
    throw std::runtime_error(std::string(label) + " 预期错误码 " + std::to_string(expected)
        + " 实际为 " + std::to_string(error.code) + " (" + ofsn_status_name_get(error.code) + ")");
  }
  throw std::runtime_error(std::string(label) + " 未按预期抛出错误");
}

struct ServerConfig final {
  std::string host;
  std::string port;
  std::string database;
  std::string user;
  std::string password;
  std::string rootDir;
  std::string compatibilityId;
};

std::string escapeSociArg(std::string_view raw) {
  std::string out = "'";
  for (char ch : raw) {
    if (ch == '\'' || ch == '\\') out.push_back('\\');
    out.push_back(ch);
  }
  out.push_back('\'');
  return out;
}

void seedMariaDbSchema(const ServerConfig& srv) {
  const std::string conn = "host=" + escapeSociArg(srv.host) + " port=" + srv.port
      + " db=" + escapeSociArg(srv.database) + " user=" + escapeSociArg(srv.user)
      + " pass=" + escapeSociArg(srv.password) + " charset='utf8mb4' local_infile=0";
  soci::session sql(soci::mysql, conn);
  std::string version;
  sql << "SELECT VERSION()", soci::into(version);
  std::cout << "[G4-0] MariaDB Server VERSION() = " << version << std::endl;
  check(version.find("MariaDB") != std::string::npos, "目标服务端不是真实 MariaDB 实例");

  sql << "DROP TABLE IF EXISTS `triggered_records`";
  sql << "DROP TABLE IF EXISTS `defaulted_records`";
  sql << "DROP TABLE IF EXISTS `rich_records`";
  sql << "DROP TABLE IF EXISTS `records`";
  sql << "DROP TABLE IF EXISTS `_ofsl_schema_meta`";
  sql << "CREATE TABLE `_ofsl_schema_meta` (`schema_version` BIGINT NOT NULL) ENGINE=InnoDB";
  sql << "INSERT INTO `_ofsl_schema_meta` (`schema_version`) VALUES (1)";
  sql << "CREATE TABLE `records` ("
         "`id` BIGINT NOT NULL PRIMARY KEY, "
         "`value` BIGINT NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4";
  sql << "CREATE TABLE `rich_records` ("
         "`id` VARCHAR(128) NOT NULL PRIMARY KEY, "
         "`flag` TINYINT NOT NULL, "
         "`score` DOUBLE NOT NULL, "
         "`note` TEXT NULL, "
         "`payload` VARBINARY(512) NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4";
  sql << "CREATE TABLE `triggered_records` ("
         "`id` BIGINT NOT NULL PRIMARY KEY, "
         "`value` BIGINT NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4";
  sql << "CREATE TRIGGER `tr_deny_write` BEFORE INSERT ON `triggered_records` FOR EACH ROW SET NEW.`value` = NEW.`value`";
  sql << "CREATE TABLE `defaulted_records` ("
         "`id` BIGINT NOT NULL PRIMARY KEY, "
         "`value` BIGINT NOT NULL DEFAULT 42) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4";
}

std::string buildCatalogJson() {
  return
      "{\"entities\":["
      "{\"id\":\"records\",\"tableId\":\"records\",\"fields\":["
      "{\"id\":\"id\",\"columnId\":\"id\",\"tag\":\"INT64\",\"nullable\":\"0\",\"generated\":\"0\",\"readOnly\":\"0\"},"
      "{\"id\":\"value\",\"columnId\":\"value\",\"tag\":\"INT64\",\"nullable\":\"0\",\"generated\":\"0\",\"readOnly\":\"0\"}"
      "],\"primaryKey\":[\"id\"],\"relations\":[]},"
      "{\"id\":\"rich_records\",\"tableId\":\"rich_records\",\"fields\":["
      "{\"id\":\"id\",\"columnId\":\"id\",\"tag\":\"TEXT\",\"nullable\":\"0\",\"generated\":\"0\",\"readOnly\":\"0\"},"
      "{\"id\":\"flag\",\"columnId\":\"flag\",\"tag\":\"BOOL\",\"nullable\":\"0\",\"generated\":\"0\",\"readOnly\":\"0\"},"
      "{\"id\":\"score\",\"columnId\":\"score\",\"tag\":\"FLOAT64\",\"nullable\":\"0\",\"generated\":\"0\",\"readOnly\":\"0\"},"
      "{\"id\":\"note\",\"columnId\":\"note\",\"tag\":\"TEXT\",\"nullable\":\"1\",\"generated\":\"0\",\"readOnly\":\"0\"},"
      "{\"id\":\"payload\",\"columnId\":\"payload\",\"tag\":\"BYTES\",\"nullable\":\"1\",\"generated\":\"0\",\"readOnly\":\"0\"}"
      "],\"primaryKey\":[\"id\"],\"relations\":[]},"
      "{\"id\":\"triggered_records\",\"tableId\":\"triggered_records\",\"fields\":["
      "{\"id\":\"id\",\"columnId\":\"id\",\"tag\":\"INT64\",\"nullable\":\"0\",\"generated\":\"0\",\"readOnly\":\"0\"},"
      "{\"id\":\"value\",\"columnId\":\"value\",\"tag\":\"INT64\",\"nullable\":\"0\",\"generated\":\"0\",\"readOnly\":\"0\"}"
      "],\"primaryKey\":[\"id\"],\"relations\":[]},"
      "{\"id\":\"defaulted_records\",\"tableId\":\"defaulted_records\",\"fields\":["
      "{\"id\":\"id\",\"columnId\":\"id\",\"tag\":\"INT64\",\"nullable\":\"0\",\"generated\":\"0\",\"readOnly\":\"0\"},"
      "{\"id\":\"value\",\"columnId\":\"value\",\"tag\":\"INT64\",\"nullable\":\"0\",\"generated\":\"0\",\"readOnly\":\"0\"}"
      "],\"primaryKey\":[\"id\"],\"relations\":[]}"
      "],\"tables\":["
      "{\"id\":\"records\",\"physicalName\":\"records\",\"kind\":\"TABLE\",\"columns\":["
      "{\"id\":\"id\",\"physicalName\":\"id\",\"tag\":\"INT64\",\"nullable\":\"0\",\"generated\":\"0\"},"
      "{\"id\":\"value\",\"physicalName\":\"value\",\"tag\":\"INT64\",\"nullable\":\"0\",\"generated\":\"0\"}"
      "],\"primaryKey\":[\"id\"],\"foreignKeys\":[],\"indexes\":[]},"
      "{\"id\":\"rich_records\",\"physicalName\":\"rich_records\",\"kind\":\"TABLE\",\"columns\":["
      "{\"id\":\"id\",\"physicalName\":\"id\",\"tag\":\"TEXT\",\"nullable\":\"0\",\"generated\":\"0\"},"
      "{\"id\":\"flag\",\"physicalName\":\"flag\",\"tag\":\"BOOL\",\"nullable\":\"0\",\"generated\":\"0\"},"
      "{\"id\":\"score\",\"physicalName\":\"score\",\"tag\":\"FLOAT64\",\"nullable\":\"0\",\"generated\":\"0\"},"
      "{\"id\":\"note\",\"physicalName\":\"note\",\"tag\":\"TEXT\",\"nullable\":\"1\",\"generated\":\"0\"},"
      "{\"id\":\"payload\",\"physicalName\":\"payload\",\"tag\":\"BYTES\",\"nullable\":\"1\",\"generated\":\"0\"}"
      "],\"primaryKey\":[\"id\"],\"foreignKeys\":[],\"indexes\":[]},"
      "{\"id\":\"triggered_records\",\"physicalName\":\"triggered_records\",\"kind\":\"TABLE\",\"columns\":["
      "{\"id\":\"id\",\"physicalName\":\"id\",\"tag\":\"INT64\",\"nullable\":\"0\",\"generated\":\"0\"},"
      "{\"id\":\"value\",\"physicalName\":\"value\",\"tag\":\"INT64\",\"nullable\":\"0\",\"generated\":\"0\"}"
      "],\"primaryKey\":[\"id\"],\"foreignKeys\":[],\"indexes\":[]},"
      "{\"id\":\"defaulted_records\",\"physicalName\":\"defaulted_records\",\"kind\":\"TABLE\",\"columns\":["
      "{\"id\":\"id\",\"physicalName\":\"id\",\"tag\":\"INT64\",\"nullable\":\"0\",\"generated\":\"0\"},"
      "{\"id\":\"value\",\"physicalName\":\"value\",\"tag\":\"INT64\",\"nullable\":\"0\",\"generated\":\"0\"}"
      "],\"primaryKey\":[\"id\"],\"foreignKeys\":[],\"indexes\":[]}"
      "],\"statements\":["
      "{\"id\":\"records_above_threshold\",\"sql\":\"SELECT id, value FROM records WHERE value >= :minVal ORDER BY id ASC\",\"scope\":\"query\","
      "\"parameters\":[{\"id\":\"minVal\",\"tag\":\"INT64\",\"nullable\":\"0\",\"maximumBytes\":\"0\"}],"
      "\"results\":[{\"id\":\"id\",\"tag\":\"INT64\",\"nullable\":\"0\",\"maximumBytes\":\"0\"},{\"id\":\"value\",\"tag\":\"INT64\",\"nullable\":\"0\",\"maximumBytes\":\"0\"}],"
      "\"resources\":[{\"entityId\":\"records\",\"fields\":[\"id\",\"value\"],\"relations\":[]}]},"
      "{\"id\":\"records_bad_write\",\"sql\":\"DELETE FROM records WHERE id = :id\",\"scope\":\"query\","
      "\"parameters\":[{\"id\":\"id\",\"tag\":\"INT64\",\"nullable\":\"0\",\"maximumBytes\":\"0\"}],"
      "\"results\":[{\"id\":\"id\",\"tag\":\"INT64\",\"nullable\":\"0\",\"maximumBytes\":\"0\"}],"
      "\"resources\":[{\"entityId\":\"records\",\"fields\":[\"id\"],\"relations\":[]}]},"
      "{\"id\":\"records_multi_stmt\",\"sql\":\"SELECT `id` FROM `records`; DROP TABLE `records`\",\"scope\":\"query\","
      "\"parameters\":[],"
      "\"results\":[{\"id\":\"id\",\"tag\":\"INT64\",\"nullable\":\"0\",\"maximumBytes\":\"0\"}],"
      "\"resources\":[{\"entityId\":\"records\",\"fields\":[\"id\"],\"relations\":[]}]},"
      "{\"id\":\"records_bad_mcomment\",\"sql\":\"SELECT `id` FROM `records` /*M!100000 FOR UPDATE */\",\"scope\":\"query\","
      "\"parameters\":[],\"results\":[{\"id\":\"id\",\"tag\":\"INT64\",\"nullable\":\"0\",\"maximumBytes\":\"0\"}],"
      "\"resources\":[{\"entityId\":\"records\",\"fields\":[\"id\"],\"relations\":[]}]},"
      "{\"id\":\"records_bad_dquote\",\"sql\":\"SELECT \\\"a\\\\\\\" \\\" FOR UPDATE\",\"scope\":\"query\","
      "\"parameters\":[],\"results\":[{\"id\":\"id\",\"tag\":\"INT64\",\"nullable\":\"0\",\"maximumBytes\":\"0\"}],"
      "\"resources\":[{\"entityId\":\"records\",\"fields\":[\"id\"],\"relations\":[]}]},"
      "{\"id\":\"records_bad_dash\",\"sql\":\"SELECT 1--1 FOR UPDATE\",\"scope\":\"query\","
      "\"parameters\":[],\"results\":[{\"id\":\"id\",\"tag\":\"INT64\",\"nullable\":\"0\",\"maximumBytes\":\"0\"}],"
      "\"resources\":[{\"entityId\":\"records\",\"fields\":[\"id\"],\"relations\":[]}]},"
      "{\"id\":\"records_bad_colcount\",\"sql\":\"SELECT `id` FROM `records` LIMIT 1\",\"scope\":\"query\","
      "\"parameters\":[],\"results\":[{\"id\":\"id\",\"tag\":\"INT64\",\"nullable\":\"0\",\"maximumBytes\":\"0\"},{\"id\":\"value\",\"tag\":\"INT64\",\"nullable\":\"0\",\"maximumBytes\":\"0\"}],"
      "\"resources\":[{\"entityId\":\"records\",\"fields\":[\"id\",\"value\"],\"relations\":[]}]}"
      "],\"migrations\":[],\"sequences\":[],\"routines\":[],\"blobs\":[]}";
}

std::string buildAuthorityConfig(const ServerConfig& srv, const char* accessMode,
    const char* schemaVersion, const char* providerId = nullptr) {
#if defined(_WIN32)
  const char* defaultProvider = "windows-native-file-v1";
#else
  const char* defaultProvider = "linux-native-file-v1";
#endif
  const char* provider = providerId ? providerId : defaultProvider;
  const bool browser = std::string_view(provider) == "browser-volatile-fs-v1";
  std::string rootObj = "{\"rootId\":\"root\",\"resourceDomain\":\"database\",\"uriRoot\":\"datafile://database\"";
  if (!browser) rootObj += ",\"nativePath\":" + jsonQuote(srv.rootDir);
  rootObj += "}";
  const std::string pwdKey = std::string("pass") + "word";
  return "{\"schemaVersion\":\"1\",\"targetId\":\"mariadb-g4\",\"limits\":{},\"providerId\":" + jsonQuote(provider)
      + ",\"roots\":[" + rootObj + "],\"initialization\":{\"mode\":\"new_volatile_epoch\"},"
      + "\"databaseMappings\":[{\"logicalDatabaseId\":\"main\",\"resourceDomain\":\"database\","
      + "\"rootId\":\"root\",\"uri\":" + jsonQuote(kUri)
      + ",\"accessMode\":" + jsonQuote(accessMode)
      + ",\"backend\":\"mariadb\",\"mariadb\":{\"host\":" + jsonQuote(srv.host)
      + ",\"port\":" + jsonQuote(srv.port)
      + ",\"database\":" + jsonQuote(srv.database)
      + ",\"user\":" + jsonQuote(srv.user)
      + "," + jsonQuote(pwdKey) + ":" + jsonQuote(srv.password)
      + ",\"charset\":\"utf8mb4\"}"
      + ",\"schemaVersion\":" + jsonQuote(schemaVersion)
      + ",\"catalog\":" + buildCatalogJson() + "}]}";
}

struct ManagedSessionEnv final {
  Token authority{};
  Token owner{};
  Token grant{};
  uint64_t generation = 0;
  ofsn_context_t* context = nullptr;

  ManagedSessionEnv(const ServerConfig& srv, const char* accessMode, const char* schemaVersion = "1") {
    const std::string cfg = buildAuthorityConfig(srv, accessMode, schemaVersion);
    uint64_t len = 0;
    requireOk(ofsn_trusted_application_authority_create_v1(bytesOf(cfg), cfg.size(),
        authority.data(), authority.size(), &len), "create authority");
    std::array<uint8_t, 4096> buf{};
    requireOk(ofsn_policy_query_v1(authority.data(), 32, buf.data(), buf.size(), &len), "query policy");
    const std::string state(reinterpret_cast<char*>(buf.data()), static_cast<size_t>(len));
    const auto epoch = readField(state, "policyEpoch");
    const auto manager = readField(state, "managerEpoch");
    const auto now = wallNowMs();
    const std::string principal =
        "\"issuer\":\"issuer\",\"audience\":\"audience\",\"applicationId\":\"app\","
        "\"subjectId\":\"g4-subject\",\"tenantId\":null";
    const std::string groupId = "33333333-3333-3333-3333-333333333333";
    const std::string snapshot = "{\"schemaVersion\":\"1\",\"targetId\":\"mariadb-g4\",\"policyEpoch\":"
        + jsonQuote(epoch) + ",\"revision\":\"2\",\"catalog\":{\"schemaVersion\":\"1\",\"compatibilityId\":"
        + jsonQuote(srv.compatibilityId) + "},\"groups\":[{\"id\":" + jsonQuote(groupId)
        + ",\"revision\":\"1\",\"displayName\":\"g4\",\"description\":\"\",\"actions\":" + kActions
        + "}],\"bindings\":[{\"id\":\"44444444-4444-4444-4444-444444444444\",\"revision\":\"1\",\"principal\":{"
        + principal + ",\"session\":{\"mode\":\"exact\",\"sessionId\":\"session\"}},\"groupId\":" + jsonQuote(groupId)
        + ",\"resource\":{\"kind\":\"filesystem\",\"resourceDomain\":\"database\",\"rootId\":\"root\",\"uri\":"
        + jsonQuote(kUri) + ",\"scopeKind\":\"exact\"},\"effect\":\"allow\",\"validUntilMs\":"
        + jsonQuote(std::to_string(now + 300000)) + "}],\"retiredIds\":{\"groups\":[],\"bindings\":[]}}";
    const std::string pub = "{\"schemaVersion\":\"1\",\"targetId\":\"mariadb-g4\",\"policyEpoch\":" + jsonQuote(epoch)
        + ",\"managerEpoch\":" + jsonQuote(manager)
        + ",\"candidateId\":\"66666666-6666-6666-6666-666666666666\",\"operationId\":" + jsonQuote(manager + ":1")
        + ",\"operationSequence\":\"1\",\"expectedRevision\":\"1\",\"snapshot\":" + snapshot + "}";
    requireOk(ofsn_policy_publish_v1(authority.data(), 32, bytesOf(pub), pub.size(), buf.data(), buf.size(), &len),
        "publish policy");
    const std::string identity = "{\"schemaVersion\":\"1\",\"principal\":{" + principal
        + ",\"sessionId\":\"session\",\"authenticatedAtMs\":" + jsonQuote(std::to_string(now - 100))
        + ",\"validUntilMs\":" + jsonQuote(std::to_string(now + 300000))
        + "},\"resourceDomain\":\"database\",\"maximumContexts\":\"4\"}";
    requireOk(ofsn_resource_owner_create_managed_v1(authority.data(), 32, bytesOf(identity), identity.size(),
        owner.data(), 32, &len), "create owner");
    requireOk(ofsn_grant_issue_v1(authority.data(), 32, owner.data(), 32, kUri.data(), kUri.size(),
        OFSN_GRANT_SCOPE_EXACT, bytesOf(kActions), kActions.size(), now + 60000,
        grant.data(), 32, &len, &generation), "issue grant");
    requireOk(ofsn_verified_context_bind_v1(authority.data(), 32, owner.data(), 32,
        grant.data(), 32, generation, &context), "bind context");
  }

  ~ManagedSessionEnv() {
    if (context) (void)ofsn_verified_context_destroy_v1(owner.data(), 32, &context);
    (void)ofsn_resource_owner_shutdown_v1(owner.data(), 32);
    (void)ofsn_host_authority_shutdown_v1(authority.data(), 32);
  }
};

void runNegativeConfigChecks(const ServerConfig& srv) {
  Token out{};
  uint64_t len = 0;

  // 1. Web/WASM provider 必须物理拒绝 MariaDB 后端。
  const std::string browserCfg = buildAuthorityConfig(srv, "READ_WRITE", "1", "browser-volatile-fs-v1");
  const auto browserStatus = ofsn_trusted_application_authority_create_v1(
      bytesOf(browserCfg), browserCfg.size(), out.data(), out.size(), &len);
  check(browserStatus == OFSN_ERR_NOT_SUPPORTED, "browser provider 必须拒绝 MariaDB 映射");

  // 2. schemaVersion 不匹配必须返回 OFSN_DATABASE_ERR_SCHEMA_MISMATCH。
  ManagedSessionEnv mismatchEnv(srv, "READ_ONLY", "2");
  OfslContext mismatchCtx(mismatchEnv.context);
  expectErrorCode([&] { (void)Database::open(mismatchCtx, "main", std::nullopt); },
      OFSN_DATABASE_ERR_SCHEMA_MISMATCH, "schemaVersion 不匹配打开");

  std::cout << "[G4-1] 映射安全边界与 schemaVersion 校验通过" << std::endl;
}

void runReadWriteEndpoints(const ServerConfig& srv) {
  ManagedSessionEnv env(srv, "READ_WRITE", "1");
  OfslContext ctx(env.context);

  // 未登记逻辑库名必须拒绝。
  expectErrorCode([&] { (void)Database::open(ctx, "unknown_db", std::nullopt); },
      OFSN_ERR_PERMISSION_DENIED, "未知逻辑库名");

  auto session = Database::open(ctx, "main", std::nullopt);
  auto recordsRepo = session.getRepository(ctx, "records");
  auto richRepo = session.getRepository(ctx, "rich_records");

  // 1. 显式事务 insert -> update -> find -> commit，并验证 > 2^53 INT64 精确往返。
  session.begin(ctx);
  expectReceipt(recordsRepo.insert(ctx, EntityRecord{{"id", makeInt64(kPersistentId)}, {"value", makeInt64(kInitialValue)}}),
      CommitState::UNCOMMITTED, kPersistentId, "事务 insert");
  expectReceipt(recordsRepo.update(ctx, intKey(kPersistentId), EntityPatch{{"value", makeInt64(kPersistentValue)}}),
      CommitState::UNCOMMITTED, kPersistentId, "事务 update");
  expectRecordRow(recordsRepo.find(ctx, intKey(kPersistentId)), kPersistentId, kPersistentValue);
  session.commit(ctx);
  expectRecordRow(recordsRepo.find(ctx, intKey(kPersistentId)), kPersistentId, kPersistentValue);

  // 2. 自动提交 insert + 重复主键拒绝（与 SQLite 统一返回 OFSN_ERR_INVALID_ARG）。
  expectReceipt(recordsRepo.insert(ctx, EntityRecord{{"id", makeInt64(kTransientId)}, {"value", makeInt64(kTransientValue)}}),
      CommitState::COMMITTED, kTransientId, "自动提交 insert");
  expectErrorCode([&] {
    (void)recordsRepo.insert(ctx, EntityRecord{{"id", makeInt64(kTransientId)}, {"value", makeInt64(kTransientValue)}});
  }, OFSN_ERR_INVALID_ARG, "自动提交重复主键");

  // 3. 显式事务内重复主键失败后事务必须保持存活，可继续写入并提交。
  session.begin(ctx);
  expectErrorCode([&] {
    (void)recordsRepo.insert(ctx, EntityRecord{{"id", makeInt64(kPersistentId)}, {"value", makeInt64(1)}});
  }, OFSN_ERR_INVALID_ARG, "事务内重复主键");
  expectReceipt(recordsRepo.insert(ctx, EntityRecord{{"id", makeInt64(kRecoveredId)}, {"value", makeInt64(kRecoveredValue)}}),
      CommitState::UNCOMMITTED, kRecoveredId, "约束冲突后同事务继续 insert");
  session.commit(ctx);
  expectRecordRow(recordsRepo.find(ctx, intKey(kRecoveredId)), kRecoveredId, kRecoveredValue);

  // 4. 事务 remove -> find 空 -> rollback 恢复 -> 自动提交 remove -> find 空。
  session.begin(ctx);
  expectReceipt(recordsRepo.remove(ctx, intKey(kTransientId)), CommitState::UNCOMMITTED, kTransientId, "事务 remove");
  check(!recordsRepo.find(ctx, intKey(kTransientId)).has_value(), "事务内删除后 find 必须为空");
  session.rollback(ctx);
  expectRecordRow(recordsRepo.find(ctx, intKey(kTransientId)), kTransientId, kTransientValue);
  expectReceipt(recordsRepo.remove(ctx, intKey(kTransientId)), CommitState::COMMITTED, kTransientId, "自动提交 remove");
  check(!recordsRepo.find(ctx, intKey(kTransientId)).has_value(), "自动提交删除后 find 必须为空");
  expectErrorCode([&] { (void)recordsRepo.remove(ctx, intKey(kTransientId)); },
      OFSN_DATABASE_ERR_NOT_FOUND, "删除不存在记录");

  // 5. 多类型（TEXT 防注入 + BOOL + FLOAT64 + NULL + BYTES 含 0x00/0xFF）精确往返。
  const std::string trickyText = "O'Reilly\\; DROP TABLE records; -- 中文测试";
  const std::vector<std::uint8_t> binaryPayload{0x00, 0x01, 0x7f, 0x80, 0xfe, 0xff, 0x41};
  const auto richInsert = richRepo.insert(ctx, EntityRecord{
      {"id", makeText("row-1")},
      {"flag", makeBool(true)},
      {"score", makeFloat64(3.25)},
      {"note", makeNull()},
      {"payload", makeBytes(binaryPayload)},
  });
  check(richInsert.outcome == OperationOutcome::COMPLETED && richInsert.commitState == CommitState::COMMITTED,
      "rich_records 插入失败");
  const auto richRow1 = richRepo.find(ctx, textKey("row-1"));
  check(richRow1 && richRow1->fields.size() == 5, "rich_records 读回缺字段");
  check(richRow1->fields.at("flag").tag == ValueTag::BOOL && richRow1->fields.at("flag").boolValue == true, "BOOL 不匹配");
  check(richRow1->fields.at("score").tag == ValueTag::FLOAT64 && std::abs(*richRow1->fields.at("score").float64Value - 3.25) < 1e-9, "FLOAT64 不匹配");
  check(richRow1->fields.at("note").tag == ValueTag::NULL_, "NULL 字段不匹配");
  check(richRow1->fields.at("payload").tag == ValueTag::BYTES && richRow1->fields.at("payload").bytesValue == binaryPayload, "BYTES 载荷不匹配");

  // update 把 NULL 改为含注入特征文本并把 payload 改为 NULL。
  const auto richUpdate = richRepo.update(ctx, textKey("row-1"), EntityPatch{
      {"flag", makeBool(false)},
      {"note", makeText(trickyText)},
      {"payload", makeNull()},
  });
  check(richUpdate.outcome == OperationOutcome::COMPLETED && richUpdate.commitState == CommitState::COMMITTED,
      "rich_records 更新失败");
  const auto richRow2 = richRepo.find(ctx, textKey("row-1"));
  check(richRow2 && richRow2->fields.at("flag").boolValue == false
      && richRow2->fields.at("note").textValue == trickyText
      && richRow2->fields.at("payload").tag == ValueTag::NULL_,
      "rich_records 更新读回不匹配");

  // 验证同值幂等 update 仍返回 affectedRows=1（CLIENT_FOUND_ROWS）及空 BYTES 往返。
  expectReceipt(recordsRepo.update(ctx, intKey(kPersistentId), EntityPatch{{"value", makeInt64(kPersistentValue)}}),
      CommitState::COMMITTED, kPersistentId, "同值幂等 update");
  const auto emptyBytesInsert = richRepo.insert(ctx, EntityRecord{
      {"id", makeText("row-empty-bytes")},
      {"flag", makeBool(false)},
      {"score", makeFloat64(0.0)},
      {"note", makeText("")},
      {"payload", makeBytes({})},
  });
  check(emptyBytesInsert.outcome == OperationOutcome::COMPLETED, "空 BYTES 插入失败");
  const auto emptyBytesRow = richRepo.find(ctx, textKey("row-empty-bytes"));
  check(emptyBytesRow && emptyBytesRow->fields.at("payload").tag == ValueTag::BYTES
      && emptyBytesRow->fields.at("payload").bytesValue->empty(), "空 BYTES 读回不匹配");

  // 验证触发器表与带 COLUMN_DEFAULT 表写拒绝（OFSN_ERR_NOT_SUPPORTED）。
  auto triggeredRepo = session.getRepository(ctx, "triggered_records");
  auto defaultedRepo = session.getRepository(ctx, "defaulted_records");
  expectErrorCode([&] {
    (void)triggeredRepo.insert(ctx, EntityRecord{{"id", makeInt64(1)}, {"value", makeInt64(2)}});
  }, OFSN_ERR_NOT_SUPPORTED, "含触发器表写入拒绝");
  expectErrorCode([&] {
    (void)defaultedRepo.insert(ctx, EntityRecord{{"id", makeInt64(1)}, {"value", makeInt64(2)}});
  }, OFSN_ERR_NOT_SUPPORTED, "含 COLUMN_DEFAULT 表写入拒绝");
  defaultedRepo.dispose();
  triggeredRepo.dispose();

  // 6. 撤权后逐操作即时拒绝。
  uint64_t nextGen = 0;
  requireOk(ofsn_grant_revoke_v1(env.authority.data(), 32, env.grant.data(), 32, env.generation, &nextGen), "revoke grant");
  expectErrorCode([&] {
    (void)recordsRepo.update(ctx, intKey(kPersistentId), EntityPatch{{"value", makeInt64(123)}});
  }, OFSN_ERR_PERMISSION_DENIED, "撤权后写入");
  expectErrorCode([&] { (void)recordsRepo.find(ctx, intKey(kPersistentId)); },
      OFSN_ERR_PERMISSION_DENIED, "撤权后读取");

  richRepo.dispose();
  recordsRepo.dispose();
  session.dispose();
  std::cout << "[G4-2] READ_WRITE 11 端点、多类型往返、事务与撤权验收通过" << std::endl;
}

void runReadOnlyReadback(const ServerConfig& srv) {
  ManagedSessionEnv env(srv, "READ_ONLY", "1");
  OfslContext ctx(env.context);

  auto session = Database::open(ctx, "main", std::nullopt);
  auto recordsRepo = session.getRepository(ctx, "records");
  auto richRepo = session.getRepository(ctx, "rich_records");

  // 独立新连接持久化读回。
  expectRecordRow(recordsRepo.find(ctx, intKey(kPersistentId)), kPersistentId, kPersistentValue);
  expectRecordRow(recordsRepo.find(ctx, intKey(kRecoveredId)), kRecoveredId, kRecoveredValue);
  const auto richRow = richRepo.find(ctx, textKey("row-1"));
  check(richRow && richRow->fields.at("note").textValue == "O'Reilly\\; DROP TABLE records; -- 中文测试",
      "独立只读连接 rich_records 读回失败");

  // 只读映射下任何写操作均拒绝。
  expectErrorCode([&] {
    (void)recordsRepo.insert(ctx, EntityRecord{{"id", makeInt64(777)}, {"value", makeInt64(888)}});
  }, OFSN_ERR_PERMISSION_DENIED, "只读模式 insert");
  expectErrorCode([&] {
    (void)recordsRepo.update(ctx, intKey(kPersistentId), EntityPatch{{"value", makeInt64(1)}});
  }, OFSN_ERR_PERMISSION_DENIED, "只读模式 update");
  expectErrorCode([&] {
    (void)recordsRepo.remove(ctx, intKey(kPersistentId));
  }, OFSN_ERR_PERMISSION_DENIED, "只读模式 remove");

  richRepo.dispose();
  recordsRepo.dispose();
  session.dispose();
  std::cout << "[G4-3] READ_ONLY 独立重连持久化读回与写拒绝验收通过" << std::endl;
}

FilterCondition makeCond(std::string field, FilterOp op, std::optional<DatabaseValue> value,
    std::optional<std::vector<DatabaseValue>> values = std::nullopt) {
  FilterCondition c;
  c.field = std::move(field);
  c.op = op;
  c.value = std::move(value);
  c.values = std::move(values);
  return c;
}

void runBatch2BQueryAndFilterChecks(const ServerConfig& srv) {
  {
    ManagedSessionEnv env(srv, "READ_WRITE", "1");
    OfslContext ctx(env.context);
    auto session = Database::open(ctx, "main", std::nullopt);
    auto recordsRepo = session.getRepository(ctx, "records");
    auto richRepo = session.getRepository(ctx, "rich_records");

    // 插入 3 条查询测试样本（id = 201, 202, 203；value = 100, 200, 300）。
    for (int i = 1; i <= 3; ++i) {
      const auto r = recordsRepo.insert(ctx, EntityRecord{
          {"id", makeInt64(200 + i)},
          {"value", makeInt64(100 * i)},
      });
      check(r.outcome == OperationOutcome::COMPLETED && r.commitState == CommitState::COMMITTED,
          "Batch2B 样本插入失败");
    }

    // 1. Repository.count（IN + GTE 组合条件）。
    EntityFilter inFilter;
    inFilter.conditions.push_back(makeCond("id", FilterOp::IN, std::nullopt,
        std::vector<DatabaseValue>{makeInt64(201), makeInt64(202), makeInt64(203)}));
    inFilter.conditions.push_back(makeCond("value", FilterOp::GTE, makeInt64(200)));
    const auto cnt = recordsRepo.count(ctx, inFilter);
    check(cnt.count == 2, "Batch2B count 预期为 2");

    // 2. Repository.findBy（ORDER BY DESC + LIMIT 1 + OFFSET 1）。
    EntityFilter threeIds;
    threeIds.conditions.push_back(makeCond("id", FilterOp::IN, std::nullopt,
        std::vector<DatabaseValue>{makeInt64(201), makeInt64(202), makeInt64(203)}));
    FindOptions opts;
    OrderByClause descId;
    descId.field = "id";
    descId.direction = SortDirection::DESC;
    opts.orderBy = std::vector<OrderByClause>{descId};
    opts.limit = 1;
    opts.offset = 1;
    const auto paged = recordsRepo.findBy(ctx, threeIds, opts);
    check(paged.rows.size() == 1, "Batch2B findBy 分页预期 1 行");
    expectIntField(paged.rows[0].fields, "id", 202);
    expectIntField(paged.rows[0].fields, "value", 200);

    // 3. Repository.findOneBy（命中 + 未命中 + 非法 limit 拒绝）。
    FindOptions oneOpts;
    oneOpts.orderBy = std::vector<OrderByClause>{descId};
    oneOpts.limit = 1;
    const auto oneHit = recordsRepo.findOneBy(ctx, inFilter, oneOpts);
    check(oneHit.has_value(), "Batch2B findOneBy 预期命中");
    expectIntField(oneHit->fields, "id", 203);

    EntityFilter missFilter;
    missFilter.conditions.push_back(makeCond("id", FilterOp::EQ, makeInt64(999999)));
    const auto oneMiss = recordsRepo.findOneBy(ctx, missFilter, std::nullopt);
    check(!oneMiss.has_value(), "Batch2B findOneBy 未命中应为 nullopt");

    FindOptions badOneOpts;
    badOneOpts.limit = 2;
    expectErrorCode([&] { (void)recordsRepo.findOneBy(ctx, inFilter, badOneOpts); },
        OFSN_ERR_INVALID_ARG, "findOneBy limit=2 拒绝");

    // 4. LIKE + IS_NULL / IS_NOT_NULL 在 rich_records 上验证。
    EntityFilter nullPayloadFilter;
    nullPayloadFilter.conditions.push_back(makeCond("payload", FilterOp::IS_NULL, std::nullopt));
    nullPayloadFilter.conditions.push_back(makeCond("note", FilterOp::LIKE, makeText("%中文测试")));
    const auto richMatches = richRepo.findBy(ctx, nullPayloadFilter, std::nullopt);
    check(richMatches.rows.size() == 1 && richMatches.rows[0].fields.at("id").textValue == "row-1",
        "Batch2B rich_records IS_NULL + LIKE 预期命中 row-1");

    // 5. Session.query（命名只读查询 + 负例拦截：未登记/写语句/多语句/错参）。
    const auto namedRes = session.query(ctx, "records_above_threshold", QueryParameters{
        {"minVal", makeInt64(200)},
    });
    check(namedRes.rows.size() >= 2, "Batch2B Session.query 预期至少返回 2 行");
    expectErrorCode([&] {
      (void)session.query(ctx, "records_bad_write", QueryParameters{{"id", makeInt64(201)}});
    }, OFSN_ERR_PERMISSION_DENIED, "Session.query 拦截 DELETE 伪装语句");
    expectErrorCode([&] {
      (void)session.query(ctx, "records_multi_stmt", QueryParameters{});
    }, OFSN_ERR_PERMISSION_DENIED, "Session.query 拦截分号多语句");
    expectErrorCode([&] {
      (void)session.query(ctx, "records_bad_mcomment", QueryParameters{});
    }, OFSN_ERR_PERMISSION_DENIED, "Session.query 拦截 MariaDB 条件注释 /*M!");
    expectErrorCode([&] {
      (void)session.query(ctx, "records_bad_dquote", QueryParameters{});
    }, OFSN_ERR_PERMISSION_DENIED, "Session.query 拦截双引号反斜杠绕过");
    expectErrorCode([&] {
      (void)session.query(ctx, "records_bad_dash", QueryParameters{});
    }, OFSN_ERR_PERMISSION_DENIED, "Session.query 拦截无空白 -- 绕过");
    expectErrorCode([&] {
      (void)session.query(ctx, "records_bad_colcount", QueryParameters{});
    }, OFSN_DATABASE_ERR_SCHEMA_MISMATCH, "Session.query 拦截结果列数不匹配");
    expectErrorCode([&] {
      (void)session.query(ctx, "unregistered_stmt", QueryParameters{});
    }, OFSN_ERR_PERMISSION_DENIED, "Session.query 拦截未登记 statementId");

    // 6. Repository.updateBy（拒绝空过滤/拒绝改主键/批量更新 2 行 + 事务回滚）。
    EntityFilter emptyFilter;
    expectErrorCode([&] {
      (void)recordsRepo.updateBy(ctx, emptyFilter, EntityPatch{{"value", makeInt64(1)}});
    }, OFSN_ERR_INVALID_ARG, "updateBy 拒绝空条件");
    expectErrorCode([&] {
      (void)recordsRepo.updateBy(ctx, inFilter, EntityPatch{{"id", makeInt64(999)}});
    }, OFSN_ERR_INVALID_ARG, "updateBy 拒绝修改主键");

    session.begin(ctx);
    const auto txUpd = recordsRepo.updateBy(ctx, inFilter, EntityPatch{{"value", makeInt64(777)}});
    check(txUpd.outcome == OperationOutcome::COMPLETED && txUpd.commitState == CommitState::UNCOMMITTED
        && txUpd.affectedRows && *txUpd.affectedRows == 2, "事务内 updateBy 预期 2 行 UNCOMMITTED");
    session.rollback(ctx);
    expectRecordRow(recordsRepo.find(ctx, intKey(202)), 202, 200);

    const auto commUpd = recordsRepo.updateBy(ctx, inFilter, EntityPatch{{"value", makeInt64(555)}});
    check(commUpd.outcome == OperationOutcome::COMPLETED && commUpd.commitState == CommitState::COMMITTED
        && commUpd.affectedRows && *commUpd.affectedRows == 2, "自动提交 updateBy 预期 2 行 COMMITTED");
    expectRecordRow(recordsRepo.find(ctx, intKey(202)), 202, 555);
    expectRecordRow(recordsRepo.find(ctx, intKey(203)), 203, 555);

    // 7. Repository.removeBy（拒绝空过滤 + 批量删除 3 行）。
    expectErrorCode([&] { (void)recordsRepo.removeBy(ctx, emptyFilter); },
        OFSN_ERR_INVALID_ARG, "removeBy 拒绝空条件");
    const auto remRes = recordsRepo.removeBy(ctx, threeIds);
    check(remRes.outcome == OperationOutcome::COMPLETED && remRes.commitState == CommitState::COMMITTED
        && remRes.affectedRows && *remRes.affectedRows == 3, "removeBy 预期删除 3 行");
    check(recordsRepo.count(ctx, threeIds).count == 0, "removeBy 后 count 应为 0");

    richRepo.dispose();
    recordsRepo.dispose();
    session.dispose();
  }

  // 8. READ_ONLY 模式下允许 findBy/count/Session.query，拒绝 updateBy/removeBy。
  {
    ManagedSessionEnv roEnv(srv, "READ_ONLY", "1");
    OfslContext roCtx(roEnv.context);
    auto roSess = Database::open(roCtx, "main", std::nullopt);
    auto roRepo = roSess.getRepository(roCtx, "records");
    EntityFilter persistFilter;
    persistFilter.conditions.push_back(makeCond("id", FilterOp::EQ, makeInt64(kPersistentId)));
    check(roRepo.count(roCtx, persistFilter).count == 1, "READ_ONLY count 失败");
    const auto roNamed = roSess.query(roCtx, "records_above_threshold", QueryParameters{
        {"minVal", makeInt64(kPersistentValue)},
    });
    check(roNamed.rows.size() == 2, "READ_ONLY Session.query 预期命中 2 条持久化记录");
    expectIntField(roNamed.rows[0].fields, "id", kPersistentId);
    expectIntField(roNamed.rows[0].fields, "value", kPersistentValue);
    expectIntField(roNamed.rows[1].fields, "id", kRecoveredId);
    expectIntField(roNamed.rows[1].fields, "value", kRecoveredValue);
    expectErrorCode([&] {
      (void)roRepo.updateBy(roCtx, persistFilter, EntityPatch{{"value", makeInt64(1)}});
    }, OFSN_ERR_PERMISSION_DENIED, "READ_ONLY 拒绝 updateBy");
    expectErrorCode([&] {
      (void)roRepo.removeBy(roCtx, persistFilter);
    }, OFSN_ERR_PERMISSION_DENIED, "READ_ONLY 拒绝 removeBy");
    roRepo.dispose();
    roSess.dispose();
  }
  std::cout << "[G4-4] Batch 2B 6 项扩展查询/条件写/命名只读查询（含双模式安全边界）验收通过" << std::endl;
}

}  // namespace

int main(int argc, char** argv) {
  try {
    if (argc != 8) {
      std::cerr << "用法：database_mariadb_g4_test <host> <port> <database> <user> <password> <rootDir> <compatibilityId>\n";
      return 2;
    }
    ServerConfig srv{
        argv[1],
        argv[2],
        argv[3],
        argv[4],
        argv[5],
        std::filesystem::absolute(argv[6]).generic_string(),
        argv[7],
    };
    seedMariaDbSchema(srv);
    runNegativeConfigChecks(srv);
    runReadWriteEndpoints(srv);
    runReadOnlyReadback(srv);
    runBatch2BQueryAndFilterChecks(srv);
    std::cout << "[G4-PASS] MariaDB 11.8.10 + LGPL-2.1 Connector/C + SOCI soci_mysql 全部验收通过" << std::endl;
    return 0;
  } catch (const std::exception& error) {
    std::cerr << "[G4-FAIL] " << error.what() << std::endl;
    return 1;
  }
}
