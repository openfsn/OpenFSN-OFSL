#include "cpp/host/linux/d05_message.hpp"

#include <array>
#include <cerrno>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <iostream>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include <unistd.h>

#if defined(_WIN32)
#include <fcntl.h>
#include <io.h>
#endif

namespace {
using namespace ofsl::host::linux_d05;

[[noreturn]] void fail(std::string_view message) {
  throw std::runtime_error(std::string(message));
}

void require(bool condition, std::string_view message) {
  if (!condition) fail(message);
}

void writeExact(const std::uint8_t* bytes, std::size_t length) {
  if (length == 0) return;
  std::cout.write(reinterpret_cast<const char*>(bytes), static_cast<std::streamsize>(length));
  std::cout.flush();
  if (!std::cout) fail("标准输出写入失败");
}

void readExact(std::uint8_t* bytes, std::size_t length) {
  if (length == 0) return;
  std::cin.read(reinterpret_cast<char*>(bytes), static_cast<std::streamsize>(length));
  if (std::cin.gcount() != static_cast<std::streamsize>(length)) fail("标准输入在预期响应帧结束前关闭");
}

struct FramePacket final {
  FrameFields fields{};
  std::vector<std::uint8_t> bytes;
};

FramePacket readFrame() {
  std::array<std::uint8_t, kFrameHeaderBytes> header{};
  readExact(header.data(), header.size());
  FrameFields fields{};
  require(decode_frame_header(header.data(), header.size(), fields), "响应帧头无效");
  FramePacket packet{};
  packet.fields = fields;
  packet.bytes.resize(kFrameHeaderBytes + fields.payload_bytes);
  std::memcpy(packet.bytes.data(), header.data(), header.size());
  readExact(packet.bytes.data() + kFrameHeaderBytes, fields.payload_bytes);
  const std::uint8_t* payload = nullptr;
  require(decode_message_frame(packet.bytes.data(), packet.bytes.size(), packet.fields, &payload), "响应帧长度无效");
  return packet;
}

struct ApplicationResponse final {
  ApplicationEnvelope envelope{};
  std::string part1;
  std::string part2;
};

class StdioWorkloadClient final {
public:
  ApplicationResponse call(std::uint32_t opcode, std::uint64_t resourceId,
                           std::string_view part1, std::string_view part2,
                           std::int32_t expectedStatus, bool returnsOpaqueId = false) {
    const std::uint64_t sequence = nextInputSequence_++;
    const std::uint64_t operationId = nextOperationId_++;
    ApplicationEnvelope envelope{};
    envelope.resource_id = resourceId;
    envelope.part1_length = static_cast<std::uint32_t>(part1.size());
    envelope.part2_length = static_cast<std::uint32_t>(part2.size());
    std::vector<std::uint8_t> body;
    require(make_logical_body(envelope,
        reinterpret_cast<const std::uint8_t*>(part1.data()), part1.size(),
        reinterpret_cast<const std::uint8_t*>(part2.data()), part2.size(),
        kMaximumRequestBytes, body), "请求体超出 D05 限制");

    FrameFields header{};
    header.type = kRequestType;
    header.opcode = opcode;
    header.sequence = sequence;
    header.operation_id = operationId;
    header.logical_total = static_cast<std::uint32_t>(body.size());
    header.fragment_count = static_cast<std::uint16_t>((body.size() + kMaximumPayloadBytes - 1) / kMaximumPayloadBytes);
    require(header.fragment_count != 0, "请求分片数无效");

    std::array<std::uint8_t, kMaximumFrameBytes> frame{};
    std::size_t frameLength = 0;
    for (std::size_t index = 0; index < header.fragment_count; ++index) {
      require(encode_message_frames(header, body, frame, frameLength, index), "请求帧编码失败");
      writeExact(frame.data(), frameLength);
    }

    const auto response = readResponse(opcode, sequence + 1, operationId);
    ApplicationResponse result{};
    require(decode_application_envelope(response, result.envelope), "响应应用封套无效");
    std::fprintf(stderr, "D05_RESPONSE opcode=%u expected_status=%d actual_status=%d\n",
        opcode, expectedStatus, result.envelope.status);
    require(result.envelope.status == expectedStatus, "响应状态与该步骤预期不符");
    if (returnsOpaqueId) {
      require(result.envelope.resource_id != 0, "成功响应未返回不透明资源句柄");
    } else {
      require(result.envelope.resource_id == resourceId, "响应资源句柄与请求不一致");
    }
    const auto* bytes = response.bytes.data() + kApplicationEnvelopeBytes;
    result.part1.assign(reinterpret_cast<const char*>(bytes), result.envelope.part1_length);
    result.part2.assign(reinterpret_cast<const char*>(bytes + result.envelope.part1_length), result.envelope.part2_length);
    std::fprintf(stderr, "D05_ACCEPT opcode=%u status=%d resource_id=%llu\n", opcode, expectedStatus, static_cast<unsigned long long>(result.envelope.resource_id));
    return result;
  }

private:
  LogicalMessage readResponse(std::uint32_t opcode, std::uint64_t sequence, std::uint64_t operationId) {
    FramePacket first = readFrame();
    require(first.fields.type == kResponseType && first.fields.opcode == opcode
        && first.fields.sequence == sequence && first.fields.operation_id == operationId,
        "响应关联字段不匹配");
    if (!responseEpoch_) {
      bool nonzero = false;
      for (const auto byte : first.fields.epoch) nonzero = nonzero || byte != 0;
      require(nonzero, "响应 epoch 为空");
      responseEpoch_ = first.fields.epoch;
    }

    MessageAssembler assembler{};
    require(begin_message(first.fields, kResponseType, *responseEpoch_, sequence,
        kMaximumResponseBytes, assembler), "响应首分片不符合 D05 合同");
    const auto* firstPayload = first.bytes.data() + kFrameHeaderBytes;
    require(append_message_frame(assembler, first.fields, firstPayload, first.fields.payload_bytes),
        "响应首分片无法组装");
    for (std::uint16_t index = 1; index < first.fields.fragment_count; ++index) {
      FramePacket next = readFrame();
      require(append_message_frame(assembler, next.fields, next.bytes.data() + kFrameHeaderBytes,
          next.fields.payload_bytes), "响应后续分片无法组装");
    }
    LogicalMessage response{};
    require(finish_message(std::move(assembler), response), "响应消息未完整收口");
    return response;
  }

