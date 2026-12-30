# @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-oss-cmake
# libcurl 只消费仓内静态 ofsl_nghttp2 目标。
if(NOT TARGET ofsl_nghttp2)
    message(FATAL_ERROR "查找 libcurl HTTP/2 依赖前必须定义 ofsl_nghttp2")
endif()
get_target_property(NGHTTP2_INCLUDE_DIRS ofsl_nghttp2 INTERFACE_INCLUDE_DIRECTORIES)
set(NGHTTP2_INCLUDE_DIR "${NGHTTP2_INCLUDE_DIRS}")
set(NGHTTP2_LIBRARIES ofsl_nghttp2)
set(NGHTTP2_VERSION "1.69.0")
set(NGHTTP2_FOUND TRUE)
