// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1d-net-fs-tty-ipc-primitives
/**
 * 进程间通信契约单元：命名管道 / Unix Domain Socket 对端鉴权通信与有界共享内存（<= 64 MiB）。
 * @ofsl.file.module ofsl.ipc
 * @ofsl.file.idlModule ipc
 * @ofsl.file.generated_core_anchor_namespace ofsl::ipc
 * @ofsl.file.version 2.2.0
 * @ofsl.permission_definition {"id":"ipc.pipe.connect","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"ipc.pipe.listen","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"ipc.shm.access","kind":"assignable_action"}
 * @ofsl.error NAME_INVALID 1
 * @ofsl.error ENDPOINT_EXISTS 2
 * @ofsl.error PEER_AUTH_FAILED 3
 * @ofsl.error LIMIT_EXCEEDED 4
 * @ofsl.error IO_ERROR 5
 * @ofsl.error TIMEOUT 6
 */

/**
 * 操作系统内核背书的 IPC 对端进程凭据（SO_PEERCRED / LOCAL_PEERCRED / Named Pipe PID）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner ipc.IpcPeerCredentials
 */
export interface IpcPeerCredentials {
  pid: uint64;
  uid: uint64;
  gid: uint64;
  authenticated: boolean;
}

/**
 * 线性化 IPC 命名管道 / UDS 监听服务端句柄。
 * @ofsl.kind resource
 * @ofsl.lifecycle create=listenEndpoint destroy=closeServer ownerCleanup=ipcOwnerCleanup
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner ipc.IpcServer
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface IpcServer {}

/**
 * 线性化 IPC 命名管道 / UDS 双向连接句柄。
 * @ofsl.kind resource
 * @ofsl.lifecycle create=connectEndpoint destroy=closeConnection ownerCleanup=ipcOwnerCleanup
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner ipc.IpcConnection
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface IpcConnection {}

/**
 * 线性化有界进程间共享内存句柄（单段上限 64 MiB，绝不暴露裸内存指针）。
 * @ofsl.kind resource
 * @ofsl.lifecycle create=shmCreate destroy=shmClose ownerCleanup=ipcOwnerCleanup
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner ipc.IpcSharedMemory
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface IpcSharedMemory {}

/**
 * 本地进程间通信契约服务（Windows Named Pipe / POSIX UDS 与有界共享内存，Web 端不支持）。
 * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器安全沙箱禁止跨进程 Named Pipe、UDS 与系统共享内存 IPC" android=supported ios=degraded ios_reason="iOS 应用沙箱仅支持 App Group 作用域受限本地 IPC，禁用全局共享内存"
 */
export default abstract class Ipc {
  /**
   * 在受限命名空间内创建并监听 Named Pipe / UDS 端点（强制当前用户私有 ACL / 0600）。
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner ipc.IpcServer
   * @ofsl.public_subject ipc_server
   * @ofsl.public_verb listen
   * @ofsl.c_symbol ofsn_ipc_server_listen
   * @ofsl.public_method listenEndpoint
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器安全沙箱禁止监听本地 IPC 端点" android=supported ios=degraded ios_reason="iOS 沙箱仅允许 App Group 容器内本地 UDS 监听"
   * @ofsl.thread_safe true
   * @ofsl.requires ipc.pipe.listen
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws NAME_INVALID,ENDPOINT_EXISTS,IO_ERROR
   */
  abstract listenEndpoint(endpointName: string): IpcServer;

  /**
   * 有界超时接收一个入站 IPC 连接并核验对端同用户凭据。
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner ipc.IpcServer
   * @ofsl.public_subject ipc_connection
   * @ofsl.public_verb accept
   * @ofsl.c_symbol ofsn_ipc_connection_accept
   * @ofsl.public_method acceptConnection
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器安全沙箱禁止接收本地 IPC 连接" android=supported ios=degraded ios_reason="iOS 沙箱仅允许 App Group 容器内接收连接"
   * @ofsl.thread_safe true
   * @ofsl.requires ipc.pipe.listen
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws PEER_AUTH_FAILED,TIMEOUT,IO_ERROR
   */
  abstract acceptConnection(server: IpcServer, timeoutMs: uint32): IpcConnection;

