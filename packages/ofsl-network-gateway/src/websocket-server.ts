// 受控 WebSocket Server 最小子集：零第三方依赖，仅服务于 Gateway 隧道控制与二进制/文本帧透传。
import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { parseStrictJson } from '@openfsn/ofsl-runtime';

// WHY：基础设施包保持零第三方依赖，只实现受控 tunnel 所需的最小 WebSocket server 子集。

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

export interface WebSocketFrameEvent {
  binary: boolean;
  payload: Buffer;
}

export interface AcceptWebSocketOptions {
  path?: string | null;
  deferHead?: boolean;
  maxFrameBytes: number;
  onMessage?: (message: unknown) => Promise<void> | void;
  onFrame?: (event: WebSocketFrameEvent) => Promise<void> | void;
  onClose?: () => void;
}

export interface ServerWebSocketConnection {
  send(value: unknown): void;
  sendText(value: Buffer | string): void;
  sendBinary(value: Buffer | Uint8Array): void;
  close(code?: number, reason?: string): void;
  receive(chunk: Buffer | Uint8Array): void;
}

/**
 * 校验 HTTP Upgrade 握手请求并完成 RFC 6455 Sec-WebSocket-Accept 切换协议响应。
 */
export function acceptWebSocket(
  request: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  options: AcceptWebSocketOptions,
): ServerWebSocketConnection | null {
  const key = request.headers['sec-websocket-key'];
  const upgrade = String(request.headers.upgrade ?? '').toLowerCase();
  const version = request.headers['sec-websocket-version'];
  const expectedPath = options.path === undefined ? '/v1/tunnel' : options.path;
  if ((expectedPath !== null && request.url !== expectedPath) || upgrade !== 'websocket' || version !== '13' || typeof key !== 'string') {
    socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    return null;
  }
  const accept = createHash('sha1').update(`${key}${GUID}`).digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  const connection = new ServerWebSocket(socket, options);
  if (head?.length && options.deferHead !== true) connection.receive(head);
  return connection;
}

class ServerWebSocket implements ServerWebSocketConnection {
  private readonly socket: Duplex;
  private readonly maxFrameBytes: number;
  private readonly onMessage?: (message: unknown) => Promise<void> | void;
  private readonly onFrame?: (event: WebSocketFrameEvent) => Promise<void> | void;
  private readonly onClose?: () => void;
  private buffer: Buffer<ArrayBufferLike>;
  private closed: boolean;

  constructor(socket: Duplex, options: AcceptWebSocketOptions) {
    this.socket = socket;
    this.maxFrameBytes = options.maxFrameBytes;
    this.onMessage = options.onMessage;
    this.onFrame = options.onFrame;
    this.onClose = options.onClose;
    this.buffer = Buffer.alloc(0);
    this.closed = false;
    socket.on('data', (chunk: Buffer) => this.receive(chunk));
    socket.on('close', () => this._closed());
    socket.on('error', () => this._closed());
  }

  send(value: unknown): void {
    const payload = Buffer.from(JSON.stringify(value), 'utf8');
    if (payload.length > this.maxFrameBytes) throw new Error('Gateway response frame 超出配额');
    this.sendText(payload);
  }

  sendText(value: Buffer | string): void {
    this._sendFrame(1, Buffer.from(value));
  }

  sendBinary(value: Buffer | Uint8Array): void {
    this._sendFrame(2, Buffer.from(value));
  }

  private _sendFrame(opcode: number, payload: Buffer): void {
    if (this.closed) return;
    if (payload.length > this.maxFrameBytes) throw new Error('WebSocket response frame 超出配额');
    this.socket.write(encodeFrame(opcode, payload));
  }

  close(code = 1000, reason = ''): void {
    if (this.closed) return;
    const text = Buffer.from(reason, 'utf8').subarray(0, 123);
    const payload = Buffer.allocUnsafe(2 + text.length);
    payload.writeUInt16BE(code, 0);
    text.copy(payload, 2);
    this.socket.end(encodeFrame(8, payload));
    this._closed();
  }

  receive(chunk: Buffer | Uint8Array): void {
    if (this.closed) return;
    this.buffer = Buffer.concat([this.buffer, Buffer.from(chunk)]);
    try {
      while (this._consumeFrame()) {
        // 持续解析缓冲区中的完整 WebSocket 帧。
      }
    } catch {
      this.close(1002, 'protocol error');
    }
  }

  private _consumeFrame(): boolean {
    if (this.buffer.length < 2) return false;
    const first = this.buffer[0];
    const second = this.buffer[1];
    if ((first & 0x70) !== 0 || (first & 0x80) === 0 || (second & 0x80) === 0) throw new Error('非法 WebSocket frame');
    const opcode = first & 0x0f;
    let length = second & 0x7f;
    let offset = 2;
    if (length === 126) {
      if (this.buffer.length < 4) return false;
      length = this.buffer.readUInt16BE(2);
      offset = 4;
    } else if (length === 127) {
      if (this.buffer.length < 10) return false;
      const wide = this.buffer.readBigUInt64BE(2);
      if (wide > BigInt(this.maxFrameBytes)) throw new Error('WebSocket frame 过大');
      length = Number(wide);
      offset = 10;
    }
    if (length > this.maxFrameBytes) throw new Error('WebSocket frame 过大');
    if (this.buffer.length < offset + 4 + length) return false;
    const mask = this.buffer.subarray(offset, offset + 4);
    const payload = Buffer.from(this.buffer.subarray(offset + 4, offset + 4 + length));
    this.buffer = this.buffer.subarray(offset + 4 + length);
    for (let index = 0; index < payload.length; index += 1) payload[index] ^= mask[index % 4];
    if (opcode === 8) {
      this.close(1000, 'closed');
      return this.buffer.length > 0;
    }
    if (opcode === 9) {
      this.socket.write(encodeFrame(10, payload));
      return this.buffer.length > 0;
    }
    if (this.onFrame && (opcode === 1 || opcode === 2)) {
      Promise.resolve(this.onFrame({ binary: opcode === 2, payload })).catch(() => this.close(1011, 'gateway error'));
      return this.buffer.length > 0;
    }
    if (opcode !== 1) throw new Error('Gateway control frame 必须是 text');
    const message: unknown = parseStrictJson(payload, {
      maxBytes: this.maxFrameBytes,
      label: 'ofsl-network-gateway.websocketServer',
    });
    if (this.onMessage) {
      Promise.resolve(this.onMessage(message)).catch(() => this.close(1011, 'gateway error'));
    }
    return this.buffer.length > 0;
  }

  private _closed(): void {
    if (this.closed) return;
    this.closed = true;
    this.onClose?.();
  }
}

function encodeFrame(opcode: number, payloadInput: Buffer | Uint8Array): Buffer {
  const payload = Buffer.from(payloadInput);
  const prefix = payload.length < 126 ? 2 : payload.length <= 0xffff ? 4 : 10;
  const frame = Buffer.allocUnsafe(prefix + payload.length);
  frame[0] = 0x80 | opcode;
  if (prefix === 2) frame[1] = payload.length;
  else if (prefix === 4) {
    frame[1] = 126;
    frame.writeUInt16BE(payload.length, 2);
  } else {
    frame[1] = 127;
    frame.writeBigUInt64BE(BigInt(payload.length), 2);
  }
  payload.copy(frame, prefix);
  return frame;
}