  std::uint64_t nextInputSequence_ = 1;
  std::uint64_t nextOperationId_ = 2;
  std::optional<std::array<std::uint8_t, 16>> responseEpoch_;
};

constexpr std::int32_t kOk = 0;
constexpr std::int32_t kPermissionDenied = -9;
constexpr std::uint32_t kSessionOpen = 1;
constexpr std::uint32_t kRepositoryGet = 2;
constexpr std::uint32_t kSessionBegin = 3;
constexpr std::uint32_t kSessionCommit = 4;
constexpr std::uint32_t kSessionRollback = 5;
constexpr std::uint32_t kSessionDispose = 6;
constexpr std::uint32_t kRepositoryFind = 7;
constexpr std::uint32_t kRepositoryInsert = 8;
constexpr std::uint32_t kRepositoryUpdate = 9;
constexpr std::uint32_t kRepositoryRemove = 10;
constexpr std::uint32_t kRepositoryDispose = 11;
constexpr std::string_view kOpenOptions = R"({"timeoutMs":null})";
constexpr std::string_view kEntityKey = R"({"key":{"id":{"boolValue":null,"bytesValue":null,"dateValue":null,"decimalValue":null,"float64Value":null,"int64Value":"17","tag":3,"textValue":null,"uint64Value":null,"utcDateTimeValue":null}}})";
constexpr std::string_view kInitialRecord = R"({"id":{"boolValue":null,"bytesValue":null,"dateValue":null,"decimalValue":null,"float64Value":null,"int64Value":"17","tag":3,"textValue":null,"uint64Value":null,"utcDateTimeValue":null},"value":{"boolValue":null,"bytesValue":null,"dateValue":null,"decimalValue":null,"float64Value":null,"int64Value":"9007199254740993","tag":3,"textValue":null,"uint64Value":null,"utcDateTimeValue":null}})";
constexpr std::string_view kUpdatedPatch = R"({"value":{"boolValue":null,"bytesValue":null,"dateValue":null,"decimalValue":null,"float64Value":null,"int64Value":"9007199254740995","tag":3,"textValue":null,"uint64Value":null,"utcDateTimeValue":null}})";

void requireContains(std::string_view value, std::string_view expected, std::string_view label) {
  if (value.find(expected) == std::string_view::npos) fail(label);
}

std::uint64_t openSession(StdioWorkloadClient& client) {
  const auto response = client.call(kSessionOpen, 0, "matrix", kOpenOptions, kOk, true);
  require(response.part1.empty() && response.part2.empty(), "session_open 意外返回数据体");
  return response.envelope.resource_id;
}

std::uint64_t getRecordsRepository(StdioWorkloadClient& client, std::uint64_t sessionId) {
  const auto response = client.call(kRepositoryGet, sessionId, "records", {}, kOk, true);
  require(response.part1.empty() && response.part2.empty(), "repository_get 意外返回数据体");
  return response.envelope.resource_id;
}

void dispose(StdioWorkloadClient& client, std::uint64_t repositoryId, std::uint64_t sessionId) {
  const auto repository = client.call(kRepositoryDispose, repositoryId, {}, {}, kOk);
  require(repository.part1.empty() && repository.part2.empty(), "repository_dispose 意外返回数据体");
  const auto session = client.call(kSessionDispose, sessionId, {}, {}, kOk);
  require(session.part1.empty() && session.part2.empty(), "session_dispose 意外返回数据体");
}

void runPositive() {
  StdioWorkloadClient client;
  const auto sessionId = openSession(client);
  const auto repositoryId = getRecordsRepository(client, sessionId);

  client.call(kSessionBegin, sessionId, {}, {}, kOk);
  const auto inserted = client.call(kRepositoryInsert, repositoryId, kInitialRecord, {}, kOk);
  requireContains(inserted.part1, R"("affectedRows":"1")", "insert 未返回一行变更");
  client.call(kSessionCommit, sessionId, {}, {}, kOk);

  const auto firstRead = client.call(kRepositoryFind, repositoryId, kEntityKey, {}, kOk);
  requireContains(firstRead.part1, R"("int64Value":"9007199254740993")", "insert 后 find 未读回 smoke 值");

  client.call(kSessionBegin, sessionId, {}, {}, kOk);
  client.call(kRepositoryUpdate, repositoryId, kEntityKey, kUpdatedPatch, kOk);
  client.call(kSessionRollback, sessionId, {}, {}, kOk);
  const auto rollbackRead = client.call(kRepositoryFind, repositoryId, kEntityKey, {}, kOk);
  requireContains(rollbackRead.part1, R"("int64Value":"9007199254740993")", "rollback 后 find 值不符");

  const auto updated = client.call(kRepositoryUpdate, repositoryId, kEntityKey, kUpdatedPatch, kOk);
  requireContains(updated.part1, R"("affectedRows":"1")", "update 未返回一行变更");
  const auto updatedRead = client.call(kRepositoryFind, repositoryId, kEntityKey, {}, kOk);
  requireContains(updatedRead.part1, R"("int64Value":"9007199254740995")", "update 后 find 未读回 smoke 值");

  const auto removed = client.call(kRepositoryRemove, repositoryId, kEntityKey, {}, kOk);
  requireContains(removed.part1, R"("affectedRows":"1")", "remove 未返回一行变更");
  const auto absent = client.call(kRepositoryFind, repositoryId, kEntityKey, {}, kOk);
  require(absent.part1 == "null", "remove 后 find 未返回 null");
  dispose(client, repositoryId, sessionId);
}

void runReadOnlyRejection() {
  StdioWorkloadClient client;
  const auto sessionId = openSession(client);
  const auto repositoryId = getRecordsRepository(client, sessionId);
  const auto denied = client.call(kRepositoryInsert, repositoryId, kInitialRecord, {}, kPermissionDenied);
  require(denied.part1.empty() && denied.part2.empty(), "权限拒绝响应不应包含业务数据");
  dispose(client, repositoryId, sessionId);
}

char readControl() {
  char action = '\0';
  for (;;) {
    const auto count = ::read(STDIN_FILENO, &action, 1);
    if (count == 1) return action;
    if (count < 0 && errno == EINTR) continue;
    fail("事务屏障控制管道已关闭");
  }
}

void closeHostInput() {
  std::cout.flush();
  require(static_cast<bool>(std::cout), "选择器未完整写入 Host stdin");
  require(::close(STDOUT_FILENO) == 0, "Host stdin half-close 失败");
}

void drainHostOutput() {
  std::array<char, 4096> bytes{};
  std::size_t drained = 0;
  while (std::cin.read(bytes.data(), static_cast<std::streamsize>(bytes.size())) || std::cin.gcount() > 0) {
    drained += static_cast<std::size_t>(std::cin.gcount());
  }
  require(std::cin.eof(), "Host stdout drain 未自然 EOF");
  std::fprintf(stderr, "D05_TEST_CLIENT_DRAIN bytes=%zu\n", drained);
}

void writeSelector(std::string_view selector) {
  std::string line(selector);
  line.push_back('\n');
  writeExact(reinterpret_cast<const std::uint8_t*>(line.data()), line.size());
}

void runT16Barrier() {
  writeSelector("t16-barrier");
  require(readControl() == 's', "启动前屏障控制值无效");
  writeSelector("continue");
  require(readControl() == 'r', "READY 屏障控制值无效");
  writeSelector("ready-release");
  require(readControl() == 'b', "数据库副件屏障控制值无效");
  writeSelector("database-release");
  drainHostOutput();
}

void runGuestDrivenTransactionBarrier(char expectedAction) {
  writeSelector("transaction-barrier");
  const char action = readControl();
  require(action == expectedAction, "事务屏障控制值无效");
  if (action == 'c') writeSelector("commit");
  else if (action == 'r') writeSelector("revoke");
  else if (action == 'x') writeSelector("exit");
  else fail("事务屏障控制值无效");
  drainHostOutput();
}

void runGuestDrivenCommitBarrier() {
  writeSelector("transaction-commit-barrier");
  require(readControl() == 'c', "commit winner 控制值无效");
  writeSelector("commit");
  require(readControl() == 'd', "commit close 控制值无效");
  writeSelector("commit-close");
  drainHostOutput();
}

void runSelectorAndDrain(std::string_view selector) {
  writeSelector(selector);
  closeHostInput();
  drainHostOutput();
}
}  // namespace

