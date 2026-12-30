#pragma once

// 只在受控只读连接的真实关闭回调中等待，使 Core 持有其会话锁。
struct CloseTraceGate final {
  inline static std::atomic<CloseTraceGate*> installing{nullptr};
  std::mutex mutex;
  std::condition_variable changed;
  std::atomic<bool> traceFailed{false};
  sqlite3* connection = nullptr;
  bool connectionOnly = false;
  bool armed = false;
  bool entered = false;
  bool released = false;
  bool timedOut = false;
  std::chrono::milliseconds waitLimit{350};

  static int trace(unsigned event, void* state, void* connection, void*) noexcept {
    auto& gate = *static_cast<CloseTraceGate*>(state);
    try {
      std::unique_lock lock(gate.mutex);
      if (!gate.armed) return 0;
      if (event != SQLITE_TRACE_CLOSE || connection != gate.connection) {
        gate.traceFailed = true;
        gate.changed.notify_all();
        return 0;
      }
      gate.entered = true;
      gate.changed.notify_all();
      if (!gate.changed.wait_for(lock, gate.waitLimit, [&] { return gate.released; }))
        gate.timedOut = true;
    } catch (...) {
      gate.traceFailed = true;
      gate.changed.notify_all();
    }
    return 0;
  }

  static int attach(sqlite3* connection, char**, const sqlite3_api_routines*) noexcept {
    auto* gate = installing.load(std::memory_order_acquire);
    if (!gate) return SQLITE_OK;
    if (gate->connection) return SQLITE_ERROR;
    gate->connection = connection;
    if (gate->connectionOnly) return SQLITE_OK;
    return sqlite3_trace_v2(connection, SQLITE_TRACE_CLOSE, &trace, gate);
  }

  void release() noexcept {
    {
      std::lock_guard lock(mutex);
      released = true;
    }
    changed.notify_all();
  }
};

struct TraceRegistration final {
  using Entry = void (*)(void);
  bool active = false;
  static Entry entry() noexcept { return reinterpret_cast<Entry>(&CloseTraceGate::attach); }
  explicit TraceRegistration(CloseTraceGate& gate) {
    if (CloseTraceGate::installing.load(std::memory_order_acquire) || sqlite3_auto_extension(entry()) != SQLITE_OK)
      throw std::runtime_error("无法注册 SQLite 关闭观察器");
    active = true;
    CloseTraceGate::installing.store(&gate, std::memory_order_release);
  }
  TraceRegistration(const TraceRegistration&) = delete;
  TraceRegistration& operator=(const TraceRegistration&) = delete;
  ~TraceRegistration() {
    CloseTraceGate::installing.store(nullptr, std::memory_order_release);
    if (active) (void)sqlite3_cancel_auto_extension(entry());
  }
  void cancel() {
    CloseTraceGate::installing.store(nullptr, std::memory_order_release);
    const auto removed = sqlite3_cancel_auto_extension(entry());
    active = false;
    if (removed != 1) throw std::runtime_error("无法移除 SQLite 关闭观察器");
  }
};

template <typename Operation, ofsn_status_t (*Destroy)(Operation*)>
struct GatedOperation final {
  CloseTraceGate gate;
  ofsn_database_session_t* guard = nullptr;
  Operation* operation = nullptr;
  ofsn_status_t closeStatus = OFSN_ERR_INTERNAL;
  ofsn_status_t startStatus = OFSN_ERR_INTERNAL;
  std::atomic<bool> closeDone{false};
  std::atomic<bool> operationDone{false};
  std::thread closeThread;
  std::thread operationThread;
  std::chrono::milliseconds finishLimit{100};

  GatedOperation() = default;
  GatedOperation(const GatedOperation&) = delete;
  GatedOperation& operator=(const GatedOperation&) = delete;
  ~GatedOperation() {
    finish();
    if (guard) {
      const auto status = ofsn_database_session_dispose(guard);
      if (status != OFSN_OK && status != OFSN_ERR_NOT_INITIALIZED) {
        std::fputs("受控 SQLite 会话清理失败\n", stderr);
        std::terminate();
      }
    }
    if (operation) (void)Destroy(operation);
  }

  void finish() noexcept {
    gate.release();
    const auto deadline = std::chrono::steady_clock::now() + finishLimit;
    while ((closeThread.joinable() && !closeDone.load(std::memory_order_acquire))
        || (operationThread.joinable() && !operationDone.load(std::memory_order_acquire))) {
      if (std::chrono::steady_clock::now() >= deadline) {
        std::fputs("受控会话夹具线程未在期限内退出\n", stderr);
        std::terminate();
      }
      std::this_thread::yield();
    }
    if (closeThread.joinable()) {
      closeThread.join();
      if (closeStatus == OFSN_OK) guard = nullptr;
    }
    if (operationThread.joinable()) operationThread.join();
  }
};

using GatedCommit = GatedOperation<ofsn_database_session_commit_operation_t,
    ofsn_database_session_commit_operation_destroy>;
using GatedFind = GatedOperation<ofsn_database_repository_find_operation_t,
    ofsn_database_repository_find_operation_destroy>;
using GatedInsert = GatedOperation<ofsn_database_repository_insert_operation_t,
    ofsn_database_repository_insert_operation_destroy>;
