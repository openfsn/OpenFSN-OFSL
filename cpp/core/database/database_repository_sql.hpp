#ifndef OPENFSN_OFSL_CPP_CORE_DATABASE_REPOSITORY_SQL_HPP_
#define OPENFSN_OFSL_CPP_CORE_DATABASE_REPOSITORY_SQL_HPP_

#include "database_internal.h"

#include <soci/statement.h>
#include <string_view>

namespace ofsl::database {

const Json* repositoryFindMember(const Json& object, std::string_view name) noexcept;
bool repositoryValidBindingName(std::string_view value) noexcept;
bool repositoryIsTextTag(runtime::DatabaseValueTag tag) noexcept;
bool repositoryIsValidDecimalText(std::string_view text) noexcept;

// 先完成所有载荷、类型及字节限额校验，再把拥有值通过 SOCI named use 绑定。
class RepositoryParameterBindings final {
public:
  RepositoryParameterBindings() noexcept;
  ~RepositoryParameterBindings() noexcept;
  RepositoryParameterBindings(RepositoryParameterBindings&&) noexcept;
  RepositoryParameterBindings& operator=(RepositoryParameterBindings&&) noexcept;
  RepositoryParameterBindings(const RepositoryParameterBindings&) = delete;
  RepositoryParameterBindings& operator=(const RepositoryParameterBindings&) = delete;

  ofsn_status_t initialize(const std::vector<runtime::DatabaseValueDefinition>& definitions,
      const Json& values, const Limits& limits,
      const std::vector<std::string>& bindingNames = {},
      ofsn_status_t limitExceededStatus = OFSN_ERR_RESOURCE_EXHAUSTED) noexcept;
  void exchange(soci::statement& statement, soci::session& connection) const;
  std::uint64_t bindBytes() const noexcept { return bindBytes_; }

private:
  struct Value;
  std::vector<std::unique_ptr<Value>> values_;
  std::uint64_t bindBytes_ = 0;
};

// 识别 typed canonical JSON 整数及规范十进制字符串，不经 double 或有损中间值。
bool repositoryReadSignedInteger(const Json& value, std::int64_t* output) noexcept;
bool repositoryReadUnsignedInteger(const Json& value, std::uint64_t* output) noexcept;

using RepositoryStatementExchange = void (*)(soci::statement&, void*);
using RepositoryStatementConsumer = ofsn_status_t (*)(soci::statement&, bool, void*);

// 物理标识符只接受 Runtime 已验证的 ASCII SQLite 名称，不处理调用方 SQL。
std::string quoteRepositorySqliteIdentifier(std::string_view physicalName);
// 追加按完整登记主键顺序排列的 WHERE 谓词；bindingNames 为不带冒号的 SOCI 名称。
ofsn_status_t appendRepositoryPrimaryKeyPredicate(const runtime::DatabaseOperationTarget& target,
    const std::vector<const runtime::DatabaseField*>& orderedKeyFields,
    const std::vector<std::string>& bindingNames, std::string* sql) noexcept;
// 调用方须在同一 SOCI 租约、已建立的数据库事务/snapshot 和 active busy deadline 内使用。
ofsn_status_t verifyRepositoryPrimaryKeySchema(ofsn_database_session_t& session, const Deadline& deadline,
    NativeBusyDeadline& busy, const runtime::DatabaseOperationTarget& target,
    const std::vector<const runtime::DatabaseField*>& orderedKeyFields) noexcept;
ofsn_status_t verifyRepositoryPrimaryKeySchema(ofsn_database_session_t& session, soci::session& connection,
    const Deadline& deadline, NativeBusyDeadline& busy, const runtime::DatabaseOperationTarget& target,
    const std::vector<const runtime::DatabaseField*>& orderedKeyFields) noexcept;

// find 与仅主键标量查询共用同一授权 role、SOCI statement、物理主键证明及 read snapshot。
ofsn_status_t runRepositoryPrimaryKeySelectSql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target,
    const std::vector<const runtime::DatabaseField*>& orderedKeyFields, const std::string& sql,
    const RepositoryParameterBindings& bindings, RepositoryStatementExchange exchange,
    RepositoryStatementConsumer consume, void* state) noexcept;
ofsn_status_t runRepositoryPrimaryKeySelectSql(ofsn_database_session_t& session, soci::session& connection,
    const Deadline& deadline, const runtime::DatabaseOperationTarget& target,
    const std::vector<const runtime::DatabaseField*>& orderedKeyFields, const std::string& sql,
    const RepositoryParameterBindings& bindings, RepositoryStatementExchange exchange,
    RepositoryStatementConsumer consume, void* state) noexcept;

// 只查询完整登记主键；返回 EntityRow 或 null。调用方必须已持有 SessionLease，
// 并在 beginDatabaseSessionOperation 的授权票据回调中调用。
ofsn_status_t runRepositoryFindSql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& entityId,
    std::uint64_t maximumResultBytes, Json* entityRow) noexcept;

}  // namespace ofsl::database
#endif
