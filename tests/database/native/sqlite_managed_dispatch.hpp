// @aiep ofsl-database-plan-0008-v2-18-pool-ddl-and-compression#feature/v218-database-expansion
// database 矩阵夹具对结构化 DDL、结构化批量事务、聚合、upsert、批量写、游标与保存点的派发分支。
#pragma once

if (method == "probeSessionQuerySql") {
  auto* handle = session(request);
  const std::string sql(asString(arg(request, "sql")));
  {
    std::lock_guard lock(ofsl::runtime::authorityRegistry().mutex);
    const auto state = ofsl::runtime::findAuthority(fixture.authority.data());
    if (!state || !state->managed || state->managed->databaseMappings.empty()) return error(OFSN_ERR_NOT_INITIALIZED);
    auto updated = std::make_shared<ofsl::runtime::DatabaseCatalog>(*ofsl::test::database::recordsCatalog());
    ofsl::runtime::DatabaseStatement probeStmt;
    probeStmt.id = "probe_sql";
    probeStmt.sql = sql;
    probeStmt.scope = ofsl::runtime::DatabaseScope::Query;
    probeStmt.results.push_back({"id", ofsl::runtime::DatabaseValueTag::Int64, false, 0});
    probeStmt.resources.push_back({"records", {"id", "value"}, {}});
    updated->statements.push_back(std::move(probeStmt));
    state->managed->databaseMappings[0].catalog = std::move(updated);
  }
  const std::string_view statementId = "probe_sql";
  const std::string parameters = "{}";
  ofsn_database_session_query_operation_t* operation = nullptr;
  const auto status = ofsn_database_session_query(context.value, handle,
      statementId.data(), statementId.size(),
      reinterpret_cast<const std::uint8_t*>(parameters.data()), parameters.size(), &operation);
  return bufferResult(status, operation,
      ofsn_database_session_query_operation_poll,
      ofsn_database_session_query_operation_take_json, ofsn_database_session_query_operation_destroy);
}

if (method == "createTable") {
  auto* handle = session(request);
  const auto table = canonical(arg(request, "table"));
  ofsn_database_table_create_operation_t* operation = nullptr;
  const auto status = ofsn_database_table_create(context.value, handle,
      reinterpret_cast<const std::uint8_t*>(table.data()), table.size(), &operation);
  return bufferResult(status, operation,
      ofsn_database_table_create_operation_poll,
      ofsn_database_table_create_operation_take_json,
      ofsn_database_table_create_operation_destroy);
}

if (method == "alterTable") {
  auto* handle = session(request);
  const auto spec = canonical(arg(request, "spec"));
  ofsn_database_table_update_operation_t* operation = nullptr;
  const auto status = ofsn_database_table_update(context.value, handle,
      reinterpret_cast<const std::uint8_t*>(spec.data()), spec.size(), &operation);
  return bufferResult(status, operation,
      ofsn_database_table_update_operation_poll,
      ofsn_database_table_update_operation_take_json,
      ofsn_database_table_update_operation_destroy);
}

if (method == "dropTable") {
  auto* handle = session(request);
  const auto tableName = asString(arg(request, "tableName"));
  const auto& ifExistsNode = arg(request, "ifExists");
  const std::int32_t ifExists = (ifExistsNode.kind == Parsed::Kind::boolean && ifExistsNode.booleanValue) ? 1 : 0;
  ofsn_database_table_remove_operation_t* operation = nullptr;
  const auto status = ofsn_database_table_remove(context.value, handle,
      tableName.data(), tableName.size(), ifExists, &operation);
  return bufferResult(status, operation,
      ofsn_database_table_remove_operation_poll,
      ofsn_database_table_remove_operation_take_json,
      ofsn_database_table_remove_operation_destroy);
}

if (method == "createIndex") {
  auto* handle = session(request);
  const auto tableName = asString(arg(request, "tableName"));
  const auto index = canonical(arg(request, "index"));
  const auto& ifNotExistsNode = arg(request, "ifNotExists");
  const std::int32_t ifNotExists =
      (ifNotExistsNode.kind == Parsed::Kind::boolean && ifNotExistsNode.booleanValue) ? 1 : 0;
  ofsn_database_index_create_operation_t* operation = nullptr;
  const auto status = ofsn_database_index_create(context.value, handle,
      tableName.data(), tableName.size(),
      reinterpret_cast<const std::uint8_t*>(index.data()), index.size(), ifNotExists, &operation);
  return bufferResult(status, operation,
      ofsn_database_index_create_operation_poll,
      ofsn_database_index_create_operation_take_json,
      ofsn_database_index_create_operation_destroy);
}

