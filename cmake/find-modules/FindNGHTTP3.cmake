# @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-oss-cmake
# libcurl 只消费仓内静态 ofsl_nghttp3 目标。
if(NOT TARGET ofsl_nghttp3)
    message(FATAL_ERROR "查找 libcurl HTTP/3 依赖前必须定义 ofsl_nghttp3")
endif()
get_target_property(NGHTTP3_INCLUDE_DIRS ofsl_nghttp3 INTERFACE_INCLUDE_DIRECTORIES)
set(NGHTTP3_INCLUDE_DIR "${NGHTTP3_INCLUDE_DIRS}")
set(NGHTTP3_LIBRARIES ofsl_nghttp3)
set(NGHTTP3_VERSION "1.9.0")
set(NGHTTP3_FOUND TRUE)
