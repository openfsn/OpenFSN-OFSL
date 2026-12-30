// Git 子进程只使用指定 checkout，避免调用方变量重定向仓库、索引和对象。
export function releaseGitEnvironment(environment = process.env) {
  const env = { ...environment };
  for (const key of Object.keys(env)) {
    if (key.toUpperCase().startsWith('GIT_')) delete env[key];
  }
  env.GIT_NO_REPLACE_OBJECTS = '1';
  return env;
}
