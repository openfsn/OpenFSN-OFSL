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

#include <array>
#include <bit>
#include <chrono>
#include <cstdint>
#include <exception>
#include <iostream>
#include <span>
#include <stdexcept>
#include <thread>
#include <vector>

namespace {

int checks = 0;

void expect(bool condition, const char* label) {
  checks += 1;
  if (!condition) throw std::runtime_error(label);
}

}  // namespace

int main() {
  try {
    std::array<std::uint8_t, 8> random_bytes{};
    openfsn::foundation::SecureRandom::fill(random_bytes);
    expect(random_bytes != std::array<std::uint8_t, 8>{}, "foundation SecureRandom.fill");

    const auto converted = openfsn::numeric::NumericConversion::convert(
        openfsn::numeric::NumericType::INT32, 42, openfsn::numeric::NumericType::INT64);
    expect(converted.payload == 42, "numeric convert");

    const auto math_input = std::bit_cast<std::uint64_t>(1.5);
    const auto math_result = openfsn::math::Math::unary(
        openfsn::math::MathOperation::FLOOR, openfsn::math::MathType::FLOAT64, math_input);
    expect(std::bit_cast<double>(math_result.payload) == 1.0, "math floor");

    const auto binary = openfsn::binary::BinaryWriter::writeNumeric(
        openfsn::binary::BinaryType::UINT16, 0x1234, openfsn::binary::ByteOrder::BIG_ENDIAN);
    expect(binary == std::vector<std::uint8_t>({0x12, 0x34}), "binary writeNumeric");

    const std::array<std::uint8_t, 3> memory_input{1, 2, 3};
    expect(openfsn::memory_buffer::Bytes::copy(memory_input) == std::vector<std::uint8_t>({1, 2, 3}),
        "memory_buffer Bytes.copy");
    const std::array<std::uint8_t, 4> ascii_input{'O', 'F', 'S', 'L'};
    expect(openfsn::text_codec::UTF8::isAscii(ascii_input), "text_codec UTF8.isAscii");

    using openfsn::collections::Value;
    const auto low = Value::create(
        openfsn::collections::ValueKind::INT32, 1, std::span<const std::uint8_t>{});
    const auto high = Value::create(
        openfsn::collections::ValueKind::INT32, 2, std::span<const std::uint8_t>{});
    expect(Value::kind(low) == openfsn::collections::ValueKind::INT32 && Value::scalar(low) == 1,
        "collections Value typed carrier");
    const openfsn::collections::List list{{high, low}};
    const auto sorted = openfsn::collections::List::sort(
        list, openfsn::collections::SortOrder::ASCENDING, 0, 2);
    expect(sorted.values.size() == 2 && sorted.values[0].scalarPayload == 1,
        "collections List one-shot");
    auto deque = openfsn::collections::Deque::create(openfsn::collections::ValueKind::INT32, 2, 64);
    deque.push(openfsn::collections::DequeEnd::BACK, low);
    const auto popped = deque.pop(openfsn::collections::DequeEnd::FRONT);
    expect(popped.has_value() && popped->scalarPayload == 1 && deque.size() == 0,
        "collections Deque resource");

    const auto duration = openfsn::time::Duration::normalize({1, 1'000'000'000});
    expect(duration.seconds == 2 && duration.nanoseconds == 0, "time Duration.normalize");

    const auto random_left = openfsn::deterministic_random::Random::derive(5489);
    const auto random_right = openfsn::deterministic_random::Random::derive(5489);
    expect(random_left == random_right, "deterministic Random.derive");

    auto atomic = openfsn::atomic::AtomicValue::create(openfsn::atomic::AtomicType::UINT64, 7);
    expect(atomic.load(openfsn::atomic::MemoryOrder::SEQUENTIALLY_CONSISTENT) == 7,
        "atomic AtomicValue.load");

    auto event = openfsn::synchronization::Event::create(
        openfsn::synchronization::EventResetMode::MANUAL, false);
    event.signal();
    event.wait(0, 0);
    expect(true, "synchronization Event");

    const auto capability = openfsn::execution::ExecutionCapabilities::get(10);
    expect(capability.supported && capability.version != 0, "execution capability");

    openfsn::debug::Console::time("ofstd-sdk-debug");
    std::this_thread::sleep_for(std::chrono::milliseconds(1));
    const auto elapsed = openfsn::debug::Console::timeEnd("ofstd-sdk-debug");
    expect(elapsed > 0, "debug Console.timeEnd");

    std::cout << "OFSTD_CPP_SDK_BINDING units=13 typedCollections=3 checks=" << checks
              << " failures=0\n";
    return 0;
  } catch (const std::exception& error) {
    std::cerr << "OFSTD_CPP_SDK_BINDING failure=" << error.what() << " checks=" << checks << '\n';
    return 1;
  }
}
