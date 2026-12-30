// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1b-archive-package
// Layer 0 ofsl_bzip2 唯一内部错误桥接实现：供 vendored bzip2（BZ_NO_STDIO=1）链接，消除消费者模块重复定义导致的 MSVC LNK2005。

#include <stdlib.h>

void bz_internal_error(int errcode) {
  (void)errcode;
  abort();
}
