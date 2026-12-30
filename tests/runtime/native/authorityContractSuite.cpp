// @aiep ofsl-runtime-authorization-system-development-plan#feature/policy-runtime
#include <cstdio>
#include <string_view>

int runAuthorityContractVector();
int runAuthorizationPolicyVector();

int main(int argc, char** argv) {
  if (argc == 2) {
    const std::string_view vector = argv[1];
    if (vector == "authority") return runAuthorityContractVector();
    if (vector == "policy") return runAuthorizationPolicyVector();
  }
  std::fputs("必须指定authority或policy测试向量\n", stderr);
  return 2;
}
