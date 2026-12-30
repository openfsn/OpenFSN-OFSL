// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2d-platform-split-and-6d
/**
 * @ofsl.file.module ofsl.secret_store
 * @ofsl.file.idlModule secret_store
 * @ofsl.file.generated_core_anchor_namespace ofsl::secret_store
 * @ofsl.file.version 2.2.0
 * @ofsl.error PAYLOAD_TOO_LARGE 1
 * @ofsl.error SECRET_NOT_FOUND 2
 * @ofsl.error SECRET_STORE_UNAVAILABLE 3
 * @ofsl.error HEADLESS_SESSION 4
 * @ofsl.permission_definition {"id":"secret_store.secret.read","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"secret_store.secret.write","kind":"assignable_action"}
 */

/**
 * 操作系统加密凭据保管库契约单元（Windows Credential/DPAPI、Linux Secret Service、macOS Keychain）。
 * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器无原生 OS 加密凭据保管库" android=unsupported android_reason="Android 凭据库需宿主 Keystore/JNI 桥接，未接入时返回不支持" ios=unsupported ios_reason="iOS 凭据库需宿主 Keychain 桥接，未接入时返回不支持"
 */
export default abstract class SecretStore {
  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner secret_store.SecretStore
   * @ofsl.public_subject secret_entry
   * @ofsl.public_verb set
   * @ofsl.c_symbol ofsn_secret_entry_set
   * @ofsl.public_method set
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器无原生 OS 加密凭据保管库" android=unsupported android_reason="Android 凭据库需宿主 Keystore/JNI 桥接，未接入时返回不支持" ios=unsupported ios_reason="iOS 凭据库需宿主 Keychain 桥接，未接入时返回不支持"
   * @ofsl.thread_safe true
   * @ofsl.requires secret_store.secret.write
   * @ofsl.authorization_route managed_r1
   * @ofsl.throws PAYLOAD_TOO_LARGE,SECRET_STORE_UNAVAILABLE,HEADLESS_SESSION
   */
  abstract secretStoreSet(service: string, account: string, secret: bytes): void;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner secret_store.SecretStore
   * @ofsl.public_subject secret_entry
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_secret_entry_get
   * @ofsl.public_method get
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器无原生 OS 加密凭据保管库" android=unsupported android_reason="Android 凭据库需宿主 Keystore/JNI 桥接，未接入时返回不支持" ios=unsupported ios_reason="iOS 凭据库需宿主 Keychain 桥接，未接入时返回不支持"
   * @ofsl.thread_safe true
   * @ofsl.requires secret_store.secret.read
   * @ofsl.authorization_route managed_r1
   * @ofsl.throws PAYLOAD_TOO_LARGE,SECRET_NOT_FOUND,SECRET_STORE_UNAVAILABLE,HEADLESS_SESSION
   */
  abstract secretStoreGet(service: string, account: string): bytes | null;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner secret_store.SecretStore
   * @ofsl.public_subject secret_entry
   * @ofsl.public_verb remove
   * @ofsl.c_symbol ofsn_secret_entry_remove
   * @ofsl.public_method delete
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器无原生 OS 加密凭据保管库" android=unsupported android_reason="Android 凭据库需宿主 Keystore/JNI 桥接，未接入时返回不支持" ios=unsupported ios_reason="iOS 凭据库需宿主 Keychain 桥接，未接入时返回不支持"
   * @ofsl.thread_safe true
   * @ofsl.requires secret_store.secret.write
   * @ofsl.authorization_route managed_r1
   * @ofsl.throws PAYLOAD_TOO_LARGE,SECRET_STORE_UNAVAILABLE,HEADLESS_SESSION
   */
  abstract secretStoreDelete(service: string, account: string): boolean;
}
