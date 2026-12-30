// @aiep ofsl-cross-module-plan-0006-canonical-context-c-abi-cutover#feature/production-v2-migration
/**
 * @ofsl.file.module ofsl.composite
 * @ofsl.file.idlModule composite
 * @ofsl.file.version 2.0.0
 */
/**
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class Composite {
  /**
   * @ofsl.action delete
   * @ofsl.exposure portable_api
   * @ofsl.public_owner null
   * @ofsl.public_subject null
   * @ofsl.public_verb null
   * @ofsl.c_symbol null
   * @ofsl.public_method null
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract projectProfile(payload: bytes): void;

  /**
   * @ofsl.action delete
   * @ofsl.exposure portable_api
   * @ofsl.public_owner null
   * @ofsl.public_subject null
   * @ofsl.public_verb null
   * @ofsl.c_symbol null
   * @ofsl.public_method null
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract maybeProfile(payload: bytes): void;
}
