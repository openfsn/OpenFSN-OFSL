export function readPathVariable(environment = process.env, platform = process.platform) {
  const keys = Object.keys(environment).filter((key) => (
    platform === 'win32' ? key.toUpperCase() === 'PATH' : key === 'PATH'
  ));
  if (keys.length === 0) return undefined;
  const delimiter = platform === 'win32' ? ';' : ':';
  return keys.map((key) => environment[key]).filter((value) => value != null).map(String).join(delimiter);
}

export function writePathVariable(environment, value, platform = process.platform) {
  const result = { ...environment };
  // Windows 环境键不区分大小写，先折叠别名，避免子进程任选其中一个值。
  for (const key of Object.keys(result)) {
    if (platform === 'win32' ? key.toUpperCase() === 'PATH' : key === 'PATH') delete result[key];
  }
  if (value !== undefined && value !== null) result.PATH = String(value);
  return result;
}

export function normalizePathEnvironment(environment, platform = process.platform) {
  return writePathVariable(environment, readPathVariable(environment, platform), platform);
}
