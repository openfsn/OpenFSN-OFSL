// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-query
// Batch 2B：数据库矩阵夹具对 findBy/findOneBy/count/updateBy/removeBy/query 的派发分支。
#pragma once

if (method == "findBy") {
  auto* repositoryHandle = repository(request);
  const auto filter = canonical(arg(request, "filter"));
  const auto options = canonical(arg(request, "options"));
  ofsn_database_repository_find_by_operation_t* operation = nullptr;
  const auto status = ofsn_database_repository_find_by(context.value, repositoryHandle,
      reinterpret_cast<const std::uint8_t*>(filter.data()), filter.size(),
      reinterpret_cast<const std::uint8_t*>(options.data()), options.size(), &operation);
  return bufferResult(status, operation,
      ofsn_database_repository_find_by_operation_poll,
      ofsn_database_repository_find_by_operation_take_json, ofsn_database_repository_find_by_operation_destroy);
}

if (method == "findOneBy") {
  auto* repositoryHandle = repository(request);
  const auto filter = canonical(arg(request, "filter"));
  const auto options = canonical(arg(request, "options"));
  ofsn_database_repository_find_one_by_operation_t* operation = nullptr;
  const auto status = ofsn_database_repository_find_one_by(context.value, repositoryHandle,
      reinterpret_cast<const std::uint8_t*>(filter.data()), filter.size(),
      reinterpret_cast<const std::uint8_t*>(options.data()), options.size(), &operation);
  return bufferNullableResult(status, operation,
      ofsn_database_repository_find_one_by_operation_poll,
      ofsn_database_repository_find_one_by_operation_take_json,
      ofsn_database_repository_find_one_by_operation_destroy, OFSN_OK);
}

if (method == "count") {
  auto* repositoryHandle = repository(request);
  const auto filter = canonical(arg(request, "filter"));
  ofsn_database_repository_count_operation_t* operation = nullptr;
  const auto status = ofsn_database_repository_count(context.value, repositoryHandle,
      reinterpret_cast<const std::uint8_t*>(filter.data()), filter.size(), &operation);
  return bufferResult(status, operation,
      ofsn_database_repository_count_operation_poll,
      ofsn_database_repository_count_operation_take_json, ofsn_database_repository_count_operation_destroy);
}

if (method == "updateBy") {
  auto* repositoryHandle = repository(request);
  const auto filter = canonical(arg(request, "filter"));
  const auto patch = canonical(arg(request, "patch"));
  ofsn_database_repository_update_by_operation_t* operation = nullptr;
  const auto status = ofsn_database_repository_update_by(context.value, repositoryHandle,
      reinterpret_cast<const std::uint8_t*>(filter.data()), filter.size(),
      reinterpret_cast<const std::uint8_t*>(patch.data()), patch.size(), &operation);
  return bufferResult(status, operation,
      ofsn_database_repository_update_by_operation_poll,
      ofsn_database_repository_update_by_operation_take_json, ofsn_database_repository_update_by_operation_destroy);
}

if (method == "removeBy") {
  auto* repositoryHandle = repository(request);
  const auto filter = canonical(arg(request, "filter"));
  ofsn_database_repository_remove_by_operation_t* operation = nullptr;
  const auto status = ofsn_database_repository_remove_by(context.value, repositoryHandle,
      reinterpret_cast<const std::uint8_t*>(filter.data()), filter.size(), &operation);
  return bufferResult(status, operation,
      ofsn_database_repository_remove_by_operation_poll,
      ofsn_database_repository_remove_by_operation_take_json, ofsn_database_repository_remove_by_operation_destroy);
}

if (method == "query") {
  auto* handle = session(request);
  const auto statementId = asString(arg(request, "statementId"));
  const auto parameters = canonical(arg(request, "parameters"));
  ofsn_database_session_query_operation_t* operation = nullptr;
  const auto status = ofsn_database_session_query(context.value, handle,
      statementId.data(), statementId.size(),
      reinterpret_cast<const std::uint8_t*>(parameters.data()), parameters.size(), &operation);
  return bufferResult(status, operation,
      ofsn_database_session_query_operation_poll,
      ofsn_database_session_query_operation_take_json, ofsn_database_session_query_operation_destroy);
}