int main(int argc, char** argv) {
#if defined(_WIN32)
  if (_setmode(_fileno(stdin), _O_BINARY) == -1 || _setmode(_fileno(stdout), _O_BINARY) == -1) {
    std::fprintf(stderr, "D05_ACCEPT binary stdio mode setup failed\n");
    return 2;
  }
#endif
  std::ios::sync_with_stdio(false);
  std::cin.tie(nullptr);
  if (argc != 2) {
    std::fprintf(stderr, "usage: workload_client diagnostics|read-only-rejection|t16-barrier|transaction-commit|transaction-revoke|transaction-exit|commit-eof-race|bad-frame|wrong-sequence|forged-credentials|stale-epoch=<hex>|readback-committed|readback-absent|readback-any|drain\n");
    return 2;
  }
  try {
    const std::string_view mode(argv[1]);
    if (mode == "diagnostics") { writeSelector("normal"); runPositive(); }
    else if (mode == "read-only-rejection") { writeSelector("normal"); runReadOnlyRejection(); }
    else if (mode == "t16-barrier") runT16Barrier();
    else if (mode == "transaction-commit") runGuestDrivenCommitBarrier();
    else if (mode == "transaction-revoke") runGuestDrivenTransactionBarrier('r');
    else if (mode == "transaction-exit") runGuestDrivenTransactionBarrier('x');
    else if (mode == "commit-eof-race") runSelectorAndDrain("commit-eof-race");
    else if (mode == "bad-frame") runSelectorAndDrain("bad-frame");
    else if (mode == "wrong-sequence") runSelectorAndDrain("wrong-sequence");
    else if (mode == "forged-credentials") runSelectorAndDrain("forged-credentials");
    else if (mode.starts_with("stale-epoch=")) runSelectorAndDrain(std::string("stale-epoch ") + std::string(mode.substr(12)));
    else if (mode == "readback-committed") runSelectorAndDrain("readback-committed");
    else if (mode == "readback-absent") runSelectorAndDrain("readback-absent");
    else if (mode == "readback-any") runSelectorAndDrain("readback-any");
    else if (mode == "drain") { writeSelector("normal"); closeHostInput(); drainHostOutput(); }
    else fail("未知场景");
    return 0;
  } catch (const std::exception& error) {
    std::fprintf(stderr, "D05_ACCEPT failure: %s\n", error.what());
    return 1;
  }
}
