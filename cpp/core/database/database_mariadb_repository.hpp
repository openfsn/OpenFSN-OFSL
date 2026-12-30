#ifndef OPENFSN_OFSL_CPP_CORE_DATABASE_MARIADB_REPOSITORY_HPP_
#define OPENFSN_OFSL_CPP_CORE_DATABASE_MARIADB_REPOSITORY_HPP_

// MariaDB 仓储 CRUD（find/insert/update/remove）声明；复用原版 SOCI 绑定与回执合同。
#include "database_repository_mutation.hpp"

#include <cstdint>

namespace ofsl::database {

ofsn_status_t runMariaDbRepositoryFindSql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& entityId,
    std::uint64_t maximumResultBytes, Json* entityRow) noexcept;

ofsn_status_t runMariaDbRepositoryInsertSql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& record,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept;

ofsn_status_t runMariaDbRepositoryUpdateSql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& entityId, const Json& patch,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept;

ofsn_status_t runMariaDbRepositoryRemoveSql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& entityId,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept;

}  // namespace ofsl::database

#endif
