#!/usr/bin/env python3
"""books-reader Playwright（WebKit）端到端回归入口。

用法：
    python3 e2e/run.py [--content <内容目录>] [--port 8790] [--only test_xxx.py]

依赖：Python 3 + playwright（`pip install playwright && python3 -m playwright install webkit`）。
内容目录默认取环境变量 BOOKS_DIR，其次取与本仓库同级的 ../books-zh（需为完整内容目录）。
脚本会自行启动本地 `server.mjs`，为每个用例设置 READER_E2E_BASE，结束后关闭。
"""
import argparse
import os
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent

SCRIPTS = [
    'test_redesign.py',
    'test_annotations_list.py',
    'test_names_global.py',
    'test_page_stack.py',
    'test_ionic_extra.py',
    'test_tts.py',
    'test_native_relation.py',
    'test_public_notes.py',
]


def free_port():
    s = socket.socket()
    s.bind(('127.0.0.1', 0))
    port = s.getsockname()[1]
    s.close()
    return port


def pick_content(arg):
    candidates = []
    if arg:
        candidates.append(Path(arg))
    if os.environ.get('BOOKS_DIR'):
        candidates.append(Path(os.environ['BOOKS_DIR']))
    candidates.append(REPO.parent / 'books-zh')
    for c in candidates:
        if (c / 'data' / 'library.json').is_file() or (c / 'reader' / 'data' / 'library.json').is_file():
            return c.resolve()
    sys.stderr.write('找不到完整内容目录：请使用 --content <目录> 或设置 BOOKS_DIR（例如 ../books-zh）\n')
    sys.exit(2)


def wait_server(url, timeout=20):
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=2) as res:
                if res.status == 200:
                    return True
        except Exception as err:
            last = err
        time.sleep(0.2)
    return last or False


def ensure_playwright():
    try:
        import playwright  # noqa: F401
    except ImportError:
        sys.stderr.write('当前 Python 解释器缺少 playwright：请先 `pip install playwright && python3 -m playwright install webkit`，'
                         '或用 PYTHON=/path/to/python3 指定已安装的解释器。\n')
        sys.exit(2)


def main():
    ensure_playwright()
    parser = argparse.ArgumentParser()
    parser.add_argument('--content', default='')
    parser.add_argument('--port', type=int, default=0)
    parser.add_argument('--only', default='', help='只运行指定脚本（e2e/ 下的文件名）')
    args = parser.parse_args()

    content = pick_content(args.content)
    port = args.port or free_port()
    base = f'http://127.0.0.1:{port}/reader/index.html'
    env = dict(os.environ, HOST='127.0.0.1', READER_E2E_BASE=base)
    server = subprocess.Popen(
        [os.environ.get('NODE', 'node'), str(REPO / 'packages' / 'reader-core' / 'server.mjs'),
         '--content', str(content), '--port', str(port)],
        cwd=str(REPO), env=env, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
    )
    ok = wait_server(base)
    if ok is not True:
        server.terminate()
        sys.stderr.write(f'本地预览服务未启动：{ok}\n')
        sys.exit(1)

    scripts = [args.only] if args.only else SCRIPTS
    failed = []
    for name in scripts:
        script = HERE / name
        if not script.is_file():
            sys.stderr.write(f'缺少测试脚本：{name}\n')
            failed.append(name)
            continue
        print(f'\n=== {name} ===', flush=True)
        res = subprocess.run([sys.executable, str(script)], env=env)
        if res.returncode != 0:
            failed.append(name)
    server.terminate()
    try:
        server.wait(timeout=5)
    except Exception:
        server.kill()

    print('\n=== 汇总 ===')
    if failed:
        print('失败脚本：' + ', '.join(failed))
        sys.exit(1)
    print(f'全部通过（{len(scripts)} 个脚本）。')


if __name__ == '__main__':
    main()