if (method == "dropIndex") {
  auto* handle = session(request);
  const auto tableName = asString(arg(request, "tableName"));
  const auto indexName = asString(arg(request, "indexName"));
  const auto& ifExistsNode = arg(request, "ifExists");
  const std::int32_t ifExists = (ifExistsNode.kind == Parsed::Kind::boolean && ifExistsNode.booleanValue) ? 1 : 0;
  ofsn_database_index_remove_operation_t* operation = nullptr;
  const auto status = ofsn_database_index_remove(context.value, handle,
      tableName.data(), tableName.size(), indexName.data(), indexName.size(), ifExists, &operation);
  return bufferResult(status, operation,
      ofsn_database_index_remove_operation_poll,
      ofsn_database_index_remove_operation_take_json,
      ofsn_database_index_remove_operation_destroy);
}

if (method == "listTables") {
  auto* handle = session(request);
  ofsn_database_table_list_tables_operation_t* operation = nullptr;
  const auto status = ofsn_database_table_list_tables(context.value, handle, &operation);
  return bufferResult(status, operation,
      ofsn_database_table_list_tables_operation_poll,
      ofsn_database_table_list_tables_operation_take_json,
      ofsn_database_table_list_tables_operation_destroy);
}

if (method == "describeTable") {
  auto* handle = session(request);
  const auto tableName = asString(arg(request, "tableName"));
  ofsn_database_table_describe_table_operation_t* operation = nullptr;
  const auto status = ofsn_database_table_describe_table(context.value, handle,
      tableName.data(), tableName.size(), &operation);
  return bufferNullableResult(status, operation,
      ofsn_database_table_describe_table_operation_poll,
      ofsn_database_table_describe_table_operation_take_json,
      ofsn_database_table_describe_table_operation_destroy, OFSN_OK);
}

if (method == "aggregate") {
  auto* repositoryHandle = repository(request);
  const auto aggRequest = canonical(arg(request, "request"));
  ofsn_database_repository_aggregate_operation_t* operation = nullptr;
  const auto status = ofsn_database_repository_aggregate(context.value, repositoryHandle,
      reinterpret_cast<const std::uint8_t*>(aggRequest.data()), aggRequest.size(), &operation);
  return bufferResult(status, operation,
      ofsn_database_repository_aggregate_operation_poll,
      ofsn_database_repository_aggregate_operation_take_json,
      ofsn_database_repository_aggregate_operation_destroy);
}

if (method == "upsert") {
  auto* repositoryHandle = repository(request);
  const auto upsertReq = canonical(arg(request, "request"));
  ofsn_database_record_save_operation_t* operation = nullptr;
  const auto status = ofsn_database_record_save(context.value, repositoryHandle,
      reinterpret_cast<const std::uint8_t*>(upsertReq.data()), upsertReq.size(), &operation);
  return bufferResult(status, operation,
      ofsn_database_record_save_operation_poll,
      ofsn_database_record_save_operation_take_json,
      ofsn_database_record_save_operation_destroy);
}

if (method == "insertMany") {
  auto* repositoryHandle = repository(request);
  const auto records = canonical(arg(request, "records"));
  ofsn_database_repository_insert_many_operation_t* operation = nullptr;
  const auto status = ofsn_database_repository_insert_many(context.value, repositoryHandle,
      reinterpret_cast<const std::uint8_t*>(records.data()), records.size(), &operation);
  return bufferResult(status, operation,
      ofsn_database_repository_insert_many_operation_poll,
      ofsn_database_repository_insert_many_operation_take_json,
      ofsn_database_repository_insert_many_operation_destroy);
}

if (method == "updateManyById") {
  auto* repositoryHandle = repository(request);
  const auto items = canonical(arg(request, "items"));
  ofsn_database_repository_update_many_by_id_operation_t* operation = nullptr;
  const auto status = ofsn_database_repository_update_many_by_id(context.value, repositoryHandle,
      reinterpret_cast<const std::uint8_t*>(items.data()), items.size(), &operation);
  return bufferResult(status, operation,
      ofsn_database_repository_update_many_by_id_operation_poll,
      ofsn_database_repository_update_many_by_id_operation_take_json,
      ofsn_database_repository_update_many_by_id_operation_destroy);
}

