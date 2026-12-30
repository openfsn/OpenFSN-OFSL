// 仅准 Root 已亲审的编译预算接入与既有 fuzz 调度复用；禁止一般放行构建或实现。
import assert from 'node:assert/strict';

export const REVIEWED_COMPILE_BASELINE_COMMIT = 'd0188110006ecd280b897ead141a9c8cdcb436d4';
export const REVIEWED_COMPILE_SOURCES = Object.freeze(Object.fromEntries(Object.entries({
  "scripts/wasm/wasm-build-timeout.mjs": {
    "beforeSha256": null,
    "afterSha256": "0a950480985b75da40c22c013795e0bd5f93c14dd6d11737b43820dbe668a0cf"
  },
  "scripts/wasm/build-module-wasm.mjs": {
    "beforeSha256": "5f878029b523fa00968eadc023d0ec202e8ad4b943842e3824d6fafcc37c1341",
    "afterSha256": "e4a97d4ef7f2999443e1661b92d9901192a4ae3f45348dd7374d764037cc0f5b"
  },
  "scripts/release/lib/cpp-instrumented-build.mjs": {
    "beforeSha256": "07a1d77d168014869d0a129157c52ef62ddb932d614281f627b925227749ee78",
    "afterSha256": "f6c8aede3cee608138f39325c161503ced61ca7e4bc846c7244ef893a407c31d"
  },
  "scripts/release/ofstd-fuzz.mjs": {
    "beforeSha256": "5399b4e0e41581c4c098eedd12ebda156c681df03db9826f36fda4751c7dbebe",
    "afterSha256": "f56b43074b133e74139ed8f62806f16fbc6f2b1345c566d4fbc68af9d05870e7"
  },
  "scripts/release/sanitizerOfstdCpp.mjs": {
    "beforeSha256": "f2757bb89fa2ace729510c6f009ce0a3cc73cb1216c7e73fdedc92a9a64d9937",
    "afterSha256": "8016dcadfc995298eaa04fb8a41d6748e02b3fb6a5fadc9394f241a4f10d41fb"
  },
  "scripts/release/sanitizer-cpp.mjs": {
    "beforeSha256": "69765409b67156c2d1594b18e9d39c2262a523d52617a2d79f03dad65039b461",
    "afterSha256": "fbb36b1fa9ccc621678cc82f387ced491ad325276b4b1062391142fa0368f0d9"
  },
  "scripts/release/sanitizerFilesystemCpp.mjs": {
    "beforeSha256": "9a34070c13c8d6797baeef6f681f0b305f979b7b70751ead2f741b5e5215b3ad",
    "afterSha256": "be130f445b1132f6a3e7bf955d8885189bf702aa9d80a83500a39f4e69280baf"
  },
  "tests/execution/checkSanitizer.mjs": {
    "beforeSha256": "75b4f2d872a447f419fd67408072ff827a76b6f62e385dddd09a4b04fd7f677d",
    "afterSha256": "0bb52661d408531a2c1680566af48b6ed5702852da6a9d309ae2403277eed984"
  },
  "tests/ofstd/fuzz/check-fuzz.mjs": {
    "beforeSha256": "e1acff8f0abbdeb7147ca7319ecbc2a32461df85e90c361e149793f72605868b",
    "afterSha256": "5f6370df43e12d21e637b00457cb426199bfed4df3bbc303dcb18fb6f97e5afe"
  },
  "tests/ofstd/sanitizer/check-sanitizers.mjs": {
    "beforeSha256": "892d12d6ab399886033171ad66c82c50244294a0c3ca9904da60ed7ce040f30d",
    "afterSha256": "d0527190f8411d34f69a2fa75e1e4d279e0cf80de9d38343975bfab69385a96a"
  },
  "tests/release/outputLayoutReadback.test.mjs": {
    "beforeSha256": "9dc44b60a9ce5ff609a38fd71b5d8540a59201d1cf9c260b1494404b9adc3200",
    "afterSha256": "4b6963d693c659154875f2036163e43353d180a74ebc74cc6a2293610d39593c"
  },
  "tests/ofstd/bounded-cpp-build.test.mjs": {
    "beforeSha256": "e3e2ec3084a5afec4864dd74cfa7b85797179ef7df6882b361737ebf981a6bca",
    "afterSha256": "dee4a6f37c43da66527ce83a4d876bf6b5c6ba0d1f4bbf3719b952f045a064fd"
  },
  "tests/ofstd/fuzz/fuzzCompileScheduling.test.mjs": {
    "beforeSha256": null,
    "afterSha256": "16961a2a69d5a8558387d33662ccad7d01ca0f2bc31f61183d47692f51eb3249"
  }
}).map(([path, pair]) => [path, Object.freeze(pair)])));

export function isReviewedCompileSourcePath(path) {
  return Object.hasOwn(REVIEWED_COMPILE_SOURCES, path);
}

export function validateReviewedCompileSourcePair(change) {
  assert.ok(isReviewedCompileSourcePath(change.path), '编译批次原字节路径未获 Root 批准');
  const { beforeSha256, afterSha256 } = REVIEWED_COMPILE_SOURCES[change.path];
  assert.deepEqual({ beforeSha256: change.beforeSha256, afterSha256: change.afterSha256 },
    { beforeSha256, afterSha256 }, '编译批次仅允许已亲审的精确原字节对');
}
