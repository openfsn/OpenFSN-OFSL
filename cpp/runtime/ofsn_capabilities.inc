#if defined(__EMSCRIPTEN__) || defined(OFSL_EXECUTION_DISABLE_PARALLEL_THREADS)
#define OFSL_CONCURRENCY_CAPABILITY_SUPPORTED 0
#else
#define OFSL_CONCURRENCY_CAPABILITY_SUPPORTED 1
#endif

case OFSN_CAPABILITY_FOUNDATION:
  *out_version = OFSN_OFSTD_VERSION;
  *out_supported = 1;
  return OFSN_OK;

case OFSN_CAPABILITY_MEMORY:
  *out_version = OFSN_OFSTD_VERSION;
  *out_supported = 1;
  return OFSN_OK;

case OFSN_CAPABILITY_STATUS:
  *out_version = OFSN_OFSTD_VERSION;
  *out_supported = 1;
  return OFSN_OK;

case OFSN_CAPABILITY_RANDOM:
  *out_version = OFSN_OFSTD_VERSION;
  *out_supported = 1;
  return OFSN_OK;

case OFSN_CAPABILITY_TIME:
  *out_version = OFSN_OFSTD_VERSION;
  *out_supported = 1;
  return OFSN_OK;

case OFSN_CAPABILITY_DETERMINISTIC_RANDOM:
  *out_version = OFSN_OFSTD_VERSION;
  *out_supported = 1;
  return OFSN_OK;

case OFSN_CAPABILITY_ATOMIC:
  *out_version = OFSN_OFSTD_VERSION;
  *out_supported = OFSL_CONCURRENCY_CAPABILITY_SUPPORTED;
  return OFSN_OK;

case OFSN_CAPABILITY_SYNCHRONIZATION:
  *out_version = OFSN_OFSTD_VERSION;
  *out_supported = OFSL_CONCURRENCY_CAPABILITY_SUPPORTED;
  return OFSN_OK;

case OFSN_CAPABILITY_BLOCKING_WAIT:
  *out_version = OFSN_OFSTD_VERSION;
  *out_supported = OFSL_CONCURRENCY_CAPABILITY_SUPPORTED;
  return OFSN_OK;

case OFSN_CAPABILITY_EXECUTION:
  *out_version = OFSN_OFSTD_VERSION;
  *out_supported = 1;
  return OFSN_OK;

case OFSN_CAPABILITY_HOST_CALLBACKS:
  *out_version = OFSN_OFSTD_VERSION;
  *out_supported = 1;
  return OFSN_OK;

case OFSN_CAPABILITY_PARALLEL_THREADS:
  *out_version = OFSN_OFSTD_VERSION;
  *out_supported = OFSL_CONCURRENCY_CAPABILITY_SUPPORTED;
  return OFSN_OK;

#undef OFSL_CONCURRENCY_CAPABILITY_SUPPORTED
