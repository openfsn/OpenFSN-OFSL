// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2c-ofstd-db-compression-split
/**
 * @ofsl.file.module ofsl.json
 * @ofsl.file.idlModule json
 * @ofsl.file.generated_core_anchor_namespace ofsl::json
 * @ofsl.file.version 2.0.0
 */

/**
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class Json {
/**
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner json.JSON
 * @ofsl.public_subject collections_json
 * @ofsl.public_verb validate
 * @ofsl.c_symbol ofsn_collections_json_validate
 * @ofsl.public_method validate
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract jsonValidate(input: bytes, maxDepth: uint32, maxNodes: uint64, maxBytes: uint64): boolean;

/**
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner json.JSON
 * @ofsl.public_subject collections_json
 * @ofsl.public_verb normalize
 * @ofsl.c_symbol ofsn_collections_json_normalize
 * @ofsl.public_method canonicalize
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract jsonCanonicalize(input: bytes, maxDepth: uint32, maxNodes: uint64, maxBytes: uint64): bytes;

/**
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner json.JSON
 * @ofsl.public_subject collections_json
 * @ofsl.public_verb format
 * @ofsl.c_symbol ofsn_collections_json_format
 * @ofsl.public_method format
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract jsonFormat(input: bytes, indentSpaces: uint8, maxDepth: uint32, maxNodes: uint64, maxBytes: uint64): bytes;

  /**
   * 按 RFC 6901 JSON Pointer 读取规范 JSON 子值（硬上限深 64 / 节点 65536 / 4 MiB）。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner json.JSON
   * @ofsl.public_subject collections_json_pointer
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_collections_json_pointer_get
   * @ofsl.public_method getPointer
   * @ofsl.generated_core_anchor ofsl::json::jsonPointerGet
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract jsonPointerGet(document: bytes, pointer: string, maxDepth: uint32, maxNodes: uint64, maxBytes: uint64): bytes;

  /**
   * 判断 RFC 6901 JSON Pointer 指向路径是否存在于文档中。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner json.JSON
   * @ofsl.public_subject collections_json_pointer
   * @ofsl.public_verb exists
   * @ofsl.c_symbol ofsn_collections_json_pointer_exists
   * @ofsl.public_method hasPointer
   * @ofsl.generated_core_anchor ofsl::json::jsonPointerExists
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract jsonPointerExists(document: bytes, pointer: string, maxDepth: uint32, maxNodes: uint64, maxBytes: uint64): boolean;

  /**
   * 按 RFC 6902 原子应用 JSON Patch 操作序列并返回规范 JSON 文档。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner json.JSON
   * @ofsl.public_subject collections_json_patch
   * @ofsl.public_verb apply
   * @ofsl.c_symbol ofsn_collections_json_patch_apply
   * @ofsl.public_method applyPatch
   * @ofsl.generated_core_anchor ofsl::json::jsonPatchApply
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract jsonPatchApply(document: bytes, patch: bytes, maxDepth: uint32, maxNodes: uint64, maxBytes: uint64): bytes;

}
