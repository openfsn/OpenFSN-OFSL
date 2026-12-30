// 构建入口的同步诊断计时；不参与业务预算或超时判断。
import { writeSync } from 'node:fs';

export function createBuildPhaseTiming({
  lane,
  environment = process.env,
  now = process.hrtime.bigint,
  write = (line) => writeSync(2, line),
} = {}) {
  if (environment.OFSL_BUILD_PHASE_TIMING !== '1') {
    return { run(_phase, operation) { return operation(); } };
  }
  return {
    run(phase, operation) {
      const started = now();
      let status = 'failed';
      try {
        const result = operation();
        status = 'passed';
        return result;
      } finally {
        // 诊断失败不能覆盖原操作的返回值或任意抛出值。
        try {
          const durationMs = (Number(now() - started) / 1_000_000).toFixed(3);
          write(`[OFSL build timing] lane=${lane} phase=${phase} status=${status} durationMs=${durationMs}\n`);
        } catch {}
      }
    },
  };
}