if (method == "removeManyById") {
  auto* repositoryHandle = repository(request);
  const auto ids = canonical(arg(request, "ids"));
  ofsn_database_repository_remove_many_by_id_operation_t* operation = nullptr;
  const auto status = ofsn_database_repository_remove_many_by_id(context.value, repositoryHandle,
      reinterpret_cast<const std::uint8_t*>(ids.data()), ids.size(), &operation);
  return bufferResult(status, operation,
      ofsn_database_repository_remove_many_by_id_operation_poll,
      ofsn_database_repository_remove_many_by_id_operation_take_json,
      ofsn_database_repository_remove_many_by_id_operation_destroy);
}

if (method == "openCursor") {
  auto* handle = session(request);
  const auto entityId = asString(arg(request, "entityId"));
  const auto filter = canonical(arg(request, "filter"));
  const auto options = canonical(arg(request, "options"));
  const auto pageSize = json::readInteger<std::uint32_t>(arg(request, "pageSize").text);
  ofsn_database_cursor_open_operation_t* operation = nullptr;
  const auto status = ofsn_database_cursor_open(context.value, handle,
      entityId.data(), entityId.size(),
      reinterpret_cast<const std::uint8_t*>(filter.data()), filter.size(),
      reinterpret_cast<const std::uint8_t*>(options.data()), options.size(),
      pageSize, &operation);
  ofsn_database_cursor_t* cursorHandle = nullptr;
  auto takeStatus = status;
  if (takeStatus == OFSN_OK && operation) {
    (void)waitDatabaseOperation(operation, ofsn_database_cursor_open_operation_poll);
    takeStatus = ofsn_database_cursor_open_operation_take_cursor(operation, &cursorHandle);
  } else if (takeStatus == OFSN_OK) {
    takeStatus = OFSN_ERR_INTERNAL;
  }
  if (operation) {
    const auto cleanup = ofsn_database_cursor_open_operation_destroy(operation);
    if (takeStatus == OFSN_OK && cleanup != OFSN_OK) takeStatus = cleanup;
  }
  if (takeStatus != OFSN_OK) return error(takeStatus);
  if (!cursorHandle) return error(OFSN_ERR_INTERNAL);
  const auto number = next++;
  cursors.emplace(number, cursorHandle);
  return result("{\"handle\":" + std::to_string(number) + "}");
}

if (method == "fetchPage") {
  auto* cursorHandle = cursor(request);
  const auto pageSize = json::readInteger<std::uint32_t>(arg(request, "pageSize").text);
  ofsn_database_cursor_fetch_page_operation_t* operation = nullptr;
  const auto status = ofsn_database_cursor_fetch_page(context.value, cursorHandle, pageSize, &operation);
  return bufferResult(status, operation,
      ofsn_database_cursor_fetch_page_operation_poll,
      ofsn_database_cursor_fetch_page_operation_take_json,
      ofsn_database_cursor_fetch_page_operation_destroy);
}

if (method == "savepoint") {
  auto* handle = session(request);
  const auto name = asString(arg(request, "name"));
  const auto action = json::readInteger<ofsn_database_savepoint_action_t>(arg(request, "action").text);
  ofsn_database_savepoint_apply_operation_t* operation = nullptr;
  const auto status = ofsn_database_savepoint_apply(context.value, handle,
      name.data(), name.size(), action, &operation);
  return voidResult(status, operation,
      ofsn_database_savepoint_apply_operation_poll,
      ofsn_database_savepoint_apply_operation_take,
      ofsn_database_savepoint_apply_operation_destroy);
}

if (method == "executeBatch") {
  auto* handle = session(request);
  const auto items = canonical(arg(request, "items"));
  ofsn_database_session_execute_batch_operation_t* operation = nullptr;
  const auto status = ofsn_database_session_execute_batch(context.value, handle,
      reinterpret_cast<const std::uint8_t*>(items.data()), items.size(), &operation);
  return bufferResult(status, operation,
      ofsn_database_session_execute_batch_operation_poll,
      ofsn_database_session_execute_batch_operation_take_json,
      ofsn_database_session_execute_batch_operation_destroy);
}