  /**
   * 有界超时连接本地受控 Named Pipe / UDS 端点。
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner ipc.IpcConnection
   * @ofsl.public_subject ipc_connection
   * @ofsl.public_verb connect
   * @ofsl.c_symbol ofsn_ipc_connection_connect
   * @ofsl.public_method connectEndpoint
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器安全沙箱禁止连接本地 IPC 端点" android=supported ios=degraded ios_reason="iOS 沙箱仅允许连接 App Group 容器内 UDS"
   * @ofsl.thread_safe true
   * @ofsl.requires ipc.pipe.connect
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws NAME_INVALID,PEER_AUTH_FAILED,TIMEOUT,IO_ERROR
   */
  abstract connectEndpoint(endpointName: string, timeoutMs: uint32): IpcConnection;

  /**
   * 查询操作系统内核背书的已连接对端进程 PID/UID/GID 凭据。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner ipc.IpcConnection
   * @ofsl.public_subject ipc_peer_credentials
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_ipc_peer_credentials_get
   * @ofsl.public_method getPeerCredentials
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器安全沙箱无本地 IPC 对端凭据" android=supported ios=degraded ios_reason="iOS 沙箱对端凭据受容器权限约束"
   * @ofsl.thread_safe true
   * @ofsl.requires ipc.pipe.connect
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws PEER_AUTH_FAILED,IO_ERROR
   */
  abstract getPeerCredentials(conn: IpcConnection): IpcPeerCredentials;

  /**
   * 通过已建立 IPC 连接发送长度前缀有界帧消息，返回实际发送载荷字节数。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner ipc.IpcConnection
   * @ofsl.public_subject ipc_message
   * @ofsl.public_verb write
   * @ofsl.c_symbol ofsn_ipc_message_write
   * @ofsl.public_method sendMessage
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器安全沙箱禁止本地 IPC 消息发送" android=supported ios=degraded ios_reason="iOS 沙箱仅支持 App Group 内消息发送"
   * @ofsl.thread_safe true
   * @ofsl.requires ipc.pipe.connect
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws LIMIT_EXCEEDED,IO_ERROR
   */
  abstract sendMessage(conn: IpcConnection, payload: Uint8Array): uint64;

  /**
   * 有界超时从已建立 IPC 连接接收单条长度前缀消息帧。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner ipc.IpcConnection
   * @ofsl.public_subject ipc_message
   * @ofsl.public_verb read
   * @ofsl.c_symbol ofsn_ipc_message_read
   * @ofsl.public_method recvMessage
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器安全沙箱禁止本地 IPC 消息接收" android=supported ios=degraded ios_reason="iOS 沙箱仅支持 App Group 内消息接收"
   * @ofsl.thread_safe true
   * @ofsl.requires ipc.pipe.connect
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws LIMIT_EXCEEDED,TIMEOUT,IO_ERROR
   */
  abstract recvMessage(conn: IpcConnection, maxBytes: uint64, timeoutMs: uint32): Uint8Array;

  /**
   * 关闭并销毁 IPC 连接句柄（幂等）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner ipc.IpcConnection
   * @ofsl.public_subject ipc_connection
   * @ofsl.public_verb close
   * @ofsl.c_symbol ofsn_ipc_connection_close
   * @ofsl.public_method closeConnection
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器安全沙箱无本地 IPC 连接句柄" android=supported ios=degraded ios_reason="iOS 沙箱关闭 App Group 容器内连接句柄"
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract closeConnection(conn: IpcConnection): void;

  /**
   * 关闭 IPC 监听服务端句柄并清理私有 UDS 套接字路径（幂等）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner ipc.IpcServer
   * @ofsl.public_subject ipc_server
   * @ofsl.public_verb close
   * @ofsl.c_symbol ofsn_ipc_server_close
   * @ofsl.public_method closeServer
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器安全沙箱无本地 IPC 监听句柄" android=supported ios=degraded ios_reason="iOS 沙箱关闭 App Group 容器内监听句柄"
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract closeServer(server: IpcServer): void;

  /**
   * 独占创建有界具名共享内存段（<= 64 MiB，仅限当前用户私有权限）。
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner ipc.IpcSharedMemory
   * @ofsl.public_subject ipc_shm
   * @ofsl.public_verb create
   * @ofsl.c_symbol ofsn_ipc_shm_create
   * @ofsl.public_method shmCreate
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器安全沙箱禁止创建系统共享内存" android=supported ios=degraded ios_reason="iOS 沙箱禁用跨进程全局共享内存段"
   * @ofsl.thread_safe true
   * @ofsl.requires ipc.shm.access
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws NAME_INVALID,ENDPOINT_EXISTS,LIMIT_EXCEEDED,IO_ERROR
   */
  abstract shmCreate(name: string, sizeBytes: uint64): IpcSharedMemory;

