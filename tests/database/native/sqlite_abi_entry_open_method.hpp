  void observeAbiEntryDeadline(Context& context, std::string_view id, const std::string& options) {
    const bool fileBefore = fs::exists(fixture.database);
    CloseTraceGate trace;
    trace.connectionOnly = true;
    GuardOpenOperation opening;
    AbiEntryAllocationGate gate;
    ofsn_status_t entryStatus;
    auto state = OFSN_DATABASE_OPERATION_PENDING;
    ofsn_status_t pollStatus = OFSN_ERR_INTERNAL;
    {
      TraceRegistration registration(trace);
      AbiEntryAllocationGate::active = &gate;
      entryStatus = ofsn_database_session_open(context.value, id.data(), id.size(),
          reinterpret_cast<const std::uint8_t*>(options.data()), options.size(), &opening.value);
      AbiEntryAllocationGate::active = nullptr;
      if (opening.value) {
        pollStatus = waitDatabaseOperation(opening.value, ofsn_database_session_open_operation_poll, &state);
      }
      registration.cancel();
    }
    const bool fileAfter = fs::exists(fixture.database);
    const bool targetAllocation = gate.pointer != nullptr && gate.pointer == opening.value;
    auto* const sentinel = reinterpret_cast<ofsn_database_session_t*>(static_cast<std::uintptr_t>(1));
    auto* session = sentinel;
    const auto takeStatus = opening.value ? ofsn_database_session_open_operation_take_session(opening.value, &session) : OFSN_ERR_INTERNAL;
    const bool untouched = session == sentinel;
    if (session && session != sentinel) (void)ofsn_database_session_dispose(session);
    const auto destroyStatus = opening.value ? ofsn_database_session_open_operation_destroy(opening.value) : OFSN_ERR_INTERNAL;
    if (destroyStatus == OFSN_OK) opening.value = nullptr;
    const auto boolean = [](bool value) { return value ? "true" : "false"; };
    result(std::string("{\"gateHit\":") + boolean(gate.hit) + ",\"targetAllocation\":" + boolean(targetAllocation)
        + ",\"waitCompleted\":" + boolean(gate.waitCompleted)
        + ",\"entryStatus\":" + std::to_string(entryStatus)
        + ",\"connectionObserved\":" + boolean(trace.connection != nullptr)
        + ",\"fileCreated\":" + boolean(!fileBefore && fileAfter)
        + ",\"filePresenceUnchanged\":" + boolean(fileBefore == fileAfter)
        + ",\"pollStatus\":" + std::to_string(pollStatus)
        + ",\"failedState\":" + boolean(state == OFSN_DATABASE_OPERATION_FAILED)
        + ",\"takeStatus\":" + std::to_string(takeStatus)
        + ",\"outputUntouched\":" + boolean(untouched)
        + ",\"destroyStatus\":" + std::to_string(destroyStatus) + '}');
  }
