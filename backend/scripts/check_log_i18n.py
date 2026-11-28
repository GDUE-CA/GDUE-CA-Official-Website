"""日志文案双语覆盖率检查（CI / pre-commit 用）。

做两件事：
1. 扫描 `backend/app` 下全部 `logger.debug/info/warning/error/critical/exception(...)` 调用，
   找出第一个参数是**中文字符串常量**的日志模板；
2. 逐条比对 `app/core/log_i18n.py` 的中英对照表：
   - 缺失英文条目 → 失败（英文模式下会残留中文）
   - 占位符数量 / 类型不一致 → 失败（切换语言后 `%` 插值会抛异常）
   - 出现中文 f-string（无法被对照表匹配）→ 失败（必须改成 `%` 模板常量）

用法：
    backend\\.venv\\Scripts\\python.exe backend\\scripts\\check_log_i18n.py
退出码 0 = 通过，1 = 有问题。
"""
from __future__ import annotations

import ast
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]          # backend/
APP = ROOT / "app"
sys.path.insert(0, str(ROOT))

from app.core.log_i18n import covered_templates  # noqa: E402

LOG_METHODS = {"debug", "info", "warning", "warn", "error", "critical", "exception", "fatal"}
CJK_RE = re.compile(r"[\u4e00-\u9fff]")
SPEC_RE = re.compile(r"%(?:\([^)]*\))?[-+ #0]*\d*(?:\.\d+)?[sdrfaifxXeEgGc]")


def specs(template: str) -> list[str]:
    """取模板里的转换符序列（%s / %d / %(name)s ...），用于两种语言比对。`%%` 不匹配。"""
    return [m.group(0)[-1] for m in SPEC_RE.finditer(template)]


def iter_log_calls(path: Path):
    try:
        tree = ast.parse(path.read_text(encoding="utf-8"))
    except (SyntaxError, UnicodeDecodeError) as exc:  # pragma: no cover
        print(f"! 无法解析 {path}: {exc}")
        return
    for node in ast.walk(tree):
        if not isinstance(node, ast.Call):
            continue
        func = node.func
        if not isinstance(func, ast.Attribute) or func.attr not in LOG_METHODS:
            continue
        if not node.args:
            continue
        first = node.args[0]
        # 只关心字符串字面量 / f-string；变量（如异常对象的 str）无法静态检查
        if isinstance(first, ast.JoinedStr):
            raw = "".join(
                v.value for v in first.values if isinstance(v, ast.Constant) and isinstance(v.value, str)
            )
            if CJK_RE.search(raw):
                yield path, node.lineno, "f-string", raw
        elif isinstance(first, ast.Constant) and isinstance(first.value, str):
            text = first.value
            if CJK_RE.search(text):
                yield path, node.lineno, "const", text


def main() -> int:
    zh_to_en, en_to_zh = covered_templates()
    seen: dict[str, list[str]] = {}
    problems: list[str] = []

    for path in sorted(APP.rglob("*.py")):
        for src, lineno, kind, template in iter_log_calls(path):
            rel = path.relative_to(ROOT).as_posix()
            if kind == "f-string":
                problems.append(f"{rel}:{lineno} 中文 f-string 日志无法翻译，请改成 % 模板常量：{template[:60]}")
                continue
            seen.setdefault(template, []).append(f"{rel}:{lineno}")

    missing = [t for t in seen if t not in zh_to_en]
    for template in missing:
        problems.append(f"缺少英文条目：{seen[template][0]} → {template[:80]}")

    mismatched = []
    for template, zh_locations in seen.items():
        en = zh_to_en.get(template)
        if en is None:
            continue
        if specs(template) != specs(en):
            mismatched.append((zh_locations[0], template, en))
            problems.append(
                f"占位符不一致：{zh_locations[0]}\n    中文 {specs(template)} → {template[:70]}\n"
                f"    英文 {specs(en)} → {en[:70]}"
            )

    # 对照表里英文条目的反向索引（en→zh）也校验一次，避免同英文对应多中文时静默覆盖
    dup_en = [en for en, zh in en_to_zh.items() if zh != en and en in zh_to_en]

    total = len(seen)
    print(f"扫描到中文日志模板 {total} 条，对照表中文条目 {len(zh_to_en)} 条")
    if problems:
        print(f"\n发现 {len(problems)} 个问题：")
        for item in problems:
            print(f"  - {item}")
        return 1
    print("OK：全部中文日志模板均有对应英文条目，且占位符一致")
    if dup_en:
        print(f"提示：{len(dup_en)} 条英文模板被多个中文条目复用（取首条为准，如需区分请拆分）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