  /**
   * 打开已存在的具名共享内存段。
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner ipc.IpcSharedMemory
   * @ofsl.public_subject ipc_shm
   * @ofsl.public_verb open
   * @ofsl.c_symbol ofsn_ipc_shm_open
   * @ofsl.public_method shmOpen
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器安全沙箱禁止打开系统共享内存" android=supported ios=degraded ios_reason="iOS 沙箱禁用跨进程全局共享内存段"
   * @ofsl.thread_safe true
   * @ofsl.requires ipc.shm.access
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws NAME_INVALID,IO_ERROR
   */
  abstract shmOpen(name: string): IpcSharedMemory;

  /**
   * 按有界偏移与长度从共享内存段安全拷贝读取字节。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner ipc.IpcSharedMemory
   * @ofsl.public_subject ipc_shm
   * @ofsl.public_verb read
   * @ofsl.c_symbol ofsn_ipc_shm_read
   * @ofsl.public_method shmRead
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器安全沙箱禁止读取系统共享内存" android=supported ios=degraded ios_reason="iOS 沙箱禁用跨进程全局共享内存读取"
   * @ofsl.thread_safe true
   * @ofsl.requires ipc.shm.access
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws LIMIT_EXCEEDED,IO_ERROR
   */
  abstract shmRead(shm: IpcSharedMemory, offset: uint64, length: uint64): Uint8Array;

  /**
   * 按有界偏移向共享内存段安全写入字节并返回写入字节数。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner ipc.IpcSharedMemory
   * @ofsl.public_subject ipc_shm
   * @ofsl.public_verb write
   * @ofsl.c_symbol ofsn_ipc_shm_write
   * @ofsl.public_method shmWrite
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器安全沙箱禁止写入系统共享内存" android=supported ios=degraded ios_reason="iOS 沙箱禁用跨进程全局共享内存写入"
   * @ofsl.thread_safe true
   * @ofsl.requires ipc.shm.access
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws LIMIT_EXCEEDED,IO_ERROR
   */
  abstract shmWrite(shm: IpcSharedMemory, offset: uint64, data: Uint8Array): uint64;

  /**
   * 解除共享内存映射并释放句柄（幂等）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner ipc.IpcSharedMemory
   * @ofsl.public_subject ipc_shm
   * @ofsl.public_verb close
   * @ofsl.c_symbol ofsn_ipc_shm_close
   * @ofsl.public_method shmClose
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器安全沙箱无系统共享内存句柄" android=supported ios=degraded ios_reason="iOS 沙箱无全局共享内存句柄"
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract shmClose(shm: IpcSharedMemory): void;

  /**
   * 宿主实例退出时统一清理残留 IPC 监听、连接与共享内存句柄。
   * @ofsl.action add
   * @ofsl.exposure native_runtime_abi
   * @ofsl.public_owner ipc.IpcServer
   * @ofsl.public_subject ipc_owner
   * @ofsl.public_verb cleanup
   * @ofsl.c_symbol ofsn_ipc_owner_cleanup
   * @ofsl.public_method ipcOwnerCleanup
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器端无原生 IPC 句柄归属清理状态" android=supported ios=degraded ios_reason="iOS 沙箱清理残留受限 IPC 句柄"
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract ipcOwnerCleanup(): void;
}
