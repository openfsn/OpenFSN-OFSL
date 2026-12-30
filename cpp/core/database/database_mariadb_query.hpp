#ifndef OPENFSN_OFSL_CPP_CORE_DATABASE_MARIADB_QUERY_HPP_
#define OPENFSN_OFSL_CPP_CORE_DATABASE_MARIADB_QUERY_HPP_

// MariaDB 后端结构化查询、条件写与命名只读查询（沿原版 SOCI 4.1.4 soci_mysql）。
#include "database_repository_mutation.hpp"

#include <cstdint>

namespace ofsl::database {

ofsn_status_t runMariaDbRepositoryFindBySql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& filterJson, const Json& optionsJson,
    bool singleRowMode, Json* resultOut) noexcept;

ofsn_status_t runMariaDbRepositoryCountSql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& filterJson,
    std::uint64_t* countOut) noexcept;

ofsn_status_t runMariaDbRepositoryUpdateBySql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& filterJson, const Json& patchJson,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept;

ofsn_status_t runMariaDbRepositoryRemoveBySql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& filterJson,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept;

ofsn_status_t runMariaDbSessionQuerySql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& parametersJson,
    Json* resultOut) noexcept;

}  // namespace ofsl::database

#endif
