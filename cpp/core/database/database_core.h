#ifndef OPENFSN_OFSL_CPP_CORE_DATABASE_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_DATABASE_CORE_H_

// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-session
#include "../../runtime/ofsn_authority.h"
#include "../ofstd/ofstd_canonical_json.h"

#include <chrono>
#include <cstdint>

typedef struct ofsn_database_session ofsn_database_session_t;
typedef struct ofsn_database_repository ofsn_database_repository_t;

namespace ofsl::database {

// Core anchors 接收 ABI 入场时刻与已校验的规范 JSON，保持同一次调用语义。
ofsn_status_t open(std::chrono::steady_clock::time_point, const ofsn_context_t*, const char*, std::uint64_t,
    const ofstd::CanonicalJsonValue&, std::uint64_t, ofsn_database_session_t**) noexcept;
ofsn_status_t getRepository(std::chrono::steady_clock::time_point, const ofsn_context_t*,
    ofsn_database_session_t*, const char*, std::uint64_t, ofsn_database_repository_t**) noexcept;
ofsn_status_t find(std::chrono::steady_clock::time_point, const ofsn_context_t*, ofsn_database_repository_t*,
    const ofstd::CanonicalJsonValue&, std::uint64_t, std::uint8_t*, std::uint64_t, std::uint64_t*,
    std::int32_t*) noexcept;
ofsn_status_t findBy(std::chrono::steady_clock::time_point, const ofsn_context_t*, ofsn_database_repository_t*,
    const ofstd::CanonicalJsonValue&, std::uint64_t, const ofstd::CanonicalJsonValue&, std::uint64_t,
    std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;
ofsn_status_t findOneBy(std::chrono::steady_clock::time_point, const ofsn_context_t*, ofsn_database_repository_t*,
    const ofstd::CanonicalJsonValue&, std::uint64_t, const ofstd::CanonicalJsonValue&, std::uint64_t,
    std::uint8_t*, std::uint64_t, std::uint64_t*, std::int32_t*) noexcept;
ofsn_status_t count(std::chrono::steady_clock::time_point, const ofsn_context_t*, ofsn_database_repository_t*,
    const ofstd::CanonicalJsonValue&, std::uint64_t, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;
ofsn_status_t insert(std::chrono::steady_clock::time_point, const ofsn_context_t*, ofsn_database_repository_t*,
    const ofstd::CanonicalJsonValue&, std::uint64_t, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;
ofsn_status_t update(std::chrono::steady_clock::time_point, const ofsn_context_t*, ofsn_database_repository_t*,
    const ofstd::CanonicalJsonValue&, std::uint64_t, const ofstd::CanonicalJsonValue&, std::uint64_t,
    std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;
ofsn_status_t updateBy(std::chrono::steady_clock::time_point, const ofsn_context_t*, ofsn_database_repository_t*,
    const ofstd::CanonicalJsonValue&, std::uint64_t, const ofstd::CanonicalJsonValue&, std::uint64_t,
    std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;
ofsn_status_t remove(std::chrono::steady_clock::time_point, const ofsn_context_t*, ofsn_database_repository_t*,
    const ofstd::CanonicalJsonValue&, std::uint64_t, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;
ofsn_status_t removeBy(std::chrono::steady_clock::time_point, const ofsn_context_t*, ofsn_database_repository_t*,
    const ofstd::CanonicalJsonValue&, std::uint64_t, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;
ofsn_status_t query(std::chrono::steady_clock::time_point, const ofsn_context_t*, ofsn_database_session_t*,
    const char*, std::uint64_t, const ofstd::CanonicalJsonValue&, std::uint64_t,
    std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;
ofsn_status_t begin(std::chrono::steady_clock::time_point, const ofsn_context_t*, ofsn_database_session_t*) noexcept;
ofsn_status_t commit(std::chrono::steady_clock::time_point, const ofsn_context_t*, ofsn_database_session_t*) noexcept;
ofsn_status_t rollback(std::chrono::steady_clock::time_point, const ofsn_context_t*, ofsn_database_session_t*) noexcept;
ofsn_status_t entityManagerDispose(ofsn_database_session_t*) noexcept;
ofsn_status_t entityRepositoryDispose(ofsn_database_repository_t*) noexcept;

ofsn_status_t generatedCanonicalEncodeEntityMutationResult(const ofstd::CanonicalJsonValue&,
    std::uint8_t*, std::uint64_t, std::uint64_t*, const ofstd::JsonBudget&) noexcept;
ofsn_status_t generatedCanonicalEncodeEntityRow(const ofstd::CanonicalJsonValue&,
    std::uint8_t*, std::uint64_t, std::uint64_t*, const ofstd::JsonBudget&) noexcept;
ofsn_status_t generatedCanonicalEncodeEntityRowList(const ofstd::CanonicalJsonValue&,
    std::uint8_t*, std::uint64_t, std::uint64_t*, const ofstd::JsonBudget&) noexcept;
ofsn_status_t generatedCanonicalEncodeEntityCountResult(const ofstd::CanonicalJsonValue&,
    std::uint8_t*, std::uint64_t, std::uint64_t*, const ofstd::JsonBudget&) noexcept;
ofsn_status_t generatedCanonicalEncodeQueryResult(const ofstd::CanonicalJsonValue&,
    std::uint8_t*, std::uint64_t, std::uint64_t*, const ofstd::JsonBudget&) noexcept;
}  // namespace ofsl::database
#endif
