// @aiep ofsl-database-trusted-native-host#feature/public-consumer
// 独立进程只包含安装包公开头；调用方分别以 write 和 read 启动并复用同一目录。
#include "ofsn_authority.h"
#include "ofsn_database.h"
#include "ofsn_policy.h"
#include "Database.hpp"
#include <array>
#include <chrono>
#include <cstdint>
#include <filesystem>
#include <iostream>
#include <map>
#include <optional>
#include <stdexcept>
#include <string>
#include <utility>

namespace {
using namespace openfsn::database;
using Token = std::array<uint8_t,32>;
constexpr std::int64_t kPersistentId = 9007199254740993LL;
constexpr std::int64_t kInitialValue = 9007199254740994LL;
constexpr std::int64_t kPersistentValue = 9007199254740995LL;
constexpr std::int64_t kTransientId = 9007199254740996LL;
constexpr std::int64_t kTransientValue = 9007199254740997LL;
const std::string uri = "datafile://database/db.sqlite3";
const std::string actions = "[\"database.execute\",\"database.open\",\"database.query\",\"database.transaction\"]";
const uint8_t* bytes(const std::string& value) { return reinterpret_cast<const uint8_t*>(value.data()); }
void ok(ofsn_status_t status, const char* label) {
  if (status != OFSN_OK) throw std::runtime_error(std::string(label) + ": " + std::to_string(status));
}
std::string quote(const std::string& value) {
  std::string out = "\"";
  for (unsigned char c : value) {
    if (c < 32) throw std::runtime_error("路径包含控制字符");
    if (c == '\\' || c == '"') out += '\\';
    out += static_cast<char>(c);
  }
  return out + '"';
}
std::string field(const std::string& json, const char* key) {
  const auto prefix = std::string("\"") + key + "\":\"";
  const auto start = json.find(prefix);
  if (start == std::string::npos) throw std::runtime_error("管理结果缺字段");
  const auto value = start + prefix.size(); const auto end = json.find('"',value);
  if (end == std::string::npos) throw std::runtime_error("管理结果格式无效");
  return json.substr(value,end-value);
}
uint64_t now() {
  return static_cast<uint64_t>(std::chrono::duration_cast<std::chrono::milliseconds>(
      std::chrono::system_clock::now().time_since_epoch()).count());
}
DatabaseValue int64Value(std::int64_t value) {
  DatabaseValue result{};
  result.tag = ValueTag::INT64;
  result.int64Value = value;
  return result;
}
EntityId entityId(std::int64_t value) {
  EntityId result{};
  result.key.emplace("id", int64Value(value));
  return result;
}
void expectIntegerField(const std::map<std::string, DatabaseValue>& fields,
    const char* fieldId, std::int64_t expected) {
  const auto found = fields.find(fieldId);
  if (found == fields.end() || found->second.tag != ValueTag::INT64
      || !found->second.int64Value || *found->second.int64Value != expected)
    throw std::runtime_error(std::string("实体整数值不匹配：") + fieldId);
}
void expectRow(const std::optional<EntityRow>& row, std::int64_t id, std::int64_t value) {
  if (!row || row->fields.size() != 2) throw std::runtime_error("实体行缺失或字段数不符");
  expectIntegerField(row->fields, "id", id);
  expectIntegerField(row->fields, "value", value);
}
void expectReceipt(const EntityMutationResult& receipt, CommitState expectedCommitState,
    std::int64_t id, const char* operation) {
  if (receipt.outcome != OperationOutcome::COMPLETED || receipt.commitState != expectedCommitState
      || !receipt.affectedRows || *receipt.affectedRows != 1 || !receipt.id || receipt.id->key.size() != 1)
    throw std::runtime_error(std::string(operation) + " 回执状态不符");
  expectIntegerField(receipt.id->key, "id", id);
}
}

