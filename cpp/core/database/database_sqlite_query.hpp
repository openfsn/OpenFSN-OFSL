#ifndef OPENFSN_OFSL_CPP_CORE_DATABASE_SQLITE_QUERY_HPP_
#define OPENFSN_OFSL_CPP_CORE_DATABASE_SQLITE_QUERY_HPP_

// SQLite 后端结构化查询、条件写与命名只读查询（沿原版 SOCI 4.1.4）。
#include "database_repository_mutation.hpp"

#include <cstdint>

namespace ofsl::database {

namespace sqlite_query_internal {

inline bool supportedSqliteTag(runtime::DatabaseValueTag tag) noexcept {
  return tag == runtime::DatabaseValueTag::Bool || tag == runtime::DatabaseValueTag::Int64
      || tag == runtime::DatabaseValueTag::UInt64 || tag == runtime::DatabaseValueTag::Float64
      || repositoryIsTextTag(tag) || tag == runtime::DatabaseValueTag::Bytes;
}

}  // namespace sqlite_query_internal

ofsn_status_t runSqliteRepositoryFindBySql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& filterJson, const Json& optionsJson,
    bool singleRowMode, Json* resultOut) noexcept;

ofsn_status_t runSqliteRepositoryCountSql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& filterJson,
    std::uint64_t* countOut) noexcept;

ofsn_status_t runSqliteRepositoryUpdateBySql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& filterJson, const Json& patchJson,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept;

ofsn_status_t runSqliteRepositoryRemoveBySql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& filterJson,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept;

ofsn_status_t runSqliteSessionQuerySql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& parametersJson,
    Json* resultOut) noexcept;

}  // namespace ofsl::database

#endif
