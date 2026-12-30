#pragma once

#if defined(__linux__)

#include "ofsn_database.h"
#include "../../core/ofstd/ofstd_canonical_json.h"

#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <vector>

namespace ofsl::host::linux_d05 {

namespace terminal_record_detail {
inline constexpr std::int64_t outcomes[]{
    OFSN_DATABASE_OPERATION_OUTCOME_COMPLETED, OFSN_DATABASE_OPERATION_OUTCOME_UNKNOWN};
inline constexpr std::int64_t commit_states[]{
    OFSN_DATABASE_COMMIT_STATE_UNCOMMITTED,
    OFSN_DATABASE_COMMIT_STATE_COMMITTED,
    OFSN_DATABASE_COMMIT_STATE_UNKNOWN};
inline constexpr ofsl::ofstd::CanonicalJsonTypeDescriptor outcome_descriptor{
    ofsl::ofstd::CanonicalJsonTypeKind::enumeration, "OperationOutcome", nullptr, nullptr, nullptr,
    nullptr, 0, outcomes, 2};
inline constexpr ofsl::ofstd::CanonicalJsonTypeDescriptor commit_descriptor{
    ofsl::ofstd::CanonicalJsonTypeKind::enumeration, "CommitState", nullptr, nullptr, nullptr,
    nullptr, 0, commit_states, 3};
inline constexpr ofsl::ofstd::CanonicalJsonFieldDescriptor fields[]{{"outcome", &outcome_descriptor},
                                                                    {"commitState", &commit_descriptor}};
inline constexpr ofsl::ofstd::CanonicalJsonTypeDescriptor receipt_descriptor{
    ofsl::ofstd::CanonicalJsonTypeKind::structure, "EntityMutationResult", nullptr, nullptr, nullptr,
    fields, 2, nullptr, 0, false};
}  // namespace terminal_record_detail

struct MutationReceiptSummary final {
  enum class State : std::uint8_t { not_applicable, unknown, known };
  State state = State::not_applicable;
  std::int64_t outcome = 0;
  std::int64_t commit_state = 0;
};

inline MutationReceiptSummary unknown_mutation_receipt_summary() noexcept {
  return {MutationReceiptSummary::State::unknown, 0, 0};
}

inline MutationReceiptSummary summarize_mutation_receipt(
    const std::uint8_t* bytes, std::size_t length) noexcept {
  using namespace ::ofsl::ofstd;
  if (bytes == nullptr || length == 0 || length > 16'777'216)
    return unknown_mutation_receipt_summary();

  try {
    ByteStorage canonical;
    canonical.assign(bytes, bytes + length);
    const JsonBudget budget{length, length, 16, 65'536};
    const auto receipt = decodeCanonicalJsonValue(
        canonical, terminal_record_detail::receipt_descriptor, budget);
    const auto& outcome = canonicalJsonMember(receipt, "outcome");
    const auto& commit = canonicalJsonMember(receipt, "commitState");
    if (outcome.kind != CanonicalJsonValue::Kind::signed_integer
        || commit.kind != CanonicalJsonValue::Kind::signed_integer)
      return unknown_mutation_receipt_summary();
    return {MutationReceiptSummary::State::known, outcome.signedValue, commit.signedValue};
  } catch (...) {
    return unknown_mutation_receipt_summary();
  }
}

inline MutationReceiptSummary summarize_mutation_receipt(
    const std::vector<std::uint8_t>& bytes) noexcept {
  return summarize_mutation_receipt(bytes.data(), bytes.size());
}

inline const char* mutation_outcome_name(const MutationReceiptSummary& summary) noexcept {
  if (summary.state == MutationReceiptSummary::State::not_applicable) return "na";
  if (summary.state != MutationReceiptSummary::State::known) return "unknown";
  if (summary.outcome == OFSN_DATABASE_OPERATION_OUTCOME_COMPLETED) return "completed";
  return "unknown";
}

inline const char* mutation_commit_state_name(const MutationReceiptSummary& summary) noexcept {
  if (summary.state == MutationReceiptSummary::State::not_applicable) return "na";
  if (summary.state != MutationReceiptSummary::State::known) return "unknown";
  if (summary.commit_state == OFSN_DATABASE_COMMIT_STATE_UNCOMMITTED) return "uncommitted";
  if (summary.commit_state == OFSN_DATABASE_COMMIT_STATE_COMMITTED) return "committed";
  return "unknown";
}

inline void record_local_database_terminal(std::uint64_t operation_id, const char* phase,
    ofsn_status_t status, const MutationReceiptSummary& receipt, const char* delivery) noexcept {
  std::fprintf(stderr,
      "D05_DIAG H event=local_terminal operation_id=%llu phase=%s status=%d outcome=%s commit_state=%s delivery=%s\n",
      static_cast<unsigned long long>(operation_id), phase, static_cast<int>(status),
      mutation_outcome_name(receipt), mutation_commit_state_name(receipt), delivery);
}

inline void record_local_database_terminal_once(std::uint64_t operation_id, const char* phase,
    ofsn_status_t status, const MutationReceiptSummary& receipt, const char* delivery,
    bool& recorded) noexcept {
  if (recorded) return;
  record_local_database_terminal(operation_id, phase, status, receipt, delivery);
  recorded = true;
}

inline void record_unknown_database_terminal_once(std::uint64_t operation_id, const char* phase,
    bool mutation, bool& recorded) noexcept {
  const MutationReceiptSummary receipt = mutation
      ? unknown_mutation_receipt_summary() : MutationReceiptSummary{};
  record_local_database_terminal_once(operation_id, phase, OFSN_DATABASE_ERR_OUTCOME_UNKNOWN,
      receipt, "not_sent", recorded);
}

struct DatabaseTerminalRecord final {
  std::uint64_t operation_id = 0;
  ofsn_status_t status = OFSN_ERR_INTERNAL;
  MutationReceiptSummary receipt{};
  bool mutation = false;
  bool taken = false;
  bool recorded = false;

  void begin(std::uint64_t id, bool isMutation) noexcept {
    operation_id = id;
    mutation = isMutation;
  }

  void capture(ofsn_status_t resultStatus, const std::vector<std::uint8_t>& bytes,
               bool hasReceipt) noexcept {
    status = resultStatus;
    if (!mutation) receipt = {};
    else receipt = hasReceipt ? summarize_mutation_receipt(bytes) : unknown_mutation_receipt_summary();
    taken = true;
  }

  void recordKnown(const char* phase, const char* delivery) noexcept {
    record_local_database_terminal_once(operation_id, phase, status, receipt, delivery, recorded);
  }

  void recordUnknown(const char* phase) noexcept {
    record_unknown_database_terminal_once(operation_id, phase, mutation, recorded);
  }
};

}  // namespace ofsl::host::linux_d05

#endif  // defined(__linux__)
