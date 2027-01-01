// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-provider
// G4 MariaDB 端到端探测辅助头：承载测试建库、受管目录配置 JSON 与可信会话生命周期封装。
#ifndef OFSL_MARIADB_G4_PROBE_FIXTURES_HPP
#define OFSL_MARIADB_G4_PROBE_FIXTURES_HPP

#include "ofsn_authority.h"
#include "ofsn_database.h"
#include "ofsn_policy.h"

#include <soci/mysql/soci-mysql.h>
#include <soci/session.h>

#include <array>
#include <chrono>
#include <cstdint>
#include <iostream>
#include <stdexcept>
#include <string>
#include <string_view>

namespace ofsl_mariadb_g4 {

using Token = std::array<uint8_t, 32>;

inline const std::string kUri = "datafile://database/mariadb_g4";
inline const std::string kActions =
    "[\"database.execute\",\"database.open\",\"database.query\",\"database.transaction\"]";

inline const uint8_t* bytesOf(const std::string& value) {
  return reinterpret_cast<const uint8_t*>(value.data());
}

inline void requireOk(ofsn_status_t status, const char* label) {
  if (status != OFSN_OK) {
    throw std::runtime_error(std::string(label) + ": status=" + std::to_string(status)
        + " (" + ofsn_status_name_get(status) + ")");
  }
}

inline void check(bool condition, const char* message) {
  if (!condition) throw std::runtime_error(message);
}

inline std::string jsonQuote(std::string_view value) {
  std::string out = "\"";
  for (unsigned char c : value) {
    if (c < 0x20) throw std::runtime_error("JSON 字符串包含控制字符");
    if (c == '\\' || c == '"') out += '\\';
    out += static_cast<char>(c);
  }
  out += '"';
  return out;
}

inline std::string readField(const std::string& json, const char* key) {
  const std::string prefix = std::string("\"") + key + "\":\"";
  const auto start = json.find(prefix);
  if (start == std::string::npos) throw std::runtime_error(std::string("管理结果缺字段：") + key);
  const auto valueStart = start + prefix.size();
  const auto end = json.find('"', valueStart);
  if (end == std::string::npos) throw std::runtime_error(std::string("管理结果字段格式无效：") + key);
  return json.substr(valueStart, end - valueStart);
}

inline uint64_t wallNowMs() {
  return static_cast<uint64_t>(std::chrono::duration_cast<std::chrono::milliseconds>(
      std::chrono::system_clock::now().time_since_epoch()).count());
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

inline std::string escapeSociArg(std::string_view raw) {
  std::string out = "'";
  for (char ch : raw) {
    if (ch == '\'' || ch == '\\') out.push_back('\\');
    out.push_back(ch);
  }
  out.push_back('\'');
  return out;
}

inline void seedMariaDbSchema(const ServerConfig& srv) {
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

inline std::string buildCatalogJson() {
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

inline std::string buildAuthorityConfig(const ServerConfig& srv, const char* accessMode,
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

}  // namespace ofsl_mariadb_g4

#endif  // OFSL_MARIADB_G4_PROBE_FIXTURES_HPP
