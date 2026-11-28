"""成功响应壳覆盖率守卫（审计 P2-01 过渡期棘轮）。

背景：老接口仍直接 return dict/list，只有部分使用 `ok()` 统一壳。全量改造需要按域分批
（并同步前端回归），因此这里只做「不得倒退」的棘轮：统计带 @router/@app 装饰器的端点
中，函数体调用 `ok(...)` 的比例，低于基线即失败。

用法：
    python backend/scripts/check_response_envelope.py            # 检查
    python backend/scripts/check_response_envelope.py --write    # 重写基线（仅在上调时）
    python backend/scripts/check_response_envelope.py --verbose  # 打印每文件明细
"""
from __future__ import annotations

import ast
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
API_DIR = ROOT / "app" / "api"
BASELINE = ROOT / ".response_envelope_baseline.json"

HTTP_METHODS = {"get", "post", "put", "patch", "delete", "head", "options"}


def _is_endpoint(node: ast.FunctionDef | ast.AsyncFunctionDef) -> bool:
    for dec in node.decorator_list:
        target = dec.func if isinstance(dec, ast.Call) else dec
        if isinstance(target, ast.Attribute) and target.attr.lower() in HTTP_METHODS:
            if isinstance(target.value, ast.Name) and target.value.id in {"router", "app", "public_router", "admin_router", "bg_router"}:
                return True
    return False


def _uses_ok(node: ast.FunctionDef | ast.AsyncFunctionDef) -> bool:
    for sub in ast.walk(node):
        if isinstance(sub, ast.Call) and isinstance(sub.func, ast.Name) and sub.func.id == "ok":
            return True
    return False


def scan() -> tuple[int, int, list[tuple[str, int]]]:
    total = 0
    wrapped = 0
    misses: list[tuple[str, int]] = []
    for path in sorted(API_DIR.rglob("*.py")):
        tree = ast.parse(path.read_text(encoding="utf-8"))
        rel = str(path.relative_to(ROOT))
        for node in ast.walk(tree):
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and _is_endpoint(node):
                total += 1
                if _uses_ok(node):
                    wrapped += 1
                else:
                    misses.append((rel, node.lineno))
    return total, wrapped, misses


def main() -> int:
    total, wrapped, misses = scan()
    ratio = wrapped / total if total else 0.0
    print(f"envelope coverage: ok() {wrapped}/{total} = {ratio:.1%}")

    if "--verbose" in sys.argv:
        by_file: dict[str, int] = {}
        for rel, _ in misses:
            by_file[rel] = by_file.get(rel, 0) + 1
        for rel, count in sorted(by_file.items(), key=lambda kv: -kv[1]):
            print(f"  未包壳 {count:>3}  {rel}")

    if "--write" in sys.argv:
        BASELINE.write_text(
            json.dumps({"total": total, "wrapped": wrapped, "minRatio": round(ratio, 4)}, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        print(f"baseline 已写入 {BASELINE.relative_to(ROOT)}")
        return 0

    if not BASELINE.exists():
        print(f"缺少基线 {BASELINE.relative_to(ROOT)}，请先运行 --write")
        return 1
    base = json.loads(BASELINE.read_text(encoding="utf-8"))
    floor = float(base.get("minRatio", 0))
    if ratio + 1e-9 < floor:
        print(f"覆盖率倒退：{ratio:.1%} < 基线 {floor:.1%}（新端点必须用 ok() 包壳）")
        return 1
    print(f"通过（基线 {floor:.1%}）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
