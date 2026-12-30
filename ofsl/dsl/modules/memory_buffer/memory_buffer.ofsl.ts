// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2c-ofstd-db-compression-split
/**
 * @ofsl.file.module ofsl.memory_buffer
 * @ofsl.file.idlModule memory_buffer
 * @ofsl.file.generated_core_anchor_namespace ofsl::memory_buffer
 * @ofsl.file.version 2.0.0
 */

/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=bufferCreate destroy=bufferDestroy ownerCleanup=ownerCleanup


 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner memory_buffer.Buffer
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe false
 */
export interface Buffer {}

/**
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class MemoryBuffer {
/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner memory_buffer.Bytes
   * @ofsl.public_subject memory_bytes
   * @ofsl.public_verb copy
   * @ofsl.c_symbol ofsn_memory_bytes_copy
   * @ofsl.public_method copy
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bytesCopy(input: bytes): bytes;
/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner memory_buffer.Bytes
   * @ofsl.public_subject memory_bytes
   * @ofsl.public_verb move
   * @ofsl.c_symbol ofsn_memory_bytes_move
   * @ofsl.public_method move
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bytesMove(input: bytes): bytes;
/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner memory_buffer.Bytes
   * @ofsl.public_subject memory_bytes
   * @ofsl.public_verb fill
   * @ofsl.c_symbol ofsn_memory_bytes_fill
   * @ofsl.public_method fill
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bytesFill(length: uint64, value: uint32): bytes;
/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner memory_buffer.Bytes
   * @ofsl.public_subject memory_bytes
   * @ofsl.public_verb compare
   * @ofsl.c_symbol ofsn_memory_bytes_compare
   * @ofsl.public_method compare
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bytesCompare(left: bytes, right: bytes): int32;
/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner memory_buffer.Bytes
   * @ofsl.public_subject memory_bytes
   * @ofsl.public_verb equal
   * @ofsl.c_symbol ofsn_memory_bytes_equal
   * @ofsl.public_method equals
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bytesEqual(left: bytes, right: bytes): boolean;

/** @ofsl.out found, offset

 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner memory_buffer.Bytes
 * @ofsl.public_subject memory_bytes
 * @ofsl.public_verb find
 * @ofsl.c_symbol ofsn_memory_bytes_find
 * @ofsl.public_method find
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract bytesFind(input: bytes, needle: bytes, startOffset: uint64, found: boolean, offset: uint64): void;

/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner memory_buffer.Bytes
   * @ofsl.public_subject memory_bytes_secure
   * @ofsl.public_verb clear
   * @ofsl.c_symbol ofsn_memory_bytes_secure_clear
   * @ofsl.public_method secureZero
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bytesSecureZero(length: uint64): bytes;

/** @ofsl.resource_result independent

 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner memory_buffer.Buffer
 * @ofsl.public_subject memory_buffer
 * @ofsl.public_verb create
 * @ofsl.c_symbol ofsn_memory_buffer_create
 * @ofsl.public_method create
 * @ofsl.thread_safe false
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract bufferCreate(maxSize: uint64): Buffer;

/** @ofsl.resource_result independent

 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner memory_buffer.Buffer
 * @ofsl.public_subject memory_buffer_copy
 * @ofsl.public_verb create
 * @ofsl.c_symbol ofsn_memory_buffer_copy_create
 * @ofsl.public_method createCopy
 * @ofsl.thread_safe false
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract bufferCreateCopy(input: bytes, maxSize: uint64): Buffer;
/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner memory_buffer.Buffer
   * @ofsl.public_subject memory_buffer
   * @ofsl.public_verb destroy
   * @ofsl.c_symbol ofsn_memory_buffer_destroy
   * @ofsl.public_method dispose
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bufferDestroy(buffer: Buffer): void;
/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner memory_buffer.Buffer
   * @ofsl.public_subject memory_buffer_size
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_memory_buffer_size_get
   * @ofsl.public_method size
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bufferGetSize(buffer: Buffer): uint64;
/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner memory_buffer.Buffer
   * @ofsl.public_subject memory_buffer_capacity
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_memory_buffer_capacity_get
   * @ofsl.public_method capacity
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bufferGetCapacity(buffer: Buffer): uint64;
/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner memory_buffer.Buffer
   * @ofsl.public_subject memory_buffer_max_size
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_memory_buffer_max_size_get
   * @ofsl.public_method maxSize
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bufferGetMaxSize(buffer: Buffer): uint64;
/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner memory_buffer.Buffer
   * @ofsl.public_subject memory_buffer
   * @ofsl.public_verb clear
   * @ofsl.c_symbol ofsn_memory_buffer_clear
   * @ofsl.public_method clear
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bufferClear(buffer: Buffer): void;
/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner memory_buffer.Buffer
   * @ofsl.public_subject memory_buffer
   * @ofsl.public_verb reserve
   * @ofsl.c_symbol ofsn_memory_buffer_reserve
   * @ofsl.public_method reserve
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bufferReserve(buffer: Buffer, capacity: uint64): void;
/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner memory_buffer.Buffer
   * @ofsl.public_subject memory_buffer
   * @ofsl.public_verb resize
   * @ofsl.c_symbol ofsn_memory_buffer_resize
   * @ofsl.public_method resize
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bufferResize(buffer: Buffer, size: uint64, fill: uint32): void;
/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner memory_buffer.Buffer
   * @ofsl.public_subject memory_buffer
   * @ofsl.public_verb set
   * @ofsl.c_symbol ofsn_memory_buffer_set
   * @ofsl.public_method assign
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bufferAssign(buffer: Buffer, input: bytes): void;
/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner memory_buffer.Buffer
   * @ofsl.public_subject memory_buffer
   * @ofsl.public_verb append
   * @ofsl.c_symbol ofsn_memory_buffer_append
   * @ofsl.public_method append
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bufferAppend(buffer: Buffer, input: bytes): void;
/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner memory_buffer.Buffer
   * @ofsl.public_subject memory_buffer
   * @ofsl.public_verb insert
   * @ofsl.c_symbol ofsn_memory_buffer_insert
   * @ofsl.public_method insert
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bufferInsert(buffer: Buffer, offset: uint64, input: bytes): void;
/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner memory_buffer.Buffer
   * @ofsl.public_subject memory_buffer
   * @ofsl.public_verb erase
   * @ofsl.c_symbol ofsn_memory_buffer_erase
   * @ofsl.public_method erase
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bufferErase(buffer: Buffer, offset: uint64, length: uint64): void;
/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner memory_buffer.Buffer
   * @ofsl.public_subject memory_buffer
   * @ofsl.public_verb read
   * @ofsl.c_symbol ofsn_memory_buffer_read
   * @ofsl.public_method read
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bufferRead(buffer: Buffer, offset: uint64, requestedLength: uint64): bytes;

  /**
   * 清理本实例持有的全部 Buffer 资源（实例 teardown 内部入口）。
   *
   * @ofsl.action add
   * @ofsl.exposure native_runtime_abi
   * @ofsl.public_owner memory_buffer.Buffer
   * @ofsl.public_subject memory_buffer_owner
   * @ofsl.public_verb cleanup
   * @ofsl.c_symbol ofsn_memory_buffer_owner_cleanup
   * @ofsl.public_method ownerCleanup
   * @ofsl.generated_core_anchor ofsl::memory_buffer::ownerCleanup
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract ownerCleanup(): void;
}
