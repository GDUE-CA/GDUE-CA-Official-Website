"""CI 守卫：router 内禁止声明 Pydantic BaseModel（审计 P2-05）。

用法：
    python backend/scripts/check_inline_models.py           # 检查，发现违规退出码 1
    python backend/scripts/check_inline_models.py --verbose # 打印每个违规位置

规则：app/api/**/*.py 中顶层 `class X(BaseModel)`（含 BaseModel 子类）一律视为违规；
模型必须放在 app/schemas/<domain>.py。内部模型可用 `include_in_schema=False` 控制 OpenAPI 暴露。
"""
from __future__ import annotations

import ast
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
API_DIR = ROOT / "app" / "api"


def _is_pydantic_model(node: ast.ClassDef) -> bool:
    for base in node.bases:
        name = base.id if isinstance(base, ast.Name) else getattr(base, "attr", "")
        if name in {"BaseModel", "RootModel"}:
            return True
    return False


def scan() -> list[tuple[Path, int, str]]:
    hits: list[tuple[Path, int, str]] = []
    for path in sorted(API_DIR.rglob("*.py")):
        try:
            tree = ast.parse(path.read_text(encoding="utf-8"))
        except SyntaxError as exc:  # pragma: no cover - 语法错误应由编译环节暴露
            print(f"{path}: SyntaxError {exc}")
            continue
        for node in tree.body:
            if isinstance(node, ast.ClassDef) and _is_pydantic_model(node):
                hits.append((path, node.lineno, node.name))
    return hits


def main() -> int:
    verbose = "--verbose" in sys.argv
    hits = scan()
    if not hits:
        print("inline models: 0（通过）")
        return 0
    print(f"inline models: {len(hits)} 处违规（router 内禁止声明 BaseModel，请迁入 app/schemas/）")
    for path, lineno, name in hits:
        rel = path.relative_to(ROOT)
        print(f"  {rel}:{lineno}: class {name}")
        if verbose:
            print("    → 建议：迁入 app/schemas/<domain>.py，并在 router 中 import")
    return 1


if __name__ == "__main__":
    sys.exit(main())
