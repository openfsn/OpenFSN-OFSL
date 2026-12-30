#pragma once

// 仅观察 B 的真实 VFS 锁结果；保留 SQLite 原 busy handler 和所有 I/O 行为。
class SqliteLockObservation final {
  inline static SqliteLockObservation* active = nullptr;
  sqlite3* connection_ = nullptr;
  sqlite3_file* file_ = nullptr;
  const sqlite3_io_methods* original_ = nullptr;
  sqlite3_io_methods observedMethods_{};
  int level_ = SQLITE_LOCK_SHARED;
  bool tracing_ = false;
  bool commitStatement_ = false;
  bool closed_ = false;

  static int trace(unsigned event, void* state, void* statement, void*) noexcept {
    auto& observation = *static_cast<SqliteLockObservation*>(state);
    if (event == SQLITE_TRACE_CLOSE) {
      observation.closed_ = true;
      observation.tracing_ = false;
      observation.file_ = nullptr;
      active = nullptr;
      return 0;
    }
    if (event == SQLITE_TRACE_STMT) {
      const auto* sql = sqlite3_sql(static_cast<sqlite3_stmt*>(statement));
      observation.commitStatement_ = sql && std::string_view(sql) == "COMMIT";
    }
    return 0;
  }

  static int lock(sqlite3_file* file, int level) noexcept {
    auto* observation = active;
    if (!observation || observation->file_ != file) std::terminate();
    const int status = observation->original_->xLock(file, level);
    if (level == observation->level_ && status == SQLITE_BUSY
        && !observation->busyObserved.load(std::memory_order_relaxed)) {
      observation->firstBusy = std::chrono::steady_clock::now();
      observation->busyDuringCommit = observation->commitStatement_;
      observation->busyObserved.store(true, std::memory_order_release);
    }
    return status;
  }

public:
  std::atomic<bool> busyObserved{false};
  std::chrono::steady_clock::time_point firstBusy{};
  bool busyDuringCommit = false;
  bool closed = false;

  SqliteLockObservation(sqlite3* connection, int level, bool traceCommit)
      : connection_(connection), level_(level) {
    if (active || sqlite3_file_control(connection, "main", SQLITE_FCNTL_FILE_POINTER, &file_) != SQLITE_OK
        || !file_ || !file_->pMethods || !file_->pMethods->xLock)
      throw std::runtime_error("无法观察 B 的真实 SQLite 文件锁");
    if (traceCommit) {
      if (sqlite3_trace_v2(connection_, SQLITE_TRACE_STMT | SQLITE_TRACE_CLOSE, &trace, this) != SQLITE_OK)
        throw std::runtime_error("无法观察 B 的 SQLite 提交语句");
      tracing_ = true;
    }
    original_ = file_->pMethods;
    observedMethods_ = *original_;
    observedMethods_.xLock = &lock;
    active = this;
    file_->pMethods = &observedMethods_;
  }
  SqliteLockObservation(const SqliteLockObservation&) = delete;
  SqliteLockObservation& operator=(const SqliteLockObservation&) = delete;
  ~SqliteLockObservation() { detach(); }

  void detach() noexcept {
    closed = closed_;
    if (!file_) return;
    if (tracing_) (void)sqlite3_trace_v2(connection_, 0, nullptr, nullptr);
    file_->pMethods = original_;
    active = nullptr;
    file_ = nullptr;
  }
};

