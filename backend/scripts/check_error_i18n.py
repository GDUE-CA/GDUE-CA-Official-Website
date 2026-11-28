#!/usr/bin/env python3
"""错误文案 i18n 守卫（审计项 P1-06）

扫描 `app/api/**/*.py` 中的 `raise HTTPException(..., detail="<中文>")`：
中文 detail 会通过 `{code,message:{key,params:{detail}}}` 原样下发给前端，
非中文界面无法翻译，因此不允许**新增**。

存量 372 处属于历史债，用基线文件（`backend/.error_detail_baseline.json`）
按「文件 → 条数」冻结；本次改动只要让任一文件条数变多、或新增带中文 detail
的文件，即判定失败。清理一处后可执行 `--write` 收紧基线。

退出码：0 通过；1 基线被突破。
"""
from __future__ import annotations

import argparse
import ast
import json
import re
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
API_DIR = BACKEND_DIR / "app" / "api"
BASELINE = BACKEND_DIR / ".error_detail_baseline.json"

_CJK_RE = re.compile(r"[\u4e00-\u9fff]")


def _is_http_exception_call(node: ast.Call) -> bool:
    func = node.func
    name = func.id if isinstance(func, ast.Name) else getattr(func, "attr", "")
    return name == "HTTPException"


def scan_file(path: Path) -> int:
    """返回该文件里「HTTPException detail 含中文」的调用条数（AST 级，跨行安全）。"""
    try:
        tree = ast.parse(path.read_text(encoding="utf-8"))
    except (SyntaxError, UnicodeDecodeError):
        return 0
    count = 0
    for node in ast.walk(tree):
        if not isinstance(node, ast.Call) or not _is_http_exception_call(node):
            continue
        for kw in node.keywords:
            if kw.arg != "detail":
                continue
            value = kw.value
            # 支持 detail="…" / detail=f"…" / detail="a" + "b" 的常量部分
            texts: list[str] = []
            if isinstance(value, ast.Constant) and isinstance(value.value, str):
                texts.append(value.value)
            elif isinstance(value, ast.JoinedStr):
                texts.extend(
                    v.value
                    for v in value.values
                    if isinstance(v, ast.Constant) and isinstance(v.value, str)
                )
            if any(_CJK_RE.search(t) for t in texts):
                count += 1
    return count


def collect() -> dict[str, int]:
    result: dict[str, int] = {}
    for path in sorted(API_DIR.rglob("*.py")):
        if "__pycache__" in path.parts:
            continue
        n = scan_file(path)
        if n:
            result[str(path.relative_to(BACKEND_DIR)).replace("\\", "/")] = n
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description="错误文案 i18n 基线校验")
    parser.add_argument("--write", action="store_true", help="用当前统计覆盖基线文件")
    parser.add_argument("--quiet", action="store_true", help="仅输出结论")
    args = parser.parse_args()

    current = collect()
    total = sum(current.values())

    if args.write:
        BASELINE.write_text(
            json.dumps({"total": total, "files": current}, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        print(f"[error-i18n] 基线已写入：{total} 处，覆盖 {len(current)} 个文件")
        return 0

    if not BASELINE.exists():
        print("[error-i18n] 缺少基线文件，请先执行 `python scripts/check_error_i18n.py --write`")
        return 1

    baseline = json.loads(BASELINE.read_text(encoding="utf-8"))
    base_files: dict[str, int] = baseline.get("files", {})

    regressions: list[str] = []
    for path, n in current.items():
        allowed = base_files.get(path, 0)
        if n > allowed:
            regressions.append(f"{path}: {allowed} → {n}（新增 {n - allowed}）")
    for path in base_files:
        if path not in current:
            # 文件被删除/改名属于清理，不阻断
            continue

    if regressions:
        print("[error-i18n] 失败：检测到新增的中文 error detail（前端非中文界面无法翻译）")
        for line in regressions:
            print(f"  - {line}")
        print("  请改用 BizException(code=..., params={...}) + 前端 i18n key，或先与基线同步。")
        return 1

    if not args.quiet:
        reduced = sum(base_files.values()) - total
        print(
            f"[error-i18n] 通过：中文 detail 存量 {total} 处（基线 {baseline.get('total', total)}"
            f"{'，已减少 ' + str(reduced) + ' 处，可执行 --write 收紧' if reduced > 0 else ''}）"
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
