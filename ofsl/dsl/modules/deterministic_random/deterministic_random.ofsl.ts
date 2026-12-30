// @aiep ofsl-ofstd-v0-5-0-time-random-plan#feature/deterministic-prng
// @aiep ofsl-ofstd-v0-5-0-time-random-plan#feature/generator-sdk
/**
 * @ofsl.file.module ofsl.deterministic_random
 * @ofsl.file.idlModule deterministic_random
 * @ofsl.file.generated_core_anchor_namespace ofsl::deterministic_random
 * @ofsl.file.version 2.0.0
 */

/**
 * @ofsl.kind enum

 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner deterministic_random.DeterministicRandomAlgorithm
 */
export const enum DeterministicRandomAlgorithm {
  MT19937_64_V1 = 1,
}

/**
 * @ofsl.kind enum

 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner deterministic_random.EngineSecurity
 */
export const enum EngineSecurity {
  NOT_CRYPTOGRAPHIC = 1,
}

/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=engineCreate destroy=engineDestroy ownerCleanup=ownerCleanup

 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner deterministic_random.RandomSequence
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe false
 */
export interface Engine {}

/**
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class DeterministicRandom {
/**
   * @ofsl.resource_result independent

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner deterministic_random.RandomSequence
   * @ofsl.public_subject random_sequence
   * @ofsl.public_verb create
   * @ofsl.c_symbol ofsn_random_sequence_create
   * @ofsl.public_method create
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract engineCreate(seed: uint64, algorithm: DeterministicRandomAlgorithm): Engine;

/**
   * @ofsl.ownership sequence=transfer

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner deterministic_random.RandomSequence
   * @ofsl.public_subject random_sequence
   * @ofsl.public_verb destroy
   * @ofsl.c_symbol ofsn_random_sequence_destroy
   * @ofsl.public_method dispose
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract engineDestroy(sequence: Engine): void;

/**
   * @ofsl.ownership sequence=borrow

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner deterministic_random.RandomSequence
   * @ofsl.public_subject random_sequence
   * @ofsl.public_verb fill
   * @ofsl.c_symbol ofsn_random_sequence_fill
   * @ofsl.public_method fillBytes
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract engineFillBytes(sequence: Engine, length: uint64): bytes;

/**
   * @ofsl.ownership sequence=borrow

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner deterministic_random.RandomSequence
   * @ofsl.public_subject random_sequence
   * @ofsl.public_verb next
   * @ofsl.c_symbol ofsn_random_sequence_next
   * @ofsl.public_method next
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract engineNextUint64(sequence: Engine): uint64;

/**
   * @ofsl.ownership sequence=borrow

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner deterministic_random.RandomSequence
   * @ofsl.public_subject random_sequence_algorithm
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_random_sequence_algorithm_get
   * @ofsl.public_method algorithm
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract engineGetAlgorithm(sequence: Engine): DeterministicRandomAlgorithm;

/**
   * 固定 MT19937_64_V1；seed 5489 的首值 KAT 为 14514284786278117030，且该表面不具备密码学安全性。
   * 首次值由唯一随机资源在同一调用内创建并释放，避免向普通调用者泄漏生命周期。

   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner deterministic_random.Random
   * @ofsl.public_subject random_uint64
   * @ofsl.public_verb derive
   * @ofsl.c_symbol ofsn_random_uint64_derive
   * @ofsl.public_method derive
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract randomGet(seed: uint64): uint64;

  /**
   * 基于确定性引擎生成闭区间 [minInclusive, maxInclusive] 内均匀分布的 int64 整数（非密码学安全）。
   *
   * @ofsl.ownership sequence=borrow
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner deterministic_random.RandomSequence
   * @ofsl.public_subject random_sequence_uniform_int
   * @ofsl.public_verb derive
   * @ofsl.c_symbol ofsn_random_sequence_uniform_int_derive
   * @ofsl.public_method uniformInt
   * @ofsl.generated_core_anchor ofsl::deterministic_random::engineUniformInt
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract engineUniformInt(sequence: Engine, minInclusive: int64, maxInclusive: int64): int64;

  /**
   * 基于确定性引擎生成半开区间 [minInclusive, maxExclusive) 内均匀分布的 float64 浮点数（非密码学安全）。
   *
   * @ofsl.ownership sequence=borrow
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner deterministic_random.RandomSequence
   * @ofsl.public_subject random_sequence_uniform_float
   * @ofsl.public_verb derive
   * @ofsl.c_symbol ofsn_random_sequence_uniform_float_derive
   * @ofsl.public_method uniformFloat
   * @ofsl.generated_core_anchor ofsl::deterministic_random::engineUniformFloat
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract engineUniformFloat(sequence: Engine, minInclusive: float64, maxExclusive: float64): float64;

  /**
   * 基于确定性引擎生成符合 RFC 4122 v4 布局的小写 UUID 字符串（非密码学安全，仅用于可复现测试或确定性标识）。
   *
   * @ofsl.ownership sequence=borrow
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner deterministic_random.RandomSequence
   * @ofsl.public_subject random_sequence_uuid
   * @ofsl.public_verb derive
   * @ofsl.c_symbol ofsn_random_sequence_uuid_derive
   * @ofsl.public_method uuidFromEngine
   * @ofsl.generated_core_anchor ofsl::deterministic_random::engineUuidFromEngine
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract engineUuidFromEngine(sequence: Engine): string;

  /**
   * 清理本实例持有的全部确定性随机序列句柄（实例 teardown 内部入口）。
   *
   * @ofsl.action add
   * @ofsl.exposure native_runtime_abi
   * @ofsl.public_owner deterministic_random.RandomSequence
   * @ofsl.public_subject deterministic_random_owner
   * @ofsl.public_verb cleanup
   * @ofsl.c_symbol ofsn_deterministic_random_owner_cleanup
   * @ofsl.public_method ownerCleanup
   * @ofsl.generated_core_anchor ofsl::deterministic_random::ownerCleanup
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract ownerCleanup(): void;
}
