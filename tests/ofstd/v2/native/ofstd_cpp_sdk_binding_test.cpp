#include "Foundation.hpp"
#include "Numeric.hpp"
#include "Math.hpp"
#include "Binary.hpp"
#include "MemoryBuffer.hpp"
#include "TextCodec.hpp"
#include "Collections.hpp"
#include "Time.hpp"
#include "DeterministicRandom.hpp"
#include "Atomic.hpp"
#include "Synchronization.hpp"
#include "Execution.hpp"
#include "Debug.hpp"
#include "TextUtils.hpp"

#include <array>
#include <bit>
#include <chrono>
#include <cstdint>
#include <exception>
#include <iostream>
#include <stdexcept>
#include <thread>

namespace {

int checks = 0;

void expect(bool condition, const char* label) {
  checks += 1;
  if (!condition) throw std::runtime_error(label);
}

template <typename T>
T unwrap(openfsn::Result<T>&& result, const char* label) {
  if (!result.ok()) throw std::runtime_error(label);
  if constexpr (!std::is_void_v<T>) return std::move(result.value());
}

void requireOk(const openfsn::Status& status, const char* label) {
  if (!status.ok()) throw std::runtime_error(label);
}

}  // namespace

int main() {
  try {
    std::array<std::uint8_t, 8> random_bytes{};
    const auto fill_status = openfsn::foundation::SecureRandom::fill(
        random_bytes.data(), random_bytes.size());
    expect(fill_status.ok() && random_bytes != std::array<std::uint8_t, 8>{},
        "foundation SecureRandom.fill");

    const auto converted = unwrap(openfsn::numeric::NumericConversion::convert(
        openfsn::numeric::NumericType::INT32, 42, openfsn::numeric::NumericType::INT64),
        "numeric convert");
    expect(converted.payload == 42, "numeric convert");

    const auto math_input = std::bit_cast<std::uint64_t>(1.5);
    const auto math_result = unwrap(openfsn::math::Math::unary(
        openfsn::math::MathOperation::FLOOR, openfsn::math::MathType::FLOAT64, math_input),
        "math floor");
    expect(std::bit_cast<double>(math_result.payload) == 1.0, "math floor");

    const auto binary = unwrap(openfsn::binary::BinaryWriter::writeNumeric(
        openfsn::binary::BinaryType::UINT16, 0x1234, openfsn::binary::ByteOrder::BIG_ENDIAN),
        "binary writeNumeric");
    expect(binary == openfsn::Bytes({0x12, 0x34}), "binary writeNumeric");

    const std::uint8_t memory_input[3]{1, 2, 3};
    const auto copied = unwrap(openfsn::memory_buffer::Bytes::copy(
        openfsn::ByteSpan(memory_input, 3)), "memory_buffer Bytes.copy");
    expect(copied == openfsn::Bytes({1, 2, 3}), "memory_buffer Bytes.copy");
    const std::uint8_t ascii_input[4]{'O', 'F', 'S', 'L'};
    const auto ascii_ok = unwrap(openfsn::text_codec::UTF8::isAscii(
        openfsn::ByteSpan(ascii_input, 4)), "text_codec UTF8.isAscii");
    expect(ascii_ok, "text_codec UTF8.isAscii");

    using openfsn::collections::Value;
    const auto low = unwrap(Value::create(
        openfsn::collections::ValueKind::INT32, 1, openfsn::ByteSpan{}),
        "collections Value.create low");
    const auto high = unwrap(Value::create(
        openfsn::collections::ValueKind::INT32, 2, openfsn::ByteSpan{}),
        "collections Value.create high");
    const auto low_kind = unwrap(Value::kind(low), "collections Value.kind");
    const auto low_scalar = unwrap(Value::scalar(low), "collections Value.scalar");
    expect(low_kind == openfsn::collections::ValueKind::INT32 && low_scalar == 1,
        "collections Value typed carrier");
    const openfsn::collections::List list{{high, low}};
    const auto sorted = unwrap(openfsn::collections::List::sort(
        list, openfsn::collections::SortOrder::ASCENDING, 0, 2),
        "collections List.sort");
    expect(sorted.values.size() == 2 && sorted.values[0].scalarPayload == 1,
        "collections List one-shot");
    auto deque = unwrap(openfsn::collections::Deque::create(
        openfsn::collections::ValueKind::INT32, 2, 64), "collections Deque.create");
    requireOk(deque.push(openfsn::collections::DequeEnd::BACK, low), "collections Deque.push");
    const auto popped = unwrap(deque.pop(openfsn::collections::DequeEnd::FRONT),
        "collections Deque.pop");
    const auto deque_size = unwrap(deque.size(), "collections Deque.size");
    expect(popped.has_value() && popped->scalarPayload == 1 && deque_size == 0,
        "collections Deque resource");

    const auto duration = unwrap(openfsn::time::Duration::normalize({1, 1'000'000'000}),
        "time Duration.normalize");
    expect(duration.seconds == 2 && duration.nanoseconds == 0, "time Duration.normalize");

    const auto random_left = unwrap(openfsn::deterministic_random::Random::derive(5489),
        "deterministic Random.derive left");
    const auto random_right = unwrap(openfsn::deterministic_random::Random::derive(5489),
        "deterministic Random.derive right");
    expect(random_left == random_right, "deterministic Random.derive");

    auto atomic = unwrap(openfsn::atomic::AtomicValue::create(
        openfsn::atomic::AtomicType::UINT64, 7), "atomic AtomicValue.create");
    const auto loaded = unwrap(atomic.load(openfsn::atomic::MemoryOrder::SEQUENTIALLY_CONSISTENT),
        "atomic AtomicValue.load");
    expect(loaded == 7, "atomic AtomicValue.load");

    auto event = unwrap(openfsn::synchronization::Event::create(
        openfsn::synchronization::EventResetMode::MANUAL, false), "synchronization Event.create");
    requireOk(event.signal(), "synchronization Event.signal");
    requireOk(event.wait(0, 0), "synchronization Event.wait");
    expect(true, "synchronization Event");

    const auto capability = unwrap(openfsn::execution::ExecutionCapabilities::get(10),
        "execution capability");
    expect(capability.supported && capability.version != 0, "execution capability");

    requireOk(openfsn::debug::Console::time("ofstd-sdk-debug"), "debug Console.time");
    std::this_thread::sleep_for(std::chrono::milliseconds(1));
    const auto elapsed = unwrap(openfsn::debug::Console::timeEnd("ofstd-sdk-debug"),
        "debug Console.timeEnd");
    expect(elapsed > 0, "debug Console.timeEnd");

    const auto formatted = unwrap(openfsn::text_utils::TextUtils::formatTemplate(
        "hello {0}", openfsn::Array<openfsn::String>{"ofsl"}, 64U),
        "text_utils TextUtils.formatTemplate");
    expect(formatted == "hello ofsl", "text_utils TextUtils.formatTemplate");

    std::cout << "OFSTD_CPP_SDK_BINDING units=14 typedCollections=3 checks=" << checks
              << " failures=0\n";
    return 0;
  } catch (const std::exception& error) {
    std::cerr << "OFSTD_CPP_SDK_BINDING failure=" << error.what() << " checks=" << checks << '\n';
    return 1;
  }
}
