  void observeLateCommit(Context& context, ofsn_database_session_t* target) {
    if (!commitConnection || target != commitSession) throw std::runtime_error("缺少该会话的真实 SQLite 连接");
    struct Gate {
      std::chrono::steady_clock::time_point started;
      bool hit = false;
      bool beforeDeadline = false;
      bool delayedPastDeadline = false;
      static int callback(void* opaque) noexcept {
        auto& gate = *static_cast<Gate*>(opaque);
        gate.hit = true;
        gate.beforeDeadline = std::chrono::steady_clock::now() < gate.started + std::chrono::milliseconds(50);
        std::this_thread::sleep_until(gate.started + std::chrono::milliseconds(110));
        gate.delayedPastDeadline = std::chrono::steady_clock::now() >= gate.started + std::chrono::milliseconds(110);
        return 0;
      }
    };
    static Gate gate;
    gate = Gate{};
    gate.started = std::chrono::steady_clock::now();
    sqlite3_commit_hook(commitConnection, &Gate::callback, &gate);
    ofsn_database_session_commit_operation_t* operation = nullptr;
    const auto entry = ofsn_database_session_commit(context.value, target, &operation);
    auto state = OFSN_DATABASE_OPERATION_PENDING;
    const auto poll = operation
        ? waitDatabaseOperation(operation, ofsn_database_session_commit_operation_poll, &state)
        : OFSN_ERR_INTERNAL;
    const auto take = operation ? ofsn_database_session_commit_operation_take(operation) : OFSN_ERR_INTERNAL;
    const auto destroy = operation ? ofsn_database_session_commit_operation_destroy(operation) : OFSN_ERR_INTERNAL;
    const auto boolean = [](bool value) { return value ? "true" : "false"; };
    // UNKNOWN 会关闭连接；此处之后不再解引用 SQLite 指针。
    commitConnection = nullptr;
    commitSession = nullptr;
    result(std::string("{\"hookHit\":") + boolean(gate.hit) + ",\"hookBeforeDeadline\":" + boolean(gate.beforeDeadline)
        + ",\"hookPastDeadline\":" + boolean(gate.delayedPastDeadline) + ",\"entryStatus\":" + std::to_string(entry)
        + ",\"operationPublished\":" + boolean(operation != nullptr) + ",\"pollStatus\":" + std::to_string(poll)
        + ",\"failedState\":" + boolean(state == OFSN_DATABASE_OPERATION_FAILED)
        + ",\"takeStatus\":" + std::to_string(take) + ",\"destroyStatus\":" + std::to_string(destroy) + '}');
  }

  void observeLateRelease(Context& context, ofsn_database_repository_t* repository, const std::string& record) {
    if (!commitConnection || !commitSession) throw std::runtime_error("缺少该会话的真实 SQLite 连接");
    struct Gate {
      std::chrono::steady_clock::time_point started;
      bool hit = false, activeAfterCommit = false, commitSucceeded = false;
      bool profileEnteredBeforeDeadline = false, profileReturnAfterDeadline = false, closed = false;
      std::uint32_t insertStatements = 0, insertedRows = 0;
      static void update(void* opaque, int operation, const char*, const char* table, sqlite3_int64) noexcept {
        auto& gate = *static_cast<Gate*>(opaque);
        if (operation == SQLITE_INSERT && table && std::string_view(table) == "records") ++gate.insertedRows;
      }
      static int trace(unsigned event, void* opaque, void* subject, void*) noexcept {
        auto& gate = *static_cast<Gate*>(opaque);
        if (event == SQLITE_TRACE_CLOSE) { gate.closed = true; return 0; }
        auto* statement = static_cast<sqlite3_stmt*>(subject);
        const char* sqlText = sqlite3_sql(statement);
        if (event == SQLITE_TRACE_STMT) {
          if (sqlText && std::string_view(sqlText).find("INSERT OR ABORT INTO") == 0
              && std::string_view(sqlText).find("records") != std::string_view::npos) ++gate.insertStatements;
          return 0;
        }
        if (event == SQLITE_TRACE_PROFILE && sqlText && std::string_view(sqlText) == "COMMIT") {
          gate.hit = true;
          auto* connection = sqlite3_db_handle(statement);
          gate.activeAfterCommit = sqlite3_get_autocommit(connection) == 0;
          gate.commitSucceeded = !gate.activeAfterCommit && sqlite3_errcode(connection) == SQLITE_OK;
          gate.profileEnteredBeforeDeadline = std::chrono::steady_clock::now()
              < gate.started + std::chrono::milliseconds(50);
          // PROFILE 在 COMMIT 语句结束后触发；延迟回调返回以覆盖结果发布越过期限。
          std::this_thread::sleep_until(gate.started + std::chrono::milliseconds(110));
          gate.profileReturnAfterDeadline = std::chrono::steady_clock::now()
              >= gate.started + std::chrono::milliseconds(110);
        }
        return 0;
      }
    };
    static Gate gate;
    gate = Gate{};
    gate.started = std::chrono::steady_clock::now();
    if (sqlite3_trace_v2(commitConnection, SQLITE_TRACE_STMT | SQLITE_TRACE_PROFILE | SQLITE_TRACE_CLOSE,
        &Gate::trace, &gate) != SQLITE_OK)
      throw std::runtime_error("无法注册 SQLite COMMIT 观察器");
    sqlite3_update_hook(commitConnection, &Gate::update, &gate);
    ofsn_database_repository_insert_operation_t* operation = nullptr;
    const auto entry = ofsn_database_repository_insert(context.value, repository,
        reinterpret_cast<const std::uint8_t*>(record.data()), record.size(), &operation);
    if (operation) (void)waitDatabaseOperation(operation, ofsn_database_repository_insert_operation_poll);
    std::array<std::uint8_t, 256> bytes{};
    std::uint64_t length = 0;
    const auto take = operation ? ofsn_database_repository_insert_operation_take_json(
        operation, bytes.data(), bytes.size(), &length) : OFSN_ERR_INTERNAL;
    const auto destroy = operation ? ofsn_database_repository_insert_operation_destroy(operation) : OFSN_ERR_INTERNAL;
    const std::string receipt = take == OFSN_OK && length <= bytes.size()
        ? std::string(bytes.begin(), bytes.begin() + static_cast<std::size_t>(length)) : "null";
    const auto recordValue = parse(record);
    const auto& idValue = required(recordValue, "id");
    const auto& valueValue = required(recordValue, "value");
    Parsed noOverrides;
    Context openContext(fixture, noOverrides, "database.open");
    Context queryContext(fixture, noOverrides, "database.query");
    GuardOpenOperation independentOpening;
    GuardSession independentSession;
    GuardRepository independentRepository;
    constexpr char options[] = "null";
    auto readbackOpen = ofsn_database_session_open(openContext.value, "matrix", 6,
        reinterpret_cast<const std::uint8_t*>(options), sizeof(options) - 1, &independentOpening.value);
    if (readbackOpen == OFSN_OK && independentOpening.value) {
      (void)waitDatabaseOperation(independentOpening.value, ofsn_database_session_open_operation_poll);
      readbackOpen = ofsn_database_session_open_operation_take_session(independentOpening.value, &independentSession.value);
    }
    const auto openingDestroy = independentOpening.value
        ? ofsn_database_session_open_operation_destroy(independentOpening.value) : OFSN_ERR_INTERNAL;
    independentOpening.value = nullptr;
    if (readbackOpen != OFSN_OK || openingDestroy != OFSN_OK || !independentSession.value)
      throw std::runtime_error("UNKNOWN 实体写入后无法建立独立读回连接");
    constexpr char entity[] = "records";
    ofsn_database_repository_get_operation_t* getOperation = nullptr;
    const auto getStatus = ofsn_database_repository_get(openContext.value, independentSession.value,
        entity, sizeof(entity) - 1, &getOperation);
    if (getStatus == OFSN_OK && getOperation) {
      (void)waitDatabaseOperation(getOperation, ofsn_database_repository_get_operation_poll);
      (void)ofsn_database_repository_get_operation_take_repository(getOperation, &independentRepository.value);
    }
    const auto getDestroy = getOperation
        ? ofsn_database_repository_get_operation_destroy(getOperation) : OFSN_ERR_INTERNAL;
    if (getStatus != OFSN_OK || getDestroy != OFSN_OK || !independentRepository.value)
      throw std::runtime_error("UNKNOWN 实体写入后无法取得独立 repository");
    const std::string key = "{\"key\":{\"id\":" + canonical(idValue) + "}}";
    ofsn_database_repository_find_operation_t* readOperation = nullptr;
    const auto readEntry = ofsn_database_repository_find(queryContext.value, independentRepository.value,
        reinterpret_cast<const std::uint8_t*>(key.data()), key.size(), &readOperation);
    if (readOperation) (void)waitDatabaseOperation(readOperation, ofsn_database_repository_find_operation_poll);
    std::uint64_t readLength = 0;
    std::int32_t present = -1;
    auto readStatus = readOperation ? ofsn_database_repository_find_operation_take_json(
        readOperation, nullptr, 0, &readLength, &present) : OFSN_ERR_INTERNAL;
    bool readbackMatches = false;
    if (readEntry == OFSN_OK && readStatus == OFSN_OK && present == 1 && readLength <= 1024) {
      std::array<std::uint8_t, 1024> readBytes{};
      readStatus = ofsn_database_repository_find_operation_take_json(readOperation,
          readBytes.data(), readBytes.size(), &readLength, &present);
      if (readStatus == OFSN_OK && present == 1 && readLength <= readBytes.size()) {
        const auto row = parse(std::string(readBytes.begin(), readBytes.begin() + static_cast<std::size_t>(readLength)));
        const auto* fields = member(row, "fields");
        const auto* rowId = fields ? member(*fields, "id") : nullptr;
        const auto* rowValue = fields ? member(*fields, "value") : nullptr;
        readbackMatches = rowId && rowValue && canonical(*rowId) == canonical(idValue)
            && canonical(*rowValue) == canonical(valueValue);
      }
    }
    const auto readDestroy = readOperation
        ? ofsn_database_repository_find_operation_destroy(readOperation) : OFSN_ERR_INTERNAL;
    if (readEntry != OFSN_OK || readStatus != OFSN_OK || readDestroy != OFSN_OK)
      throw std::runtime_error("UNKNOWN 实体写入的独立 find 失败");
    const auto boolean = [](bool value) { return value ? "true" : "false"; };
    // 关闭与否由 trace 记录；不再解引用可能已关闭的连接。
    commitConnection = nullptr;
    commitSession = nullptr;
    result(std::string("{\"commitHit\":") + boolean(gate.hit) + ",\"transactionActiveAfterCommit\":" + boolean(gate.activeAfterCommit)
        + ",\"commitSucceeded\":" + boolean(gate.commitSucceeded)
        + ",\"commitProfileEnteredBeforeDeadline\":" + boolean(gate.profileEnteredBeforeDeadline)
        + ",\"commitProfileReturnAfterDeadline\":" + boolean(gate.profileReturnAfterDeadline)
        + ",\"closedBeforeDispose\":" + boolean(gate.closed) + ",\"entryStatus\":" + std::to_string(entry)
        + ",\"operationPublished\":" + boolean(operation != nullptr) + ",\"takeStatus\":" + std::to_string(take)
        + ",\"destroyStatus\":" + std::to_string(destroy) + ",\"receipt\":" + receipt
        + ",\"insertStatements\":" + std::to_string(gate.insertStatements)
        + ",\"insertedRows\":" + std::to_string(gate.insertedRows)
        + ",\"noAutomaticReplay\":" + boolean(gate.insertStatements == 1)
        + ",\"atMostOneWrite\":" + boolean(gate.insertedRows <= 1)
        + ",\"readbackPresent\":" + boolean(present == 1)
        + ",\"readbackMatches\":" + boolean(readbackMatches) + '}');
  }
  template <typename Operation, typename Start, typename Poll, typename Take, typename Destroy>
  std::string observeVoidAbiEntryFailure(Start start, Poll poll, Take take, Destroy destroy) {
    Operation* operation = nullptr;
    AbiEntryAllocationGate gate;
    AbiEntryAllocationGate::active = &gate;
    const auto entry = start(&operation);
    AbiEntryAllocationGate::active = nullptr;
    const bool target = gate.pointer && gate.pointer == operation;
    auto state = OFSN_DATABASE_OPERATION_PENDING;
    const auto polled = operation ? waitDatabaseOperation(operation, poll, &state) : OFSN_ERR_INTERNAL;
    const auto taken = operation ? take(operation) : OFSN_ERR_INTERNAL;
    const auto destroyed = operation ? destroy(operation) : OFSN_ERR_INTERNAL;
    const auto boolean = [](bool value) { return value ? "true" : "false"; };
    return std::string("{\"gateHit\":") + boolean(gate.hit) + ",\"targetAllocation\":" + boolean(target)
        + ",\"waitCompleted\":" + boolean(gate.waitCompleted) + ",\"entryStatus\":" + std::to_string(entry)
        + ",\"pollStatus\":" + std::to_string(polled) + ",\"failedState\":"
        + boolean(state == OFSN_DATABASE_OPERATION_FAILED) + ",\"takeStatus\":" + std::to_string(taken)
        + ",\"destroyStatus\":" + std::to_string(destroyed) + '}';
  }

  void commitAfterEntryRevoke(Context& context, ofsn_database_session_t* target) {
    AbiEntryAllocationGate gate;
    GatedCommit pending;
    pending.finishLimit = std::chrono::milliseconds(1000);
    Parsed noOverrides;
    Context openContext(fixture,noOverrides,"database.open");
    Context queryContext(fixture,noOverrides,"database.query");
    GuardOpenOperation opening;
    constexpr char options[] = "null";
    {
      TraceRegistration registration(pending.gate);
      ofsl::test::expectStatus(ofsn_database_session_open(openContext.value,"matrix",6,
          reinterpret_cast<const uint8_t*>(options),sizeof(options)-1,&opening.value),OFSN_OK,"并发关闭前打开");
      (void)waitDatabaseOperation(opening.value, ofsn_database_session_open_operation_poll);
      registration.cancel();
    }
    ofsl::test::expectStatus(ofsn_database_session_open_operation_take_session(opening.value,&pending.guard),OFSN_OK,"取得关闭连接");
    ofsl::test::expectStatus(ofsn_database_session_open_operation_destroy(opening.value),OFSN_OK,"回收打开操作");
    opening.value = nullptr;
    { std::lock_guard lock(pending.gate.mutex); pending.gate.armed = true; }
    pending.closeThread = std::thread([&] {
      pending.closeStatus = ofsn_database_session_dispose(pending.guard);
      pending.closeDone.store(true,std::memory_order_release);
    });
    {
      std::unique_lock lock(pending.gate.mutex);
      if (!pending.gate.changed.wait_for(lock,std::chrono::milliseconds(300),[&] { return pending.gate.entered || pending.gate.traceFailed.load(); })
          || !pending.gate.entered || pending.gate.traceFailed.load()) throw std::runtime_error("未观察到物理关闭");
      constexpr char entityId[] = "records";
      ofsn_database_repository_get_operation_t* getRepository = nullptr;
      ofsl::test::expectStatus(ofsn_database_repository_get(openContext.value,target,entityId,sizeof(entityId)-1,
          &getRepository),OFSN_OK,"另一 Session 的 repository 入口");
      (void)waitDatabaseOperation(getRepository, ofsn_database_repository_get_operation_poll);
      ofsn_database_repository_t* repository = nullptr;
      ofsl::test::expectStatus(ofsn_database_repository_get_operation_take_repository(getRepository,&repository),
          OFSN_OK,"关闭期间另一 Session 仍可取得 repository");
      ofsl::test::expectStatus(ofsn_database_repository_get_operation_destroy(getRepository),OFSN_OK,"repository operation 回收");
      const std::string entityKey = canonical(parse(
          "{\"key\":{\"id\":{\"tag\":3,\"boolValue\":null,\"int64Value\":\"17\",\"uint64Value\":null,\"float64Value\":null,\"textValue\":null,\"bytesValue\":null,\"decimalValue\":null,\"dateValue\":null,\"utcDateTimeValue\":null}}}"));
      ofsn_database_repository_find_operation_t* find = nullptr;
      ofsl::test::expectStatus(ofsn_database_repository_find(queryContext.value,repository,
          reinterpret_cast<const std::uint8_t*>(entityKey.data()),entityKey.size(),&find),OFSN_OK,"另一 Session 实体读取入口");
      (void)waitDatabaseOperation(find, ofsn_database_repository_find_operation_poll);
      std::array<std::uint8_t,1024> output{}; uint64_t length = 0; int32_t present = 0;
      ofsl::test::expectStatus(ofsn_database_repository_find_operation_take_json(find,nullptr,0,&length,&present),
          OFSN_OK,"关闭期间另一 Session 实体读取可完成");
      if (present != 1 || length > output.size()) throw std::runtime_error("关闭期间实体回读缺少基线行");
      ofsl::test::expectStatus(ofsn_database_repository_find_operation_take_json(find,output.data(),output.size(),&length,&present),
          OFSN_OK,"实体结果消费");
      const auto row = parse(std::string(output.begin(),output.begin() + static_cast<std::size_t>(length)));
      const auto* fields = member(row,"fields");
      const auto* value = fields ? member(*fields,"value") : nullptr;
      const auto* integer = value ? member(*value,"int64Value") : nullptr;
      if (!integer || asString(*integer) != "9117") throw std::runtime_error("关闭期间实体回读内容不符");
      ofsl::test::expectStatus(ofsn_database_repository_find_operation_destroy(find),OFSN_OK,"find operation 回收");
      ofsl::test::expectStatus(ofsn_database_repository_dispose(repository),OFSN_OK,"repository 清理");
      if (pending.gate.timedOut) throw std::runtime_error("关闭期间另一 Session 被阻塞");
      pending.gate.released = true; pending.gate.changed.notify_all();
    }
    pending.finish();
    if (pending.closeStatus != OFSN_OK) throw std::runtime_error("物理关闭失败");
    pending.operationThread = std::thread([&] {
      AbiEntryAllocationGate::active = &gate;
      try { pending.startStatus = ofsn_database_session_commit(context.value,target,&pending.operation); }
      catch (...) { pending.startStatus = OFSN_ERR_INTERNAL; }
      AbiEntryAllocationGate::active = nullptr;
      pending.operationDone.store(true,std::memory_order_release);
    });
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(300);
    std::uint64_t generation = 0;
    while (!gate.hit.load() && !pending.operationDone.load(std::memory_order_acquire)
        && std::chrono::steady_clock::now() < deadline) std::this_thread::yield();
    if (!gate.hit.load()) throw std::runtime_error("未观察到真实 ABI 操作分配");
    const auto revokeStatus = ofsn_grant_revoke_v1(fixture.authority.data(), fixture.authority.size(),
        context.grant.data(), context.grant.size(), 1, &generation);
    const bool revokedTokenIsZero = ofsl::test::zero(context.grant);
    pending.finish();

    if (revokeStatus != OFSN_OK || generation != 2 || !revokedTokenIsZero || !context.value
        || !gate.waitCompleted || gate.pointer != pending.operation || pending.startStatus != OFSN_OK || !pending.operation)
      throw std::runtime_error("撤权或提交 operation 的状态不符合预期");
    auto state = OFSN_DATABASE_OPERATION_PENDING;
    const auto pollStatus = waitDatabaseOperation(pending.operation, ofsn_database_session_commit_operation_poll, &state);
    const auto takeStatus = ofsn_database_session_commit_operation_take(pending.operation);
    const auto destroyStatus = ofsn_database_session_commit_operation_destroy(pending.operation);
    if (destroyStatus == OFSN_OK) pending.operation = nullptr;
    if (pollStatus != OFSN_OK || state != OFSN_DATABASE_OPERATION_FAILED
        || takeStatus != OFSN_ERR_PERMISSION_DENIED || destroyStatus != OFSN_OK)
      throw std::runtime_error("撤权后的提交未以 FAILED operation 拒绝");
    error(takeStatus);
  }