// A 仅作为 SQLite 锁持有者；B 始终经 Runtime 授权和生成的 C ABI 执行。
class SqliteLockHolder final {
  sqlite3* connection_ = nullptr;
  bool held_ = false;

public:
  explicit SqliteLockHolder(const fs::path& path) {
    const auto filename = pathUtf8(path);
    const int status = sqlite3_open_v2(filename.c_str(), &connection_,
        SQLITE_OPEN_READWRITE | SQLITE_OPEN_FULLMUTEX | SQLITE_OPEN_NOFOLLOW, nullptr);
    if (status != SQLITE_OK) {
      if (connection_) (void)sqlite3_close(connection_);
      connection_ = nullptr;
      throw std::runtime_error("无法打开真实 SQLite 锁持有者 A");
    }
  }
  SqliteLockHolder(const SqliteLockHolder&) = delete;
  SqliteLockHolder& operator=(const SqliteLockHolder&) = delete;
  ~SqliteLockHolder() {
    if (held_) (void)sqlite3_exec(connection_, "ROLLBACK", nullptr, nullptr, nullptr);
    if (connection_ && sqlite3_close(connection_) != SQLITE_OK) std::terminate();
  }
  void acquire(bool sharedReader) {
    if (sqlite3_exec(connection_, sharedReader ? "BEGIN" : "BEGIN EXCLUSIVE", nullptr, nullptr, nullptr) != SQLITE_OK)
      throw std::runtime_error("A 无法开始真实 SQLite 锁事务");
    held_ = true;
    if (sharedReader && sqlite3_exec(connection_, "SELECT value FROM records LIMIT 1", nullptr, nullptr, nullptr) != SQLITE_OK)
      throw std::runtime_error("A 无法读取并取得 SQLite SHARED 锁");
  }
  bool holds(int expected) const noexcept {
    int state = SQLITE_LOCK_NONE;
    return held_ && sqlite3_file_control(connection_, "main", SQLITE_FCNTL_LOCKSTATE, &state) == SQLITE_OK
        && state == expected;
  }
  int release() noexcept {
    const int status = sqlite3_exec(connection_, "ROLLBACK", nullptr, nullptr, nullptr);
    if (status == SQLITE_OK) held_ = false;
    return status;
  }
};

struct DeadlineJsonCall final {
  ofsn_status_t entry = OFSN_ERR_INTERNAL;
  ofsn_status_t take = OFSN_ERR_INTERNAL;
  ofsn_status_t destroy = OFSN_ERR_INTERNAL;
  bool published = false;
  std::string json = "null";
};

template <typename Operation, typename Poll, typename Take, typename Destroy>
DeadlineJsonCall finishDeadlineJsonCall(ofsn_status_t entry, Operation* operation, Poll poll, Take take, Destroy destroy) {
  DeadlineJsonCall result;
  result.entry = entry;
  result.published = operation != nullptr;
  if (!operation) return result;
  (void)waitDatabaseOperation(operation, poll);
  std::array<std::uint8_t, 1024> output{};
  std::uint64_t length = 0;
  result.take = take(operation, output.data(), output.size(), &length);
  result.destroy = destroy(operation);
  if (result.take == OFSN_OK && length <= output.size())
    result.json.assign(output.begin(), output.begin() + static_cast<std::size_t>(length));
  return result;
}

template <typename Operation, typename Poll, typename Take, typename Destroy>
DeadlineJsonCall finishDeadlineFindCall(ofsn_status_t entry, Operation* operation, Poll poll, Take take, Destroy destroy) {
  DeadlineJsonCall result;
  result.entry = entry;
  result.published = operation != nullptr;
  if (!operation) return result;
  (void)waitDatabaseOperation(operation, poll);
  std::array<std::uint8_t, 1024> output{};
  std::uint64_t length = 0;
  std::int32_t present = -1;
  result.take = take(operation, nullptr, 0, &length, &present);
  if (result.take == OFSN_OK && present == 1 && length <= output.size()) {
    result.take = take(operation, output.data(), output.size(), &length, &present);
    if (result.take == OFSN_OK && present == 1 && length <= output.size())
      result.json.assign(output.begin(), output.begin() + static_cast<std::size_t>(length));
    else if (result.take == OFSN_OK) result.take = OFSN_ERR_INTERNAL;
  } else if (result.take == OFSN_OK && present == 0 && length == 0) {
    result.json = "null";
  } else if (result.take == OFSN_OK) {
    result.take = OFSN_ERR_INTERNAL;
  }
  result.destroy = destroy(operation);
  return result;
}

