#include "ofsn_memory_buffer.h"
#include "ofsn_status.h"

#include <cstdint>
#include <iostream>
#include <vector>

namespace {

struct State final {
  std::uint64_t checks = 0;
  std::uint64_t failures = 0;

  void expect(bool condition, const char* message) {
    ++checks;
    if (condition) return;
    ++failures;
    std::cerr << "FAIL " << message << '\n';
  }
};

}  // 匿名命名空间

int main() {
  State state;
  const std::vector<std::uint8_t> initial{1, 2, 3};
  const std::vector<std::uint8_t> extra{4, 5};
  const std::vector<std::uint8_t> inserted{9};
  ofsn_memory_buffer_t* buffer = nullptr;
  state.expect(ofsn_memory_buffer_create(16, &buffer) == OFSN_OK && buffer != nullptr,
               "Buffer.create 应创建唯一资源");
  if (buffer == nullptr) return 1;

  std::uint64_t value = 0;
  state.expect(ofsn_memory_buffer_size_get(buffer, &value) == OFSN_OK && value == 0,
               "Buffer.size 初始为零");
  state.expect(ofsn_memory_buffer_max_size_get(buffer, &value) == OFSN_OK && value == 16,
               "Buffer.maxSize 应保持构造上限");
  state.expect(ofsn_memory_buffer_capacity_get(buffer, &value) == OFSN_OK && value <= 16,
               "Buffer.capacity 不得超过 maxSize");
  state.expect(ofsn_memory_buffer_reserve(buffer, 8) == OFSN_OK,
               "Buffer.reserve 应接受上限内容量");
  state.expect(ofsn_memory_buffer_resize(buffer, 3, 7) == OFSN_OK,
               "Buffer.resize 应填充值");
  state.expect(ofsn_memory_buffer_set(buffer, initial.data(), initial.size()) == OFSN_OK,
               "Buffer.set 应复制宿主输入");
  state.expect(ofsn_memory_buffer_append(buffer, extra.data(), extra.size()) == OFSN_OK,
               "Buffer.append 应追加宿主输入");
  state.expect(ofsn_memory_buffer_insert(buffer, 1, inserted.data(), inserted.size()) == OFSN_OK,
               "Buffer.insert 应按 offset 插入");
  state.expect(ofsn_memory_buffer_erase(buffer, 2, 1) == OFSN_OK,
               "Buffer.erase 应删除指定范围");

  std::uint64_t required = 0;
  state.expect(ofsn_memory_buffer_read(buffer, 0, 5, nullptr, 0, &required) == OFSN_OK
                   && required == 5,
               "Buffer.read probe 应返回 required length");
  std::vector<std::uint8_t> output(required);
  state.expect(ofsn_memory_buffer_read(
                   buffer, 0, 5, output.data(), output.size() - 1, &required)
                   == OFSN_ERR_BUFFER_TOO_SMALL,
               "Buffer.read undersized 应返回 BUFFER_TOO_SMALL");
  state.expect(ofsn_memory_buffer_read(
                   buffer, 0, 5, output.data(), output.size(), &required) == OFSN_OK
                   && output == std::vector<std::uint8_t>({1, 9, 3, 4, 5}),
               "Buffer.read 第二阶段应写入完整副本");

  ofsn_memory_buffer_t* copied = nullptr;
  state.expect(ofsn_memory_buffer_copy_create(
                   initial.data(), initial.size(), 8, &copied) == OFSN_OK
                   && copied != nullptr,
               "Buffer.copyCreate 应拥有输入副本");
  if (copied != nullptr) {
    state.expect(ofsn_memory_buffer_destroy(copied) == OFSN_OK,
                 "复制 Buffer 应可销毁");
  }
  state.expect(ofsn_memory_buffer_clear(buffer) == OFSN_OK,
               "Buffer.clear 应清空内容");
  state.expect(ofsn_memory_buffer_size_get(buffer, &value) == OFSN_OK && value == 0,
               "Buffer.clear 后 size 应为零");
  state.expect(ofsn_memory_buffer_reserve(buffer, 17) == OFSN_ERR_INVALID_ARG,
               "Buffer.reserve 超过 maxSize 必须 fail-fast");
  state.expect(ofsn_memory_buffer_destroy(buffer) == OFSN_OK,
               "Buffer.destroy 应释放资源");

  std::cout << "OFSTD_WAVE2_NATIVE unit=memory_buffer checks=" << state.checks
            << " failures=" << state.failures << '\n';
  return state.failures == 0 ? 0 : 1;
}
