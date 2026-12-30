# @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-oss-cmake
# libcurl 只消费仓内静态 ofsl_ngtcp2 与 ofsl_ngtcp2_crypto_boringssl 目标。
if(NOT TARGET ofsl_ngtcp2 OR NOT TARGET ofsl_ngtcp2_crypto_boringssl)
    message(FATAL_ERROR "查找 libcurl QUIC 依赖前必须定义 ofsl_ngtcp2 与 ofsl_ngtcp2_crypto_boringssl")
endif()
get_target_property(NGTCP2_INCLUDE_DIRS ofsl_ngtcp2 INTERFACE_INCLUDE_DIRECTORIES)
set(NGTCP2_INCLUDE_DIR "${NGTCP2_INCLUDE_DIRS}")
set(NGTCP2_LIBRARIES ofsl_ngtcp2_crypto_boringssl ofsl_ngtcp2)
set(NGTCP2_VERSION "1.9.1")
set(NGTCP2_BoringSSL_FOUND TRUE)
set(NGTCP2_FOUND TRUE)
