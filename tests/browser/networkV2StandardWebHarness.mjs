import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const supportedEngines = new Set(['chromium', 'firefox', 'webkit']);

export function configureBrowserTempEnvironment(repoRoot, engineName, environment = process.env) {
  if (!supportedEngines.has(engineName)) {
    throw new Error(`不支持 browser engine：${engineName}`);
  }
  const tempRoot = resolve(repoRoot, 'temp', 'tests', 'network-v2-standard-web', engineName);
  mkdirSync(tempRoot, { recursive: true });
  environment.TEMP = tempRoot;
  environment.TMP = tempRoot;
  environment.TMPDIR = tempRoot;
  return tempRoot;
}

export function createFixtureSocketLifecycle() {
  const sockets = new Map();
  const failures = [];
  let tearingDown = false;
  return {
    track(socket) {
      const state = { closing: false };
      state.closed = new Promise((resolveClosed) => {
        socket.once('close', () => {
          sockets.delete(socket);
          resolveClosed();
        });
      });
      sockets.set(socket, state);
      socket.on('error', (error) => {
        if (error.code === 'ECONNRESET' && (state.closing || tearingDown)) return;
        failures.push(error);
      });
    },
    end(socket, payload) {
      sockets.get(socket).closing = true;
      socket.end(payload);
    },
    beginTeardown() {
      tearingDown = true;
    },
    async finishTeardown() {
      tearingDown = true;
      const closed = [];
      for (const [socket, state] of sockets) {
        closed.push(state.closed);
        socket.destroy();
      }
      await Promise.all(closed);
      if (failures.length) throw new AggregateError(failures, 'Network WebSocket 测试夹具发生非预期 socket 错误');
    },
  };
}
