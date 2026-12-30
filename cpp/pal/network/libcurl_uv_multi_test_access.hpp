#pragma once

namespace ofsl::network::pal {

// 仅供本仓 Native HTTP fixture 驱动共享 runtime 内的 libcurl/libuv 同步回归。
void verifyLibcurlUvMultiWakeupForTest();
void verifyLibcurlUvMultiCloseWaitForTest();

}  // namespace ofsl::network::pal
