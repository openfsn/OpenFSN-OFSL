// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2c-ofstd-db-compression-split
/**
 * @ofsl.file.module ofsl.execution_channel
 * @ofsl.file.idlModule execution_channel
 * @ofsl.file.generated_core_anchor_namespace ofsl::execution_channel
 * @ofsl.file.version 2.0.0
 */

/**

 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner execution_channel.ChannelTakeResult
 */
export interface ChannelTakeResult {
  kind: int32;
  scalarPayload: uint64;
  bytesPayload: Uint8Array;
  present: boolean;
}

/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=channelCreate destroy=channelDestroy ownerCleanup=ownerCleanup


 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution_channel.Channel
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface Channel {}
/**
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class ExecutionChannel {
/**
   * @ofsl.resource_result independent


 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution_channel.Channel
 * @ofsl.public_subject channel
 * @ofsl.public_verb create
 * @ofsl.c_symbol ofsn_channel_create
 * @ofsl.public_method create
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract channelCreate(capacity: uint64, maxPayloadBytes: uint64): Channel;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution_channel.Channel
 * @ofsl.public_subject channel
 * @ofsl.public_verb destroy
 * @ofsl.c_symbol ofsn_channel_destroy
 * @ofsl.public_method dispose
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract channelDestroy(channel: Channel): void;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution_channel.Channel
 * @ofsl.public_subject channel
 * @ofsl.public_verb close
 * @ofsl.c_symbol ofsn_channel_close
 * @ofsl.public_method close
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract channelClose(channel: Channel): void;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution_channel.Channel
 * @ofsl.public_subject channel
 * @ofsl.public_verb write
 * @ofsl.c_symbol ofsn_channel_write
 * @ofsl.public_method put
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract channelPut(channel: Channel, kind: int32, scalarPayload: uint64, bytesPayload: bytes, timeoutSeconds: int64, timeoutNanoseconds: int32): void;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution_channel.Channel
 * @ofsl.public_subject channel
 * @ofsl.public_verb read
 * @ofsl.c_symbol ofsn_channel_read
 * @ofsl.public_method take
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract channelTake(channel: Channel, timeoutSeconds: int64, timeoutNanoseconds: int32): ChannelTakeResult;

  /**
   * 为通道注册广播订阅者（上限 256 订阅者），返回唯一订阅者 ID。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner execution_channel.Channel
   * @ofsl.public_subject channel_subscription
   * @ofsl.public_verb create
   * @ofsl.c_symbol ofsn_channel_subscription_create
   * @ofsl.public_method subscribe
   * @ofsl.generated_core_anchor ofsl::execution_channel::channelSubscribe
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract channelSubscribe(channel: Channel): uint64;

  /**
   * 注销指定广播订阅者并释放其积压队列槽位。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner execution_channel.Channel
   * @ofsl.public_subject channel_subscription
   * @ofsl.public_verb destroy
   * @ofsl.c_symbol ofsn_channel_subscription_destroy
   * @ofsl.public_method unsubscribe
   * @ofsl.generated_core_anchor ofsl::execution_channel::channelUnsubscribe
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract channelUnsubscribe(channel: Channel, subscriberId: uint64): void;

  /**
   * 向通道所有活跃广播订阅者投递消息（队列深上限 4096），返回实际投递订阅者数。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner execution_channel.Channel
   * @ofsl.public_subject channel_broadcast
   * @ofsl.public_verb notify
   * @ofsl.c_symbol ofsn_channel_broadcast_notify
   * @ofsl.public_method publish
   * @ofsl.generated_core_anchor ofsl::execution_channel::channelPublish
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract channelPublish(channel: Channel, kind: int32, scalarPayload: uint64, bytesPayload: bytes): uint64;

  /**
   * 非阻塞读取指定广播订阅者队列中的下一条消息。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner execution_channel.Channel
   * @ofsl.public_subject channel_broadcast
   * @ofsl.public_verb read
   * @ofsl.c_symbol ofsn_channel_broadcast_read
   * @ofsl.public_method pollSubscription
   * @ofsl.generated_core_anchor ofsl::execution_channel::channelPollSubscription
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract channelPollSubscription(channel: Channel, subscriberId: uint64): ChannelTakeResult;

  /**
   * 带超时读取指定广播订阅者队列中的下一条消息。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner execution_channel.Channel
   * @ofsl.public_subject channel_broadcast_message
   * @ofsl.public_verb read
   * @ofsl.c_symbol ofsn_channel_broadcast_message_read
   * @ofsl.public_method takeSubscription
   * @ofsl.generated_core_anchor ofsl::execution_channel::channelTakeSubscription
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract channelTakeSubscription(channel: Channel, subscriberId: uint64, timeoutSeconds: int64, timeoutNanoseconds: int32): ChannelTakeResult;

  /**
   * 清理本实例持有的全部 Channel 与广播订阅资源（实例 teardown 内部入口）。
   *
   * @ofsl.action add
   * @ofsl.exposure native_runtime_abi
   * @ofsl.public_owner execution_channel.Channel
   * @ofsl.public_subject execution_channel_owner
   * @ofsl.public_verb cleanup
   * @ofsl.c_symbol ofsn_execution_channel_owner_cleanup
   * @ofsl.public_method ownerCleanup
   * @ofsl.generated_core_anchor ofsl::execution_channel::ownerCleanup
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract ownerCleanup(): void;
}
