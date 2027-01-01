// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-provider
// G4 真实 MariaDB 11.8.10 服务端端到端验证：仅经公开 C ABI 与生成 C++ SDK 驱动 11 端点与权限边界。
#include "mariadb_g4_probe_fixtures.hpp"
#include "Database.hpp"

#include <cmath>
#include <cstdint>
#include <filesystem>
#include <iostream>
#include <stdexcept>
#include <string>
#include <utility>

namespace {
using namespace openfsn::database;
using namespace ofsl_mariadb_g4;

constexpr std::int64_t kPersistentId = 9007199254740993LL;
constexpr std::int64_t kInitialValue = 9007199254740994LL;
constexpr std::int64_t kPersistentValue = 9007199254740995LL;
constexpr std::int64_t kTransientId = 9007199254740996LL;
constexpr std::int64_t kTransientValue = 9007199254740997LL;
constexpr std::int64_t kRecoveredId = 9007199254740998LL;
constexpr std::int64_t kRecoveredValue = 9007199254740999LL;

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

DatabaseValue makeText(openfsn::StringView v) {
  DatabaseValue d{};
  d.tag = ValueTag::TEXT;
  d.textValue = openfsn::String(v);
  return d;
}

DatabaseValue makeBytes(openfsn::Bytes v) {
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

openfsn::Map<DatabaseValue> makeMap(std::initializer_list<std::pair<const char*, DatabaseValue>> entries) {
  openfsn::Map<DatabaseValue> out;
  for (const auto& entry : entries) out.set(entry.first, entry.second);
  return out;
}

const DatabaseValue& requireField(const openfsn::Map<DatabaseValue>& fields, const char* name) {
  const auto* found = fields.find(name);
  check(found != nullptr, "实体字段缺失");
  return *found;
}

EntityId intKey(std::int64_t id) {
  EntityId out{};
  out.key.set("id", makeInt64(id));
  return out;
}

EntityId textKey(openfsn::StringView id) {
  EntityId out{};
  out.key.set("id", makeText(id));
  return out;
}

template <typename T>
T requireSdkOk(openfsn::Result<T>&& res, const char* label) {
  if (!res.ok()) {
    throw std::runtime_error(std::string(label) + ": status=" + std::to_string(res.code())
        + " (" + res.name() + ")");
  }
  if constexpr (!std::is_void_v<T>) return std::move(res.value());
}

void requireSdkOk(const openfsn::Status& status, const char* label) {
  if (!status.ok()) {
    throw std::runtime_error(std::string(label) + ": status=" + std::to_string(status.code())
        + " (" + status.name() + ")");
  }
}

void expectIntField(const openfsn::Map<DatabaseValue>& fields, const char* name, std::int64_t expected) {
  const auto* it = fields.find(name);
  check(it != nullptr && it->tag == ValueTag::INT64
      && it->int64Value.has_value() && *it->int64Value == expected,
      "实体 INT64 字段值不匹配");
}

void expectRecordRow(const openfsn::Optional<EntityRow>& row, std::int64_t id, std::int64_t value) {
  check(row.has_value() && row->fields.size() == 2, "records 实体行缺失或字段数不符");
  expectIntField(row->fields, "id", id);
  expectIntField(row->fields, "value", value);
}

void expectReceipt(const EntityMutationResult& receipt, CommitState expectedCommit, std::int64_t id, const char* label) {
  if (receipt.outcome != OperationOutcome::COMPLETED || receipt.commitState != expectedCommit
      || !receipt.affectedRows.has_value() || *receipt.affectedRows != 1
      || !receipt.id.has_value() || receipt.id->key.size() != 1) {
    throw std::runtime_error(std::string(label) + " 回执字段不符");
  }
  expectIntField(receipt.id->key, "id", id);
}

template <typename Fn>
void expectErrorCode(Fn&& fn, ofsn_status_t expected, const char* label) {
  const auto res = fn();
  if (res.ok()) {
    throw std::runtime_error(std::string(label) + " 未按预期返回错误");
  }
  if (res.code() == expected) return;
  throw std::runtime_error(std::string(label) + " 预期错误码 " + std::to_string(expected)
      + " 实际为 " + std::to_string(res.code()) + " (" + ofsn_status_name_get(res.code()) + ")");
}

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
  expectErrorCode([&] { return Database::open(mismatchCtx, "main", openfsn::nullopt); },
      OFSN_DATABASE_ERR_SCHEMA_MISMATCH, "schemaVersion 不匹配打开");

  std::cout << "[G4-1] 映射安全边界与 schemaVersion 校验通过" << std::endl;
}

void runReadWriteEndpoints(const ServerConfig& srv) {
  ManagedSessionEnv env(srv, "READ_WRITE", "1");
  OfslContext ctx(env.context);

  // 未登记逻辑库名必须拒绝。
  expectErrorCode([&] { return Database::open(ctx, "unknown_db", openfsn::nullopt); },
      OFSN_ERR_PERMISSION_DENIED, "未知逻辑库名");

  auto session = requireSdkOk(Database::open(ctx, "main", openfsn::nullopt), "open main");
  auto recordsRepo = requireSdkOk(session.getRepository(ctx, "records"), "getRepository records");
  auto richRepo = requireSdkOk(session.getRepository(ctx, "rich_records"), "getRepository rich_records");

  // 1. 显式事务 insert -> update -> find -> commit，并验证 > 2^53 INT64 精确往返。
  requireSdkOk(session.begin(ctx), "begin 1");
  expectReceipt(requireSdkOk(recordsRepo.insert(ctx, makeMap({{"id", makeInt64(kPersistentId)}, {"value", makeInt64(kInitialValue)}})), "tx insert"),
      CommitState::UNCOMMITTED, kPersistentId, "事务 insert");
  expectReceipt(requireSdkOk(recordsRepo.update(ctx, intKey(kPersistentId), makeMap({{"value", makeInt64(kPersistentValue)}})), "tx update"),
      CommitState::UNCOMMITTED, kPersistentId, "事务 update");
  expectRecordRow(requireSdkOk(recordsRepo.find(ctx, intKey(kPersistentId)), "tx find"), kPersistentId, kPersistentValue);
  requireSdkOk(session.commit(ctx), "commit 1");
  expectRecordRow(requireSdkOk(recordsRepo.find(ctx, intKey(kPersistentId)), "post-commit find"), kPersistentId, kPersistentValue);

  // 2. 自动提交 insert + 重复主键拒绝（与 SQLite 统一返回 OFSN_ERR_INVALID_ARG）。
  expectReceipt(requireSdkOk(recordsRepo.insert(ctx, makeMap({{"id", makeInt64(kTransientId)}, {"value", makeInt64(kTransientValue)}})), "auto insert"),
      CommitState::COMMITTED, kTransientId, "自动提交 insert");
  expectErrorCode([&] {
    return recordsRepo.insert(ctx, makeMap({{"id", makeInt64(kTransientId)}, {"value", makeInt64(kTransientValue)}}));
  }, OFSN_ERR_INVALID_ARG, "自动提交重复主键");

  // 3. 显式事务内重复主键失败后事务必须保持存活，可继续写入并提交。
  requireSdkOk(session.begin(ctx), "begin 2");
  expectErrorCode([&] {
    return recordsRepo.insert(ctx, makeMap({{"id", makeInt64(kPersistentId)}, {"value", makeInt64(1)}}));
  }, OFSN_ERR_INVALID_ARG, "事务内重复主键");
  expectReceipt(requireSdkOk(recordsRepo.insert(ctx, makeMap({{"id", makeInt64(kRecoveredId)}, {"value", makeInt64(kRecoveredValue)}})), "recover insert"),
      CommitState::UNCOMMITTED, kRecoveredId, "约束冲突后同事务继续 insert");
  requireSdkOk(session.commit(ctx), "commit 2");
  expectRecordRow(requireSdkOk(recordsRepo.find(ctx, intKey(kRecoveredId)), "find recovered"), kRecoveredId, kRecoveredValue);

  // 4. 事务 remove -> find 空 -> rollback 恢复 -> 自动提交 remove -> find 空。
  requireSdkOk(session.begin(ctx), "begin 3");
  expectReceipt(requireSdkOk(recordsRepo.remove(ctx, intKey(kTransientId)), "tx remove"), CommitState::UNCOMMITTED, kTransientId, "事务 remove");
  check(!requireSdkOk(recordsRepo.find(ctx, intKey(kTransientId)), "find removed").has_value(), "事务内删除后 find 必须为空");
  requireSdkOk(session.rollback(ctx), "rollback");
  expectRecordRow(requireSdkOk(recordsRepo.find(ctx, intKey(kTransientId)), "find rolled back"), kTransientId, kTransientValue);
  expectReceipt(requireSdkOk(recordsRepo.remove(ctx, intKey(kTransientId)), "auto remove"), CommitState::COMMITTED, kTransientId, "自动提交 remove");
  check(!requireSdkOk(recordsRepo.find(ctx, intKey(kTransientId)), "find auto removed").has_value(), "自动提交删除后 find 必须为空");
  expectErrorCode([&] { return recordsRepo.remove(ctx, intKey(kTransientId)); },
      OFSN_DATABASE_ERR_NOT_FOUND, "删除不存在记录");

  // 5. 多类型（TEXT 防注入 + BOOL + FLOAT64 + NULL + BYTES 含 0x00/0xFF）精确往返。
  const openfsn::String trickyText("O'Reilly\\; DROP TABLE records; -- 中文测试");
  const openfsn::Bytes binaryPayload{0x00, 0x01, 0x7f, 0x80, 0xfe, 0xff, 0x41};
  const auto richInsert = requireSdkOk(richRepo.insert(ctx, makeMap({
      {"id", makeText("row-1")},
      {"flag", makeBool(true)},
      {"score", makeFloat64(3.25)},
      {"note", makeNull()},
      {"payload", makeBytes(binaryPayload)},
  })), "rich insert");
  check(richInsert.outcome == OperationOutcome::COMPLETED && richInsert.commitState == CommitState::COMMITTED,
      "rich_records 插入失败");
  const auto richRow1 = requireSdkOk(richRepo.find(ctx, textKey("row-1")), "rich find 1");
  check(richRow1.has_value() && richRow1->fields.size() == 5, "rich_records 读回缺字段");
  check(requireField(richRow1->fields, "flag").tag == ValueTag::BOOL
      && requireField(richRow1->fields, "flag").boolValue.has_value()
      && *requireField(richRow1->fields, "flag").boolValue == true, "BOOL 不匹配");
  check(requireField(richRow1->fields, "score").tag == ValueTag::FLOAT64
      && requireField(richRow1->fields, "score").float64Value.has_value()
      && std::abs(*requireField(richRow1->fields, "score").float64Value - 3.25) < 1e-9, "FLOAT64 不匹配");
  check(requireField(richRow1->fields, "note").tag == ValueTag::NULL_, "NULL 字段不匹配");
  check(requireField(richRow1->fields, "payload").tag == ValueTag::BYTES
      && requireField(richRow1->fields, "payload").bytesValue.has_value()
      && *requireField(richRow1->fields, "payload").bytesValue == binaryPayload, "BYTES 载荷不匹配");

  // update 把 NULL 改为含注入特征文本并把 payload 改为 NULL。
  const auto richUpdate = requireSdkOk(richRepo.update(ctx, textKey("row-1"), makeMap({
      {"flag", makeBool(false)},
      {"note", makeText(trickyText)},
      {"payload", makeNull()},
  })), "rich update");
  check(richUpdate.outcome == OperationOutcome::COMPLETED && richUpdate.commitState == CommitState::COMMITTED,
      "rich_records 更新失败");
  const auto richRow2 = requireSdkOk(richRepo.find(ctx, textKey("row-1")), "rich find 2");
  check(richRow2.has_value()
      && requireField(richRow2->fields, "flag").boolValue.has_value()
      && *requireField(richRow2->fields, "flag").boolValue == false
      && requireField(richRow2->fields, "note").textValue.has_value()
      && *requireField(richRow2->fields, "note").textValue == trickyText
      && requireField(richRow2->fields, "payload").tag == ValueTag::NULL_,
      "rich_records 更新读回不匹配");

  // 验证同值幂等 update 仍返回 affectedRows=1（CLIENT_FOUND_ROWS）及空 BYTES 往返。
  expectReceipt(requireSdkOk(recordsRepo.update(ctx, intKey(kPersistentId), makeMap({{"value", makeInt64(kPersistentValue)}})), "idempotent update"),
      CommitState::COMMITTED, kPersistentId, "同值幂等 update");
  const auto emptyBytesInsert = requireSdkOk(richRepo.insert(ctx, makeMap({
      {"id", makeText("row-empty-bytes")},
      {"flag", makeBool(false)},
      {"score", makeFloat64(0.0)},
      {"note", makeText("")},
      {"payload", makeBytes(openfsn::Bytes{})},
  })), "empty bytes insert");
  check(emptyBytesInsert.outcome == OperationOutcome::COMPLETED, "空 BYTES 插入失败");
  const auto emptyBytesRow = requireSdkOk(richRepo.find(ctx, textKey("row-empty-bytes")), "empty bytes find");
  check(emptyBytesRow.has_value() && requireField(emptyBytesRow->fields, "payload").tag == ValueTag::BYTES
      && requireField(emptyBytesRow->fields, "payload").bytesValue->empty(), "空 BYTES 读回不匹配");

  // 验证触发器表与带 COLUMN_DEFAULT 表写拒绝（OFSN_ERR_NOT_SUPPORTED）。
  auto triggeredRepo = requireSdkOk(session.getRepository(ctx, "triggered_records"), "getRepository triggered");
  auto defaultedRepo = requireSdkOk(session.getRepository(ctx, "defaulted_records"), "getRepository defaulted");
  expectErrorCode([&] {
    return triggeredRepo.insert(ctx, makeMap({{"id", makeInt64(1)}, {"value", makeInt64(2)}}));
  }, OFSN_ERR_NOT_SUPPORTED, "含触发器表写入拒绝");
  expectErrorCode([&] {
    return defaultedRepo.insert(ctx, makeMap({{"id", makeInt64(1)}, {"value", makeInt64(2)}}));
  }, OFSN_ERR_NOT_SUPPORTED, "含 COLUMN_DEFAULT 表写入拒绝");
  defaultedRepo.dispose();
  triggeredRepo.dispose();

  // 6. 撤权后逐操作即时拒绝。
  uint64_t nextGen = 0;
  requireOk(ofsn_grant_revoke_v1(env.authority.data(), 32, env.grant.data(), 32, env.generation, &nextGen), "revoke grant");
  expectErrorCode([&] {
    return recordsRepo.update(ctx, intKey(kPersistentId), makeMap({{"value", makeInt64(123)}}));
  }, OFSN_ERR_PERMISSION_DENIED, "撤权后写入");
  expectErrorCode([&] { return recordsRepo.find(ctx, intKey(kPersistentId)); },
      OFSN_ERR_PERMISSION_DENIED, "撤权后读取");

  richRepo.dispose();
  recordsRepo.dispose();
  session.dispose();
  std::cout << "[G4-2] READ_WRITE 11 端点、多类型往返、事务与撤权验收通过" << std::endl;
}

void runReadOnlyReadback(const ServerConfig& srv) {
  ManagedSessionEnv env(srv, "READ_ONLY", "1");
  OfslContext ctx(env.context);

  auto session = requireSdkOk(Database::open(ctx, "main", openfsn::nullopt), "ro open");
  auto recordsRepo = requireSdkOk(session.getRepository(ctx, "records"), "ro records");
  auto richRepo = requireSdkOk(session.getRepository(ctx, "rich_records"), "ro rich_records");

  // 独立新连接持久化读回。
  expectRecordRow(requireSdkOk(recordsRepo.find(ctx, intKey(kPersistentId)), "ro find persistent"), kPersistentId, kPersistentValue);
  expectRecordRow(requireSdkOk(recordsRepo.find(ctx, intKey(kRecoveredId)), "ro find recovered"), kRecoveredId, kRecoveredValue);
  const auto richRow = requireSdkOk(richRepo.find(ctx, textKey("row-1")), "ro find rich");
  check(richRow.has_value()
      && requireField(richRow->fields, "note").textValue.has_value()
      && *requireField(richRow->fields, "note").textValue == openfsn::String("O'Reilly\\; DROP TABLE records; -- 中文测试"),
      "独立只读连接 rich_records 读回失败");

  // 只读映射下任何写操作均拒绝。
  expectErrorCode([&] {
    return recordsRepo.insert(ctx, makeMap({{"id", makeInt64(777)}, {"value", makeInt64(888)}}));
  }, OFSN_ERR_PERMISSION_DENIED, "只读模式 insert");
  expectErrorCode([&] {
    return recordsRepo.update(ctx, intKey(kPersistentId), makeMap({{"value", makeInt64(1)}}));
  }, OFSN_ERR_PERMISSION_DENIED, "只读模式 update");
  expectErrorCode([&] {
    return recordsRepo.remove(ctx, intKey(kPersistentId));
  }, OFSN_ERR_PERMISSION_DENIED, "只读模式 remove");

  richRepo.dispose();
  recordsRepo.dispose();
  session.dispose();
  std::cout << "[G4-3] READ_ONLY 独立重连持久化读回与写拒绝验收通过" << std::endl;
}

FilterCondition makeCond(openfsn::StringView field, FilterOp op, openfsn::Optional<DatabaseValue> value,
    openfsn::Optional<openfsn::Array<DatabaseValue>> values = openfsn::nullopt) {
  FilterCondition c;
  c.field = openfsn::String(field);
  c.op = op;
  c.value = std::move(value);
  c.values = std::move(values);
  return c;
}

void runBatch2BQueryAndFilterChecks(const ServerConfig& srv) {
  {
    ManagedSessionEnv env(srv, "READ_WRITE", "1");
    OfslContext ctx(env.context);
    auto session = requireSdkOk(Database::open(ctx, "main", openfsn::nullopt), "b2b open");
    auto recordsRepo = requireSdkOk(session.getRepository(ctx, "records"), "b2b records");
    auto richRepo = requireSdkOk(session.getRepository(ctx, "rich_records"), "b2b rich");

    // 插入 3 条查询测试样本（id = 201, 202, 203；value = 100, 200, 300）。
    for (int i = 1; i <= 3; ++i) {
      const auto r = requireSdkOk(recordsRepo.insert(ctx, makeMap({
          {"id", makeInt64(200 + i)},
          {"value", makeInt64(100 * i)},
      })), "b2b insert");
      check(r.outcome == OperationOutcome::COMPLETED && r.commitState == CommitState::COMMITTED,
          "Batch2B 样本插入失败");
    }

    // 1. Repository.count（IN + GTE 组合条件）。
    EntityFilter inFilter;
    inFilter.conditions.push(makeCond("id", FilterOp::IN, openfsn::nullopt,
        openfsn::Array<DatabaseValue>{makeInt64(201), makeInt64(202), makeInt64(203)}));
    inFilter.conditions.push(makeCond("value", FilterOp::GTE, makeInt64(200)));
    const auto cnt = requireSdkOk(recordsRepo.count(ctx, inFilter), "b2b count");
    check(cnt.count == 2, "Batch2B count 预期为 2");

    // 2. Repository.findBy（ORDER BY DESC + LIMIT 1 + OFFSET 1）。
    EntityFilter threeIds;
    threeIds.conditions.push(makeCond("id", FilterOp::IN, openfsn::nullopt,
        openfsn::Array<DatabaseValue>{makeInt64(201), makeInt64(202), makeInt64(203)}));
    FindOptions opts;
    OrderByClause descId;
    descId.field = "id";
    descId.direction = SortDirection::DESC;
    opts.orderBy = openfsn::Array<OrderByClause>{descId};
    opts.limit = 1;
    opts.offset = 1;
    const auto paged = requireSdkOk(recordsRepo.findBy(ctx, threeIds, openfsn::Optional<FindOptions>(opts)), "b2b findBy");
    check(paged.rows.size() == 1, "Batch2B findBy 分页预期 1 行");
    expectIntField(paged.rows[0].fields, "id", 202);
    expectIntField(paged.rows[0].fields, "value", 200);

    // 3. Repository.findOneBy（命中 + 未命中 + 非法 limit 拒绝）。
    FindOptions oneOpts;
    oneOpts.orderBy = openfsn::Array<OrderByClause>{descId};
    oneOpts.limit = 1;
    const auto oneHit = requireSdkOk(recordsRepo.findOneBy(ctx, inFilter, openfsn::Optional<FindOptions>(oneOpts)), "b2b findOneBy hit");
    check(oneHit.has_value(), "Batch2B findOneBy 预期命中");
    expectIntField(oneHit->fields, "id", 203);

    EntityFilter missFilter;
    missFilter.conditions.push(makeCond("id", FilterOp::EQ, makeInt64(999999)));
    const auto oneMiss = requireSdkOk(recordsRepo.findOneBy(ctx, missFilter, openfsn::nullopt), "b2b findOneBy miss");
    check(!oneMiss.has_value(), "Batch2B findOneBy 未命中应为 nullopt");

    FindOptions badOneOpts;
    badOneOpts.limit = 2;
    expectErrorCode([&] { return recordsRepo.findOneBy(ctx, inFilter, openfsn::Optional<FindOptions>(badOneOpts)); },
        OFSN_ERR_INVALID_ARG, "findOneBy limit=2 拒绝");

    // 4. LIKE + IS_NULL / IS_NOT_NULL 在 rich_records 上验证。
    EntityFilter nullPayloadFilter;
    nullPayloadFilter.conditions.push(makeCond("payload", FilterOp::IS_NULL, openfsn::nullopt));
    nullPayloadFilter.conditions.push(makeCond("note", FilterOp::LIKE, makeText("%中文测试")));
    const auto richMatches = requireSdkOk(richRepo.findBy(ctx, nullPayloadFilter, openfsn::nullopt), "b2b rich findBy");
    check(richMatches.rows.size() == 1
        && requireField(richMatches.rows[0].fields, "id").textValue.has_value()
        && *requireField(richMatches.rows[0].fields, "id").textValue == openfsn::String("row-1"),
        "Batch2B rich_records IS_NULL + LIKE 预期命中 row-1");

    // 5. Session.query（命名只读查询 + 负例拦截：未登记/写语句/多语句/错参）。
    const auto namedRes = requireSdkOk(session.query(ctx, "records_above_threshold", makeMap({
        {"minVal", makeInt64(200)},
    })), "b2b query");
    check(namedRes.rows.size() >= 2, "Batch2B Session.query 预期至少返回 2 行");
    expectErrorCode([&] {
      return session.query(ctx, "records_bad_write", makeMap({{"id", makeInt64(201)}}));
    }, OFSN_ERR_PERMISSION_DENIED, "Session.query 拦截 DELETE 伪装语句");
    expectErrorCode([&] {
      return session.query(ctx, "records_multi_stmt", QueryParameters{});
    }, OFSN_ERR_PERMISSION_DENIED, "Session.query 拦截分号多语句");
    expectErrorCode([&] {
      return session.query(ctx, "records_bad_mcomment", QueryParameters{});
    }, OFSN_ERR_PERMISSION_DENIED, "Session.query 拦截 MariaDB 条件注释 /*M!");
    expectErrorCode([&] {
      return session.query(ctx, "records_bad_dquote", QueryParameters{});
    }, OFSN_ERR_PERMISSION_DENIED, "Session.query 拦截双引号反斜杠绕过");
    expectErrorCode([&] {
      return session.query(ctx, "records_bad_dash", QueryParameters{});
    }, OFSN_ERR_PERMISSION_DENIED, "Session.query 拦截无空白 -- 绕过");
    expectErrorCode([&] {
      return session.query(ctx, "records_bad_colcount", QueryParameters{});
    }, OFSN_DATABASE_ERR_SCHEMA_MISMATCH, "Session.query 拦截结果列数不匹配");
    expectErrorCode([&] {
      return session.query(ctx, "unregistered_stmt", QueryParameters{});
    }, OFSN_ERR_PERMISSION_DENIED, "Session.query 拦截未登记 statementId");

    // 6. Repository.updateBy（拒绝空过滤/拒绝改主键/批量更新 2 行 + 事务回滚）。
    EntityFilter emptyFilter;
    expectErrorCode([&] {
      return recordsRepo.updateBy(ctx, emptyFilter, makeMap({{"value", makeInt64(1)}}));
    }, OFSN_ERR_INVALID_ARG, "updateBy 拒绝空条件");
    expectErrorCode([&] {
      return recordsRepo.updateBy(ctx, inFilter, makeMap({{"id", makeInt64(999)}}));
    }, OFSN_ERR_INVALID_ARG, "updateBy 拒绝修改主键");

    requireSdkOk(session.begin(ctx), "b2b begin");
    const auto txUpd = requireSdkOk(recordsRepo.updateBy(ctx, inFilter, makeMap({{"value", makeInt64(777)}})), "b2b tx updateBy");
    check(txUpd.outcome == OperationOutcome::COMPLETED && txUpd.commitState == CommitState::UNCOMMITTED
        && txUpd.affectedRows.has_value() && *txUpd.affectedRows == 2, "事务内 updateBy 预期 2 行 UNCOMMITTED");
    requireSdkOk(session.rollback(ctx), "b2b rollback");
    expectRecordRow(requireSdkOk(recordsRepo.find(ctx, intKey(202)), "b2b find 202"), 202, 200);

    const auto commUpd = requireSdkOk(recordsRepo.updateBy(ctx, inFilter, makeMap({{"value", makeInt64(555)}})), "b2b auto updateBy");
    check(commUpd.outcome == OperationOutcome::COMPLETED && commUpd.commitState == CommitState::COMMITTED
        && commUpd.affectedRows.has_value() && *commUpd.affectedRows == 2, "自动提交 updateBy 预期 2 行 COMMITTED");
    expectRecordRow(requireSdkOk(recordsRepo.find(ctx, intKey(202)), "b2b find 202 after"), 202, 555);
    expectRecordRow(requireSdkOk(recordsRepo.find(ctx, intKey(203)), "b2b find 203 after"), 203, 555);

    // 7. Repository.removeBy（拒绝空过滤 + 批量删除 3 行）。
    expectErrorCode([&] { return recordsRepo.removeBy(ctx, emptyFilter); },
        OFSN_ERR_INVALID_ARG, "removeBy 拒绝空条件");
    const auto remRes = requireSdkOk(recordsRepo.removeBy(ctx, threeIds), "b2b removeBy");
    check(remRes.outcome == OperationOutcome::COMPLETED && remRes.commitState == CommitState::COMMITTED
        && remRes.affectedRows.has_value() && *remRes.affectedRows == 3, "removeBy 预期删除 3 行");
    check(requireSdkOk(recordsRepo.count(ctx, threeIds), "b2b count 0").count == 0, "removeBy 后 count 应为 0");

    richRepo.dispose();
    recordsRepo.dispose();
    session.dispose();
  }

  // 8. READ_ONLY 模式下允许 findBy/count/Session.query，拒绝 updateBy/removeBy。
  {
    ManagedSessionEnv roEnv(srv, "READ_ONLY", "1");
    OfslContext roCtx(roEnv.context);
    auto roSess = requireSdkOk(Database::open(roCtx, "main", openfsn::nullopt), "b2b ro open");
    auto roRepo = requireSdkOk(roSess.getRepository(roCtx, "records"), "b2b ro repo");
    EntityFilter persistFilter;
    persistFilter.conditions.push(makeCond("id", FilterOp::EQ, makeInt64(kPersistentId)));
    check(requireSdkOk(roRepo.count(roCtx, persistFilter), "b2b ro count").count == 1, "READ_ONLY count 失败");
    const auto roNamed = requireSdkOk(roSess.query(roCtx, "records_above_threshold", makeMap({
        {"minVal", makeInt64(kPersistentValue)},
    })), "b2b ro query");
    check(roNamed.rows.size() == 2, "READ_ONLY Session.query 预期命中 2 条持久化记录");
    expectIntField(roNamed.rows[0].fields, "id", kPersistentId);
    expectIntField(roNamed.rows[0].fields, "value", kPersistentValue);
    expectIntField(roNamed.rows[1].fields, "id", kRecoveredId);
    expectIntField(roNamed.rows[1].fields, "value", kRecoveredValue);
    expectErrorCode([&] {
      return roRepo.updateBy(roCtx, persistFilter, makeMap({{"value", makeInt64(1)}}));
    }, OFSN_ERR_PERMISSION_DENIED, "READ_ONLY 拒绝 updateBy");
    expectErrorCode([&] {
      return roRepo.removeBy(roCtx, persistFilter);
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
