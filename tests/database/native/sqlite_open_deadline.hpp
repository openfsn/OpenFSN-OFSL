// 观察真实 SQLite 打开跨越期限后的连接回收，以及可信 schemaVersion 校验。
inline void verifySchemaVersionOpen() {
  const auto request = parse("{}");
  const auto open = [&request](Fixture& fixture, ofsn_status_t expected) {
    Context context(fixture, request, "database.open");
    GuardOpenOperation operation;
    GuardSession session;
    constexpr char options[] = "null";
    auto status = ofsn_database_session_open(context.value, "matrix", 6,
        reinterpret_cast<const std::uint8_t*>(options), sizeof(options) - 1, &operation.value);
    if (status == OFSN_OK && operation.value) {
      (void)waitDatabaseOperation(operation.value, ofsn_database_session_open_operation_poll);
      status = ofsn_database_session_open_operation_take_session(operation.value, &session.value);
    } else if (status == OFSN_OK) status = OFSN_ERR_INTERNAL;
    if (operation.value) {
      const auto cleanup = ofsn_database_session_open_operation_destroy(operation.value);
      operation.value = nullptr;
      if (status == OFSN_OK && cleanup != OFSN_OK) status = cleanup;
    }
    if (status != expected || (expected == OFSN_OK) != (session.value != nullptr))
      throw std::runtime_error("可信 schemaVersion 与 SOCI user_version 结果不符");
  };
  Fixture matching(1);
  seedSchemaVersion(matching, 1);
  open(matching, OFSN_OK);
  Fixture mismatching(2);
  seedSchemaVersion(mismatching, 1);
  open(mismatching, OFSN_DATABASE_ERR_SCHEMA_MISMATCH);
  if (!std::filesystem::exists(mismatching.database))
    throw std::runtime_error("schema mismatch 不得删除数据库文件");
}

struct OpenDeadlineGate final {
  inline static std::atomic<OpenDeadlineGate*> installing{nullptr};
  sqlite3* connection = nullptr;
  bool closed = false;
  bool traceFailed = false;
  static int trace(unsigned event, void* state, void* connection, void*) noexcept {
    auto& gate = *static_cast<OpenDeadlineGate*>(state);
    if (event != SQLITE_TRACE_CLOSE || connection != gate.connection) gate.traceFailed = true;
    else gate.closed = true;
    return 0;
  }
  static int attach(sqlite3* connection, char**, const sqlite3_api_routines*) noexcept {
    auto* gate = installing.load(std::memory_order_acquire);
    if (!gate) return SQLITE_OK;
    if (gate->connection) return SQLITE_ERROR;
    gate->connection = connection;
    if (sqlite3_trace_v2(connection, SQLITE_TRACE_CLOSE, &trace, gate) != SQLITE_OK) return SQLITE_ERROR;
    std::this_thread::sleep_for(std::chrono::milliseconds(110));
    return SQLITE_OK;
  }
};

void observeOpenDeadline(Context& context, std::string_view id, const std::string& options) {
  OpenDeadlineGate gate;
  using Entry = void (*)(void);
  const auto extension = reinterpret_cast<Entry>(&OpenDeadlineGate::attach);
  if (OpenDeadlineGate::installing.load(std::memory_order_acquire) || sqlite3_auto_extension(extension) != SQLITE_OK)
    throw std::runtime_error("无法注册 SQLite 打开观察器");
  OpenDeadlineGate::installing.store(&gate, std::memory_order_release);
  GuardOpenOperation opening;
  const auto entryStatus = ofsn_database_session_open(context.value, id.data(), id.size(),
      reinterpret_cast<const std::uint8_t*>(options.data()), options.size(), &opening.value);
  const bool published = opening.value != nullptr;
  auto state = OFSN_DATABASE_OPERATION_PENDING;
  const auto pollStatus = opening.value
      ? waitDatabaseOperation(opening.value, ofsn_database_session_open_operation_poll, &state)
      : OFSN_ERR_INTERNAL;
  OpenDeadlineGate::installing.store(nullptr, std::memory_order_release);
  if (sqlite3_cancel_auto_extension(extension) != 1)
    throw std::runtime_error("无法移除 SQLite 打开观察器");
  const bool closedBeforeTake = gate.closed;
  auto* const sentinel = reinterpret_cast<ofsn_database_session_t*>(static_cast<std::uintptr_t>(1));
  auto* session = sentinel;
  const auto takeStatus = opening.value ? ofsn_database_session_open_operation_take_session(opening.value, &session) : OFSN_ERR_INTERNAL;
  const bool untouched = session == sentinel;
  if (session && session != sentinel) (void)ofsn_database_session_dispose(session);
  const auto destroyStatus = opening.value ? ofsn_database_session_open_operation_destroy(opening.value) : OFSN_ERR_INTERNAL;
  if (destroyStatus == OFSN_OK) opening.value = nullptr;
  const auto boolean = [](bool value) { return value ? "true" : "false"; };
  result("{\"entryStatus\":" + std::to_string(entryStatus)
      + ",\"operationPublished\":" + boolean(published)
      + ",\"connectionObserved\":" + boolean(gate.connection != nullptr)
      + ",\"closedBeforeTake\":" + boolean(closedBeforeTake)
      + ",\"traceFailed\":" + boolean(gate.traceFailed)
      + ",\"pollStatus\":" + std::to_string(pollStatus)
      + ",\"failedState\":" + boolean(state == OFSN_DATABASE_OPERATION_FAILED)
      + ",\"takeStatus\":" + std::to_string(takeStatus)
      + ",\"outputUntouched\":" + boolean(untouched)
      + ",\"destroyStatus\":" + std::to_string(destroyStatus) + '}');
}