int main(int argc, char** argv) {
  try {
    if (argc != 4) throw std::runtime_error("参数：write|read 根目录 catalog compatibilityId");
    const std::string mode = argv[1], root = std::filesystem::absolute(argv[2]).generic_string(), compatibility = argv[3];
    if (mode != "write" && mode != "read") throw std::runtime_error("未知模式");
#if defined(_WIN32)
    const char* provider = "windows-native-file-v1";
#else
    const char* provider = "linux-native-file-v1";
#endif
    // 运行前置：受信 Native fixture 须预建文件、设置 PRAGMA user_version=1，并创建 STRICT records(id INTEGER PRIMARY KEY,value INTEGER NOT NULL)；本消费者只调用公开 SDK。
    const std::string catalog =
        "{\"entities\":[{\"id\":\"records\",\"tableId\":\"records\",\"fields\":["
        "{\"id\":\"id\",\"columnId\":\"id\",\"tag\":\"INT64\",\"nullable\":\"0\",\"generated\":\"0\",\"readOnly\":\"0\"},"
        "{\"id\":\"value\",\"columnId\":\"value\",\"tag\":\"INT64\",\"nullable\":\"0\",\"generated\":\"0\",\"readOnly\":\"0\"}],"
        "\"primaryKey\":[\"id\"],\"relations\":[]}],\"tables\":[{\"id\":\"records\",\"physicalName\":\"records\",\"kind\":\"TABLE\",\"columns\":["
        "{\"id\":\"id\",\"physicalName\":\"id\",\"tag\":\"INT64\",\"nullable\":\"0\",\"generated\":\"0\"},"
        "{\"id\":\"value\",\"physicalName\":\"value\",\"tag\":\"INT64\",\"nullable\":\"0\",\"generated\":\"0\"}],"
        "\"primaryKey\":[\"id\"],\"foreignKeys\":[],\"indexes\":[]}],\"statements\":[],\"migrations\":[],"
        "\"sequences\":[],\"routines\":[],\"blobs\":[]}";
    const std::string config = "{\"schemaVersion\":\"1\",\"targetId\":\"public-db\",\"limits\":{},\"providerId\":" + quote(provider)
        + ",\"roots\":[{\"rootId\":\"root\",\"resourceDomain\":\"database\",\"uriRoot\":\"datafile://database\",\"nativePath\":" + quote(root)
        + "}],\"initialization\":{\"mode\":\"new_volatile_epoch\"},\"databaseMappings\":[{\"logicalDatabaseId\":\"main\",\"resourceDomain\":\"database\",\"rootId\":\"root\",\"uri\":" + quote(uri)
        + ",\"accessMode\":" + quote(mode == "write" ? "READ_WRITE" : "READ_ONLY")
        + ",\"schemaVersion\":\"1\",\"catalog\":" + catalog + "}]}";
    const auto mappingStart = config.find("{\"logicalDatabaseId\"");
    const auto mappingEnd = config.find("}]}",mappingStart);
    if (mappingStart == std::string::npos || mappingEnd == std::string::npos) throw std::runtime_error("测试映射编码无效");
    const auto mapping = config.substr(mappingStart,mappingEnd-mappingStart+1);
    const auto duplicate = config.substr(0,mappingEnd+1) + "," + mapping + config.substr(mappingEnd+1);
    const auto unknown = config.substr(0,mappingEnd) + ",\"unexpected\":\"1\"" + config.substr(mappingEnd);
    const std::string schemaVersionMember = ",\"schemaVersion\":\"1\"";
    const auto mappingPrefix = mapping.find(schemaVersionMember);
    if (mappingPrefix == std::string::npos) throw std::runtime_error("schemaVersion 测试映射无效");
    auto missingVersionMapping = mapping;
    missingVersionMapping.erase(mappingPrefix, schemaVersionMember.size());
    const auto versionValue = mappingPrefix + schemaVersionMember.find("\"1\"") + 1;
    auto zeroVersionMapping = mapping;
    zeroVersionMapping.replace(versionValue, 1, "0");
    auto overRangeVersionMapping = mapping;
    overRangeVersionMapping.replace(versionValue, 1, "4294967296");
    const std::string catalogMember = ",\"catalog\":" + catalog;
    const auto catalogPrefix = mapping.find(catalogMember);
    if (catalogPrefix == std::string::npos) throw std::runtime_error("catalog 测试映射无效");
    auto missingCatalogMapping = mapping;
    missingCatalogMapping.erase(catalogPrefix, catalogMember.size());
    const auto withMapping = [&](const std::string& replacement) {
      return config.substr(0,mappingStart) + replacement + config.substr(mappingEnd+1);
    };
    const std::array<std::string,6> malformed{duplicate,unknown,withMapping(missingCatalogMapping),
        withMapping(missingVersionMapping),withMapping(zeroVersionMapping),withMapping(overRangeVersionMapping)};
    for (const auto& bad : malformed) {
      Token untouched; untouched.fill(0xa5); uint64_t badLength = 777;
      const auto status = ofsn_trusted_application_authority_create_v1(bytes(bad),bad.size(),untouched.data(),32,&badLength);
      if (status != OFSN_ERR_INVALID_ARG || untouched[0] != 0xa5 || badLength != 777)
        throw std::runtime_error("非法映射未原子拒绝");
    }
    Token authority{}, owner{}, grant{}; uint64_t length = 0, generation = 0;
    ok(ofsn_trusted_application_authority_create_v1(bytes(config),config.size(),authority.data(),32,&length),"create authority");
    std::array<uint8_t,4096> buffer{};
    ok(ofsn_policy_query_v1(authority.data(),32,buffer.data(),buffer.size(),&length),"query policy");
    const std::string state(reinterpret_cast<char*>(buffer.data()),static_cast<size_t>(length));
    const auto epoch = field(state,"policyEpoch"), manager = field(state,"managerEpoch");
    const auto time = now();
    const std::string principal = "\"issuer\":\"issuer\",\"audience\":\"audience\",\"applicationId\":\"app\",\"subjectId\":\"subject\",\"tenantId\":null";
    const std::string group = "33333333-3333-3333-3333-333333333333";
    const std::string snapshot = "{\"schemaVersion\":\"1\",\"targetId\":\"public-db\",\"policyEpoch\":" + quote(epoch)
        + ",\"revision\":\"2\",\"catalog\":{\"schemaVersion\":\"1\",\"compatibilityId\":" + quote(compatibility)
        + "},\"groups\":[{\"id\":" + quote(group) + ",\"revision\":\"1\",\"displayName\":\"测试\",\"description\":\"\",\"actions\":" + actions
        + "}],\"bindings\":[{\"id\":\"44444444-4444-4444-4444-444444444444\",\"revision\":\"1\",\"principal\":{" + principal
        + ",\"session\":{\"mode\":\"exact\",\"sessionId\":\"session\"}},\"groupId\":" + quote(group)
        + ",\"resource\":{\"kind\":\"filesystem\",\"resourceDomain\":\"database\",\"rootId\":\"root\",\"uri\":" + quote(uri)
        + ",\"scopeKind\":\"exact\"},\"effect\":\"allow\",\"validUntilMs\":" + quote(std::to_string(time+300000))
        + "}],\"retiredIds\":{\"groups\":[],\"bindings\":[]}}";
    const std::string publication = "{\"schemaVersion\":\"1\",\"targetId\":\"public-db\",\"policyEpoch\":" + quote(epoch)
        + ",\"managerEpoch\":" + quote(manager) + ",\"candidateId\":\"66666666-6666-6666-6666-666666666666\",\"operationId\":" + quote(manager+":1")
        + ",\"operationSequence\":\"1\",\"expectedRevision\":\"1\",\"snapshot\":" + snapshot + "}";
    ok(ofsn_policy_publish_v1(authority.data(),32,bytes(publication),publication.size(),buffer.data(),buffer.size(),&length),"publish");
    const std::string identity = "{\"schemaVersion\":\"1\",\"principal\":{" + principal + ",\"sessionId\":\"session\",\"authenticatedAtMs\":"
        + quote(std::to_string(time-100)) + ",\"validUntilMs\":" + quote(std::to_string(time+300000))
        + "},\"resourceDomain\":\"database\",\"maximumContexts\":\"4\"}";
    ok(ofsn_resource_owner_create_managed_v1(authority.data(),32,bytes(identity),identity.size(),owner.data(),32,&length),"create owner");
    ok(ofsn_grant_issue_v1(authority.data(),32,owner.data(),32,uri.data(),uri.size(),OFSN_GRANT_SCOPE_EXACT,bytes(actions),actions.size(),time+60000,grant.data(),32,&length,&generation),"grant");
    ofsn_context_t* context = nullptr;
    ok(ofsn_verified_context_bind_v1(authority.data(),32,owner.data(),32,grant.data(),32,generation,&context),"bind context");
    using namespace openfsn::database;
    OfslContext sdkContext(context);
    int32_t filesystemAllowed = 1;
    ok(ofsn_context_has_permission(context,"filesystem.read",15,&filesystemAllowed),"检查 unit 隔离");
    if (filesystemAllowed != 0) throw std::runtime_error("database grant 不得授予 filesystem");
    const auto denied = [](auto&& action) {
      try { action(); } catch (const OFSLError& error) { if (error.code == OFSN_ERR_PERMISSION_DENIED) return; throw; }
      throw std::runtime_error("操作未按权限拒绝");
    };
    denied([&] { (void)Database::open(sdkContext,"missing",std::nullopt); });
    auto session = Database::open(sdkContext,"main",std::nullopt);
    auto repository = session.getRepository(sdkContext,"records");
    Token other{}, otherGrant{}; uint64_t otherGeneration = 0;
    ok(ofsn_resource_owner_create_managed_v1(authority.data(),32,bytes(identity),identity.size(),other.data(),32,&length),"other owner");
    ok(ofsn_grant_issue_v1(authority.data(),32,other.data(),32,uri.data(),uri.size(),OFSN_GRANT_SCOPE_EXACT,
        bytes(actions),actions.size(),time+60000,otherGrant.data(),32,&length,&otherGeneration),"other grant");
    ofsn_context_t* otherContext = nullptr;
    ok(ofsn_verified_context_bind_v1(authority.data(),32,other.data(),32,otherGrant.data(),32,otherGeneration,&otherContext),"other context");
    denied([&] { (void)repository.find(OfslContext(otherContext),entityId(kPersistentId)); });
    ok(ofsn_verified_context_destroy_v1(other.data(),32,&otherContext),"destroy other context");
    ok(ofsn_resource_owner_shutdown_v1(other.data(),32),"shutdown other owner");
    if (mode == "write") {
      session.begin(sdkContext);
      EntityRecord firstRecord{{"id",int64Value(kPersistentId)}, {"value",int64Value(kInitialValue)}};
      expectReceipt(repository.insert(sdkContext,std::move(firstRecord)),CommitState::UNCOMMITTED,kPersistentId,"事务插入");
      EntityPatch update{{"value",int64Value(kPersistentValue)}};
      expectReceipt(repository.update(sdkContext,entityId(kPersistentId),std::move(update)),
          CommitState::UNCOMMITTED,kPersistentId,"事务更新");
      expectRow(repository.find(sdkContext,entityId(kPersistentId)),kPersistentId,kPersistentValue);
      session.commit(sdkContext);
      expectRow(repository.find(sdkContext,entityId(kPersistentId)),kPersistentId,kPersistentValue);

      EntityRecord secondRecord{{"id",int64Value(kTransientId)}, {"value",int64Value(kTransientValue)}};
      expectReceipt(repository.insert(sdkContext,std::move(secondRecord)),
          CommitState::COMMITTED,kTransientId,"自动提交插入");
      session.begin(sdkContext);
      expectReceipt(repository.remove(sdkContext,entityId(kTransientId)),
          CommitState::UNCOMMITTED,kTransientId,"事务删除");
      if (repository.find(sdkContext,entityId(kTransientId))) throw std::runtime_error("事务内删除后仍可读取");
      session.rollback(sdkContext);
      expectRow(repository.find(sdkContext,entityId(kTransientId)),kTransientId,kTransientValue);
      expectReceipt(repository.remove(sdkContext,entityId(kTransientId)),
          CommitState::COMMITTED,kTransientId,"自动提交删除");
      if (repository.find(sdkContext,entityId(kTransientId))) throw std::runtime_error("删除后实体仍存在");
    } else {
      expectRow(repository.find(sdkContext,entityId(kPersistentId)),kPersistentId,kPersistentValue);
      EntityPatch unauthorizedUpdate{{"value",int64Value(kPersistentValue + 1)}};
      denied([&] { (void)repository.update(sdkContext,entityId(kPersistentId),unauthorizedUpdate); });
    }
    uint64_t nextGeneration = 0;
    ok(ofsn_grant_revoke_v1(authority.data(),32,grant.data(),32,generation,&nextGeneration),"revoke");
    if (mode == "write") {
      EntityPatch revokedUpdate{{"value",int64Value(kPersistentValue + 2)}};
      denied([&] { (void)repository.update(sdkContext,entityId(kPersistentId),revokedUpdate); });
    } else denied([&] { (void)repository.find(sdkContext,entityId(kPersistentId)); });
    repository.dispose();
    session.dispose();
    ok(ofsn_verified_context_destroy_v1(owner.data(),32,&context),"destroy context");
    ok(ofsn_resource_owner_shutdown_v1(owner.data(),32),"shutdown owner");
    ok(ofsn_host_authority_shutdown_v1(authority.data(),32),"shutdown authority");
    std::cout << "public database " << mode << " passed\n"; return 0;
  } catch (const std::exception& error) { std::cerr << error.what() << '\n'; return 1; }
}
