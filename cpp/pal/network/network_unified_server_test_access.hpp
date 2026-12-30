// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-unified-pal
// 统一单事件循环服务端测试钩子声明，供原生环回测试观察 SSE 失败与超时阶段时序。
#ifndef OPENFSN_OFSL_CPP_PAL_NETWORK_UNIFIED_SERVER_TEST_ACCESS_HPP_
#define OPENFSN_OFSL_CPP_PAL_NETWORK_UNIFIED_SERVER_TEST_ACCESS_HPP_

namespace ofsl::network::pal {

using NativeUnifiedServerTestHook = void (*)(int) noexcept;
void setNativeUnifiedServerTestHook(NativeUnifiedServerTestHook hook) noexcept;

}  // namespace ofsl::network::pal

#endif  // OPENFSN_OFSL_CPP_PAL_NETWORK_UNIFIED_SERVER_TEST_ACCESS_HPP_
