"""保留内容未变的 Botan amalgamation 文件时间。"""

import os
from pathlib import Path
import stat
import subprocess
import sys


def read_generated_file(path):
    try:
        metadata = path.lstat()
    except FileNotFoundError:
        return None
    if not stat.S_ISREG(metadata.st_mode):
        raise RuntimeError(f"Botan 输出不是常规文件: {path}")
    return path.read_bytes(), metadata.st_mtime_ns


def main():
    name = sys.argv[1]
    public_header = Path("build/include/public/botan") / f"{name}.h"
    paths = (
        Path(f"{name}.cpp"),
        Path(f"{name}.h"),
        public_header,
    )
    before = {path: read_generated_file(path) for path in paths}
    configuration_before = read_generated_file(Path("Makefile"))
    result = subprocess.run([sys.executable, *sys.argv[2:]], check=False)
    if result.returncode != 0:
        return result.returncode

    after = {path: read_generated_file(path) for path in paths}
    configuration_after = read_generated_file(Path("Makefile"))
    same_configuration = (
        configuration_before is not None
        and configuration_after is not None
        and configuration_before[0] == configuration_after[0]
    )
    for path in paths:
        if after[path] is None:
            raise FileNotFoundError(f"Botan 未生成文件: {path}")

    for path in paths:
        # 构建参数变化时保留公共头的新时间，不能让旧归档继续被视为有效。
        if path == public_header and not same_configuration:
            continue
        previous = before[path]
        if previous is not None and previous[0] == after[path][0]:
            os.utime(path, ns=(path.lstat().st_atime_ns, previous[1]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