std::string observeSqliteLockDeadline(Fixture& fixture, Context& context,
    ofsn_database_repository_t*, const std::string& record, bool sharedReader) {
  using Clock = std::chrono::steady_clock;
  using namespace std::chrono_literals;
  try {
    if (!fs::exists(fixture.database)) throw std::runtime_error("锁等待夹具缺少真实数据库");
    const auto recordValue = parse(record);
    const auto& recordId = required(recordValue, "id");
    const std::string id = "{\"key\":{\"id\":" + canonical(recordId) + "}}";
    Parsed noOverrides;
    Context openContext(fixture, noOverrides, "database.open");
    Context queryContext(fixture, noOverrides, "database.query");
    CloseTraceGate bConnection;
    bConnection.connectionOnly = true;
    GuardOpenOperation openingB;
    GuardSession b;
    GuardRepository repositoryB;
    const auto timeout = sharedReader ? 180ms : 240ms;
    const auto options = std::string("{\"poolProfile\":null,\"readOnlyPoolSize\":null,\"timeoutMs\":")
        + std::to_string(timeout.count()) + ",\"writePoolSize\":null}";
    ofsn_status_t openStatus = OFSN_ERR_INTERNAL;
    {
      TraceRegistration registration(bConnection);
      openStatus = ofsn_database_session_open(openContext.value, "matrix", 6,
          reinterpret_cast<const std::uint8_t*>(options.data()), options.size(), &openingB.value);
      if (openStatus == OFSN_OK && openingB.value) {
        (void)waitDatabaseOperation(openingB.value, ofsn_database_session_open_operation_poll);
      }
      registration.cancel();
    }
    if (openStatus != OFSN_OK || !openingB.value)
      throw std::runtime_error("计时连接 B 的 start 失败，状态码=" + std::to_string(openStatus)
          + "，operation 存在=" + std::to_string(openingB.value != nullptr));
    const auto openTakeStatus = ofsn_database_session_open_operation_take_session(openingB.value, &b.value);
    if (openTakeStatus != OFSN_OK || !b.value)
      throw std::runtime_error("计时连接 B 的 take 失败，状态码=" + std::to_string(openTakeStatus)
          + "，session 存在=" + std::to_string(b.value != nullptr));
    if (!bConnection.connection)
      throw std::runtime_error("计时连接 B 的 connection 未捕获，start 状态码=" + std::to_string(openStatus)
          + "，take 状态码=" + std::to_string(openTakeStatus));
    if (ofsn_database_session_open_operation_destroy(openingB.value) != OFSN_OK)
      throw std::runtime_error("无法清理 B 的打开 operation");
    openingB.value = nullptr;

    ofsn_database_repository_get_operation_t* getOperation = nullptr;
    constexpr char entity[] = "records";
    const auto getStatus = ofsn_database_repository_get(openContext.value, b.value,
        entity, sizeof(entity) - 1, &getOperation);
    if (getStatus == OFSN_OK && getOperation) {
      (void)waitDatabaseOperation(getOperation, ofsn_database_repository_get_operation_poll);
      (void)ofsn_database_repository_get_operation_take_repository(getOperation, &repositoryB.value);
    }
    const auto getDestroy = getOperation ? ofsn_database_repository_get_operation_destroy(getOperation) : OFSN_ERR_INTERNAL;
    if (getStatus != OFSN_OK || getDestroy != OFSN_OK || !repositoryB.value)
      throw std::runtime_error("无法为计时连接 B 取得实体 repository");

    // EXCLUSIVE 持有者阻塞 B 的首次写锁；SHARED 持有者阻塞 B 的真实 COMMIT。
    SqliteLockObservation observation(bConnection.connection,
        sharedReader ? SQLITE_LOCK_EXCLUSIVE : SQLITE_LOCK_SHARED, sharedReader);
    SqliteLockHolder holder(fixture.database);
    Clock::time_point started{}, finished{}, released{};
    std::atomic<bool> startedPublished{false};
    std::exception_ptr operationFailure;
    AbiEntryAllocationGate gate;
    GatedInsert pending;
    pending.finishLimit = 1500ms;
    holder.acquire(sharedReader);
    const auto holderLevel = sharedReader ? SQLITE_LOCK_SHARED : SQLITE_LOCK_EXCLUSIVE;
    const bool heldAtStart = holder.holds(holderLevel);
    if (!heldAtStart) throw std::runtime_error("A 未实际持有预期 SQLite 锁");
    gate.waitFor = sharedReader ? 0ms : 160ms;
    pending.operationThread = std::thread([&] {
      started = Clock::now(); startedPublished.store(true, std::memory_order_release);
      AbiEntryAllocationGate::active = &gate;
      try {
        pending.startStatus = ofsn_database_repository_insert(context.value, repositoryB.value,
            reinterpret_cast<const std::uint8_t*>(record.data()), record.size(), &pending.operation);
        if (pending.startStatus == OFSN_OK && pending.operation) {
          (void)waitDatabaseOperation(pending.operation, ofsn_database_repository_insert_operation_poll);
        }
      } catch (...) { operationFailure = std::current_exception(); }
      AbiEntryAllocationGate::active = nullptr;
      finished = Clock::now(); pending.operationDone.store(true, std::memory_order_release);
    });
    while (!startedPublished.load(std::memory_order_acquire)) std::this_thread::yield();
    const auto finishDeadline = started + 950ms;
    while (!pending.operationDone.load(std::memory_order_acquire) && Clock::now() < finishDeadline)
      std::this_thread::yield();
    if (!pending.operationDone.load(std::memory_order_acquire))
      throw std::runtime_error("B 的受控实体写入未在夹具期限内返回");
    pending.finish();
    if (operationFailure) std::rethrow_exception(operationFailure);
    if (!gate.hit || !gate.waitCompleted || gate.pointer != pending.operation)
      throw std::runtime_error("ABI 操作未经历受控等待");
    released = gate.resumed;
    const bool observed = observation.busyObserved.load(std::memory_order_acquire);
    const auto firstBusy = observation.firstBusy;
    const bool heldUntilFinished = holder.holds(holderLevel);
    const bool busyDuringCommit = observed && observation.busyDuringCommit;
    observation.detach();
    const bool sessionClosedAfterTimeout = observation.closed;

    std::array<std::uint8_t, 1024> firstOutput;
    firstOutput.fill(0xA5);
    constexpr std::uint64_t sentinelLength = 0xFEDCBA9876543210ULL;
    auto firstLength = sentinelLength;
    auto state = OFSN_DATABASE_OPERATION_PENDING;
    ofsn_status_t pollStatus = OFSN_ERR_INTERNAL, takeStatus = OFSN_ERR_INTERNAL, destroyStatus = OFSN_ERR_INTERNAL;
    const bool operationPublished = pending.operation != nullptr;
    if (pending.operation) {
      pollStatus = ofsn_database_repository_insert_operation_poll(pending.operation, &state);
      takeStatus = ofsn_database_repository_insert_operation_take_json(
          pending.operation, firstOutput.data(), firstOutput.size(), &firstLength);
      destroyStatus = ofsn_database_repository_insert_operation_destroy(pending.operation);
      if (destroyStatus == OFSN_OK) pending.operation = nullptr;
    }
    const bool untouched = std::all_of(firstOutput.begin(), firstOutput.end(),
        [](std::uint8_t value) { return value == 0xA5; });
    const int releaseStatus = holder.release();
    if (releaseStatus != SQLITE_OK) throw std::runtime_error("A 无法释放 SQLite 锁");

    const auto repositoryDispose = ofsn_database_repository_dispose(repositoryB.value);
    repositoryB.value = nullptr;
    const auto sessionDispose = ofsn_database_session_dispose(b.value);
    b.value = nullptr;
    if (repositoryDispose != OFSN_OK || sessionDispose != OFSN_OK)
      throw std::runtime_error("无法在独立回读前回收计时连接 B");

    GuardOpenOperation checkOpening;
    GuardSession checkSession;
    GuardRepository checkRepository;
    constexpr char defaultOptions[] = "null";
    const auto checkOpen = ofsn_database_session_open(openContext.value, "matrix", 6,
        reinterpret_cast<const std::uint8_t*>(defaultOptions), sizeof(defaultOptions) - 1, &checkOpening.value);
    if (checkOpen == OFSN_OK && checkOpening.value) {
      (void)waitDatabaseOperation(checkOpening.value, ofsn_database_session_open_operation_poll);
      (void)ofsn_database_session_open_operation_take_session(checkOpening.value, &checkSession.value);
    }
    const auto checkOpenDestroy = checkOpening.value
        ? ofsn_database_session_open_operation_destroy(checkOpening.value) : OFSN_ERR_INTERNAL;
    checkOpening.value = nullptr;
    if (checkOpen != OFSN_OK || checkOpenDestroy != OFSN_OK || !checkSession.value)
      throw std::runtime_error("无法为锁期限结果建立独立回读连接");
    ofsn_database_repository_get_operation_t* checkGet = nullptr;
    const auto checkGetStatus = ofsn_database_repository_get(openContext.value, checkSession.value,
        entity, sizeof(entity) - 1, &checkGet);
    if (checkGetStatus == OFSN_OK && checkGet) {
      (void)waitDatabaseOperation(checkGet, ofsn_database_repository_get_operation_poll);
      (void)ofsn_database_repository_get_operation_take_repository(checkGet, &checkRepository.value);
    }
    const auto checkGetDestroy = checkGet ? ofsn_database_repository_get_operation_destroy(checkGet) : OFSN_ERR_INTERNAL;
    if (checkGetStatus != OFSN_OK || checkGetDestroy != OFSN_OK || !checkRepository.value)
      throw std::runtime_error("无法为锁期限结果取得独立 repository");

    ofsn_database_repository_find_operation_t* readOperation = nullptr;
    const auto beforeEntry = ofsn_database_repository_find(queryContext.value, checkRepository.value,
        reinterpret_cast<const std::uint8_t*>(id.data()), id.size(), &readOperation);
    const auto before = finishDeadlineFindCall(beforeEntry, readOperation,
        ofsn_database_repository_find_operation_poll,
        ofsn_database_repository_find_operation_take_json, ofsn_database_repository_find_operation_destroy);
    ofsn_database_repository_insert_operation_t* retryOperation = nullptr;
    const auto retryEntry = ofsn_database_repository_insert(context.value, checkRepository.value,
        reinterpret_cast<const std::uint8_t*>(record.data()), record.size(), &retryOperation);
    const auto retry = finishDeadlineJsonCall(retryEntry, retryOperation,
        ofsn_database_repository_insert_operation_poll,
        ofsn_database_repository_insert_operation_take_json, ofsn_database_repository_insert_operation_destroy);
    readOperation = nullptr;
    const auto afterEntry = ofsn_database_repository_find(queryContext.value, checkRepository.value,
        reinterpret_cast<const std::uint8_t*>(id.data()), id.size(), &readOperation);
    const auto after = finishDeadlineFindCall(afterEntry, readOperation,
        ofsn_database_repository_find_operation_poll,
        ofsn_database_repository_find_operation_take_json, ofsn_database_repository_find_operation_destroy);
    const auto boolean = [](bool value) { return value ? "true" : "false"; };
    const auto ms = [](Clock::duration value) { return std::chrono::duration_cast<std::chrono::milliseconds>(value).count(); };
    const auto callJson = [&](const DeadlineJsonCall& call) {
      return "{\"entry\":" + std::to_string(call.entry) + ",\"published\":" + boolean(call.published)
          + ",\"take\":" + std::to_string(call.take) + ",\"destroy\":" + std::to_string(call.destroy)
          + ",\"json\":" + call.json + '}';
    };
    return "{\"fixtureError\":null,\"exclusiveAtStart\":" + std::string(boolean(!sharedReader && heldAtStart))
        + ",\"exclusiveUntilFinished\":" + boolean(!sharedReader && heldUntilFinished)
        + (sharedReader ? ",\"sharedAtStart\":" + std::string(boolean(heldAtStart))
            + ",\"sharedUntilFinished\":" + boolean(heldUntilFinished)
            + ",\"exclusiveBusyDuringCommit\":" + boolean(busyDuringCommit)
            + ",\"sessionClosedAfterTimeout\":" + boolean(sessionClosedAfterTimeout) : "")
        + (sharedReader ? ",\"exclusiveBusyObserved\":" : ",\"sharedBusyObserved\":") + boolean(observed)
        + ",\"busyBeforeDeadline\":" + boolean(observed && firstBusy >= released && firstBusy < started + timeout - 5ms)
        + ",\"queuedAtLeast150Ms\":" + boolean(released >= started + 150ms)
        + ",\"queueMs\":" + std::to_string(ms(released - started))
        + ",\"firstBusyMs\":" + std::to_string(observed ? ms(firstBusy - started) : -1)
        + ",\"elapsedMs\":" + std::to_string(ms(finished - started))
        + ",\"waitedForDeadline\":" + boolean(finished >= started + timeout - 40ms)
        + ",\"withinDeadlineTolerance\":" + boolean(finished <= started + timeout + 75ms)
        + ",\"entryStatus\":" + std::to_string(pending.startStatus)
        + ",\"operationPublished\":" + boolean(operationPublished)
        + ",\"pollStatus\":" + std::to_string(pollStatus)
        + ",\"failedState\":" + boolean(state == OFSN_DATABASE_OPERATION_FAILED)
        + ",\"takeStatus\":" + std::to_string(takeStatus)
        + ",\"outputUntouched\":" + boolean(untouched)
        + ",\"lengthUntouched\":" + boolean(firstLength == sentinelLength)
        + ",\"destroyStatus\":" + std::to_string(destroyStatus)
        + ",\"releaseStatus\":" + std::to_string(releaseStatus)
        + ",\"beforeRetry\":" + callJson(before) + ",\"retry\":" + callJson(retry)
        + ",\"afterRetry\":" + callJson(after) + '}';
  } catch (const std::exception& failure) {
    return "{\"fixtureError\":" + json::quote(failure.what()) + '}';
  }
}
