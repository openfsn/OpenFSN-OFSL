// @aiep ofsl-database-plan-0008-v2-18-pool-ddl-and-compression#feature/v218-database-expansion
#ifndef OPENFSN_OFSL_CPP_CORE_DATABASE_MANAGED_COMMON_HPP_
#define OPENFSN_OFSL_CPP_CORE_DATABASE_MANAGED_COMMON_HPP_

// 受管 DDL、批量 DML、游标、保存点与聚合共用的无副作用辅助：Json 读取、标识符校验、
// 字面量渲染，以及在会话 SOCI 连接上执行 Core 生成的 SQL（SQLite 由 Authorizer 兜底）。
#include "database_filter_sql.hpp"
#include "database_internal.h"

#include <soci/row.h>

#include <cstdint>
#include <functional>
#include <string>
#include <string_view>
#include <vector>

namespace ofsl::database {

// 生成式 canonical 编码器（定义在生成的 C ABI 胶水中）。
ofsn_status_t generatedCanonicalEncodeSchemaMigrationResult(const Json&, std::uint8_t*, std::uint64_t,
    std::uint64_t*, const ofstd::JsonBudget&) noexcept;
ofsn_status_t generatedCanonicalEncodeSchemaTableInfo(const Json&, std::uint8_t*, std::uint64_t,
    std::uint64_t*, const ofstd::JsonBudget&) noexcept;
ofsn_status_t generatedCanonicalEncodeSchemaTableListResult(const Json&, std::uint8_t*, std::uint64_t,
    std::uint64_t*, const ofstd::JsonBudget&) noexcept;
ofsn_status_t generatedCanonicalEncodeAggregateResult(const Json&, std::uint8_t*, std::uint64_t,
    std::uint64_t*, const ofstd::JsonBudget&) noexcept;
ofsn_status_t generatedCanonicalEncodeBatchMutationResult(const Json&, std::uint8_t*, std::uint64_t,
    std::uint64_t*, const ofstd::JsonBudget&) noexcept;
ofsn_status_t generatedCanonicalEncodeBatchOperationResult(const Json&, std::uint8_t*, std::uint64_t,
    std::uint64_t*, const ofstd::JsonBudget&) noexcept;
ofsn_status_t generatedCanonicalEncodeCursorPage(const Json&, std::uint8_t*, std::uint64_t,
    std::uint64_t*, const ofstd::JsonBudget&) noexcept;

namespace managed_ext {

// 枚举取值与 DSL 中 SchemaColumnType / SchemaCheckOp / SchemaAlterOp / AggregateOp 一一对应。
enum ColumnType : int { kInt64 = 1, kUInt64, kFloat64, kBool, kText, kVarchar, kBytes, kDecimal, kDate, kUtcDateTime };
enum CheckOp : int { kEq = 1, kNe, kLt, kLte, kGt, kGte, kIn, kIsNull, kIsNotNull, kAnd, kOr, kNot };

constexpr std::int32_t kOutcomeCompleted = 1;
constexpr std::int32_t kCommitUncommitted = 1;
constexpr std::int32_t kCommitCommitted = 2;

// ---- Json 读取（兼容有符号/无符号整数表示） ----
const Json* member(const Json& object, std::string_view name) noexcept;
bool isNull(const Json* value) noexcept;
bool readString(const Json* value, std::string* output);
bool readInt(const Json* value, std::int64_t* output) noexcept;
bool readUInt(const Json* value, std::uint64_t* output) noexcept;
bool readBool(const Json* value, bool* output) noexcept;
Json u64(std::uint64_t value);

// ---- 标识符与方言 ----
// 通用标识符（保存点名/聚合别名）：ASCII 字母/下划线开头，其后字母数字下划线，长度 1..64；禁止 sqlite_ / _ofsl_ 保留前缀。
bool validIdentifier(std::string_view name) noexcept;
// 受管 DDL 标识符（表名/列名/索引名/约束名）：严格仅允许小写 ASCII 字母/数字/下划线，长度 1..64；消除跨后端大小写漂移。
bool validLowerIdentifier(std::string_view name) noexcept;
SqlDialect dialectOf(const ofsn_database_session_t& session) noexcept;
std::string quote(SqlDialect dialect, std::string_view identifier);

// ---- DatabaseValue 字面量 ----
// 仅渲染经过类型校验的字面量（整数/有限浮点/布尔/合规 Decimal(38,10)/转义文本/十六进制字节），拒绝控制字符与非 UTF-8。
ofsn_status_t renderLiteral(const Json& value, std::string* output);
bool readValueTag(const Json& value, std::int32_t* tag) noexcept;

// ---- 执行 Core 生成的 SQL ----
using RowCallback = std::function<bool(const soci::row&)>;
// role 仅对 SQLite 生效；onRow 返回 false 表示提前结束。affected 可为空；bindings 为可选命名参数绑定。
ofsn_status_t runGeneratedSqlOn(ofsn_database_session_t& session, soci::session& connection,
    const Deadline& deadline, SqlRole role, const std::string& sql, const RowCallback* onRow, long long* affected,
    const RepositoryParameterBindings* bindings = nullptr,
    const runtime::DatabaseOperationTarget* target = nullptr,
    const std::vector<const runtime::DatabaseField*>* filterFields = nullptr) noexcept;
ofsn_status_t runGeneratedSql(ofsn_database_session_t& session, const Deadline& deadline, SqlRole role,
    const std::string& sql, const RowCallback* onRow, long long* affected,
    const RepositoryParameterBindings* bindings = nullptr,
    const runtime::DatabaseOperationTarget* target = nullptr,
    const std::vector<const runtime::DatabaseField*>* filterFields = nullptr) noexcept;
// 将 soci::row 单元格转成文本（dt_date 统一规范化为 ISO-8601 UTC）；NULL 返回 false。
bool rowCell(const soci::row& row, std::size_t index, std::string* output);

// 会话级前置检查：连接有效、可写（需要写时）。
ofsn_status_t requireUsable(const ofsn_database_session_t& session, bool needWritable) noexcept;
// 若调用方未持有事务则开启受管事务；owned 记录是否由本函数开启。
ofsn_status_t beginOwnedTransaction(ofsn_database_session_t& session, const Deadline& deadline, bool* owned) noexcept;
ofsn_status_t finishOwnedTransaction(ofsn_database_session_t& session, const Deadline& deadline, bool owned,
    ofsn_status_t result) noexcept;

}  // namespace managed_ext
}  // namespace ofsl::database

#endif
