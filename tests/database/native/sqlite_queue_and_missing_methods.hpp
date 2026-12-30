// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-shared-chain
// 数据库 Native 矩阵夹具：队列超时与缺库不创建观察方法（保持单文件 < 40 KB）。
#pragma once

  void findQueueDeadline(Context& context, ofsn_database_repository_t* target, const std::string& entityId) {
    try {
      if (!fs::exists(fixture.database)) throw std::runtime_error("队列夹具缺少真实数据库文件");
      std::exception_ptr operationFailure;
      AbiEntryAllocationGate gate;
      GatedFind pending;
      pending.finishLimit = std::chrono::milliseconds(500);
      pending.operationThread = std::thread([&] {
        AbiEntryAllocationGate::active = &gate;
        try {
          pending.startStatus = ofsn_database_repository_find(context.value, target,
              reinterpret_cast<const std::uint8_t*>(entityId.data()), entityId.size(), &pending.operation);
        } catch (...) { operationFailure = std::current_exception(); }
        AbiEntryAllocationGate::active = nullptr;
        pending.operationDone.store(true, std::memory_order_release);
      });
      pending.finish();
      if (operationFailure) std::rethrow_exception(operationFailure);
      if (!gate.hit || !gate.waitCompleted || gate.pointer != pending.operation)
        throw std::runtime_error("ABI 操作未经历受控等待");

      const bool operationPublished = pending.operation != nullptr;
      std::string pollStatus = "null", stateAndTake = "null", takeStatus = "null", destroyStatus = "null";
      std::array<std::uint8_t, 1024> output;
      output.fill(0xA5);
      constexpr std::uint64_t sentinelLength = 0xFEDCBA9876543210ULL;
      constexpr std::int32_t sentinelPresent = -1;
      auto length = sentinelLength;
      std::int32_t present = sentinelPresent;
      if (pending.operation) {
        auto state = OFSN_DATABASE_OPERATION_PENDING;
        const auto polled = waitDatabaseOperation(pending.operation, ofsn_database_repository_find_operation_poll, &state);
        const auto taken = ofsn_database_repository_find_operation_take_json(
            pending.operation, output.data(), output.size(), &length, &present);
        const char* stateName = polled != OFSN_OK ? "UNKNOWN"
            : state == OFSN_DATABASE_OPERATION_FAILED ? "FAILED"
            : state == OFSN_DATABASE_OPERATION_READY ? "READY" : "OTHER";
        pollStatus = std::to_string(polled);
        stateAndTake = json::quote(std::string(stateName) + "/" + std::to_string(taken));
        takeStatus = std::to_string(taken);
        const auto destroyed = ofsn_database_repository_find_operation_destroy(pending.operation);
        destroyStatus = std::to_string(destroyed);
        if (destroyed == OFSN_OK) pending.operation = nullptr;
      }
      const bool outputUntouched = std::all_of(output.begin(), output.end(),
          [](std::uint8_t byte) { return byte == 0xA5; });

      // 即使队列超时断言失败，也先对原 repository 做同一主键读取并回收 operation。
      GatedFind retry;
      const auto retryEntry = ofsn_database_repository_find(context.value, target,
          reinterpret_cast<const std::uint8_t*>(entityId.data()), entityId.size(), &retry.operation);
      std::string retryTake = "null", retryDestroy = "null", retryJson = "null";
      const bool retryPublished = retry.operation != nullptr;
      if (retry.operation) {
        (void)waitDatabaseOperation(retry.operation, ofsn_database_repository_find_operation_poll);
        std::array<std::uint8_t, 1024> bytes{};
        std::uint64_t retryLength = 0;
        std::int32_t retryPresent = 0;
        auto taken = ofsn_database_repository_find_operation_take_json(
            retry.operation, nullptr, 0, &retryLength, &retryPresent);
        if (taken == OFSN_OK) {
          taken = ofsn_database_repository_find_operation_take_json(retry.operation,
              bytes.data(), bytes.size(), &retryLength, &retryPresent);
        }
        retryTake = std::to_string(taken);
        if (taken == OFSN_OK && retryPresent == 1 && retryLength <= bytes.size())
          retryJson.assign(bytes.begin(), bytes.begin() + static_cast<std::size_t>(retryLength));
        else if (taken == OFSN_OK && retryPresent == 0 && retryLength == 0) retryJson = "null";
        else if (taken == OFSN_OK) retryTake = std::to_string(OFSN_ERR_INTERNAL);
        const auto destroyed = ofsn_database_repository_find_operation_destroy(retry.operation);
        retryDestroy = std::to_string(destroyed);
        if (destroyed == OFSN_OK) retry.operation = nullptr;
      }
      ofsl::test::check(present == sentinelPresent, "FAILED find take 不得写回 out_present");
      const auto boolean = [](bool value) { return value ? "true" : "false"; };
      result("{\"fixtureError\":null,\"entryStatus\":" + std::to_string(pending.startStatus)
          + ",\"operationPublished\":" + boolean(operationPublished) + ",\"pollStatus\":" + pollStatus
          + ",\"stateAndTake\":" + stateAndTake + ",\"takeStatus\":" + takeStatus
          + ",\"outputUntouched\":" + boolean(outputUntouched)
          + ",\"lengthUntouched\":" + boolean(length == sentinelLength)
          + ",\"destroyStatus\":" + destroyStatus + ",\"retryEntry\":" + std::to_string(retryEntry)
          + ",\"retryPublished\":" + boolean(retryPublished) + ",\"retryTake\":" + retryTake
          + ",\"retryDestroy\":" + retryDestroy + ",\"retryJson\":" + retryJson + '}');
    } catch (const std::exception& failure) {
      result("{\"fixtureError\":" + json::quote(failure.what()) + '}');
    } catch (...) {
      result("{\"fixtureError\":\"队列夹具发生非标准异常\"}");
    }
  }

  void observeMissingFileNoCreate(const Parsed& request, std::string_view id, const std::string& options) {
    Fixture missingFixture(fixture.schemaVersion);
    std::error_code failure;
    if (!fs::remove(missingFixture.database, failure) || failure || fs::exists(missingFixture.database))
      throw std::runtime_error("无法为缺库拒绝用例移除预建数据库");
    Context context(missingFixture, request, "database.open");
    ofsn_database_session_open_operation_t* operation = nullptr;
    GuardSession session;
    const auto entryStatus = ofsn_database_session_open(context.value, id.data(), id.size(),
        reinterpret_cast<const std::uint8_t*>(options.data()), options.size(), &operation);
    std::int32_t resultStatus = entryStatus;
    std::string takeStatus = "null";
    if (entryStatus == OFSN_OK && operation) {
      (void)waitDatabaseOperation(operation, ofsn_database_session_open_operation_poll);
      resultStatus = ofsn_database_session_open_operation_take_session(operation, &session.value);
      takeStatus = std::to_string(resultStatus);
    } else if (entryStatus == OFSN_OK) resultStatus = OFSN_ERR_INTERNAL;
    std::string destroyStatus = "null";
    if (operation) {
      const auto status = ofsn_database_session_open_operation_destroy(operation);
      destroyStatus = std::to_string(status);
      if (resultStatus == OFSN_OK && status != OFSN_OK) resultStatus = status;
    }
    const bool published = session.value != nullptr;
    if (session.value) {
      const auto status = ofsn_database_session_dispose(session.value);
      session.value = nullptr;
      if (resultStatus == OFSN_OK && status != OFSN_OK) resultStatus = status;
    }
    const auto artifactExists = [&](std::string_view suffix) {
      return fs::exists(fs::path(missingFixture.database.native() + fs::path(suffix).native()));
    };
    const bool noArtifacts = !fs::exists(missingFixture.database) && !artifactExists("-journal")
        && !artifactExists("-wal") && !artifactExists("-shm");
    const bool rejected = resultStatus != OFSN_OK && !published;
    result("{\"entryStatus\":" + std::to_string(entryStatus)
        + ",\"takeStatus\":" + takeStatus + ",\"operationDestroyStatus\":" + destroyStatus
        + ",\"resultStatus\":" + std::to_string(resultStatus)
        + ",\"missingRejected\":" + (rejected ? "true" : "false")
        + ",\"sessionPublished\":" + (published ? "true" : "false")
        + ",\"fileAfter\":" + (fs::exists(missingFixture.database) ? "true" : "false")
        + ",\"noDatabaseArtifactsAfter\":" + (noArtifacts ? "true" : "false") + '}');
  }
