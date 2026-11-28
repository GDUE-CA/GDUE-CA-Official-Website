#!/usr/bin/env python3
"""繁体词条补译（审计项 P1-01）

用 OpenCC 从 zh-cn 生成繁体初稿，**只填空字符串、绝不覆盖已有译文**：
- zh-tw → s2twp（台湾正体 + 台湾用词，如 軟體/網路/資訊）
- zh-hk / zh-mo → s2hk（香港正体 + 港式用词）

产出的仍是机翻初稿，专有名词（计协/计算机协会等）需人工复核；脚本可重复执行，
后续人工改过的词条因为非空不会被再次覆盖。

依赖：opencc-python-reimplemented（见 requirements-dev.txt）
用法：
    python scripts/fill_traditional.py            # 填充
    python scripts/fill_traditional.py --dry-run  # 只统计
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

from opencc import OpenCC

FRONTEND_MESSAGES = Path(__file__).resolve().parents[2] / "frontend" / "i18n" / "messages"
BASE = "zh-cn"
TARGETS = {"zh-tw": "s2twp", "zh-hk": "s2hk", "zh-mo": "s2hk"}


def convert_tree(node, cc: OpenCC) -> tuple[object, int]:
    """递归转换字符串；返回 (新节点, 填充条数)。空串才填。"""
    if isinstance(node, dict):
        filled = 0
        out = {}
        for k, v in node.items():
            out[k], n = convert_tree(v, cc)
            filled += n
        return out, filled
    if isinstance(node, list):
        filled = 0
        out = []
        for v in node:
            new, n = convert_tree(v, cc)
            out.append(new)
            filled += n
        return out, filled
    if isinstance(node, str) and node == "":
        # 空值本身无法转换，交由上层用基准补齐
        return node, 1
    return node, 0


def fill(base, target, cc: OpenCC) -> tuple[object, int]:
    """按 base 结构补 target 的空串。"""
    if isinstance(base, dict):
        filled = 0
        out = {}
        tgt = target if isinstance(target, dict) else {}
        for k, v in base.items():
            out[k], n = fill(v, tgt.get(k), cc)
            filled += n
        # target 里多出来的键原样保留
        for k, v in tgt.items():
            if k not in base:
                out[k] = v
        return out, filled
    if isinstance(base, list):
        filled = 0
        out = []
        tgt = target if isinstance(target, list) else []
        for i, v in enumerate(base):
            t = tgt[i] if i < len(tgt) else None
            new, n = fill(v, t, cc)
            out.append(new)
            filled += n
        return out, filled
    if isinstance(base, str):
        if isinstance(target, str) and target.strip():
            return target, 0
        if not base.strip():
            return target if isinstance(target, str) else "", 0
        return cc.convert(base), 1
    return target, 0


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    base = json.loads((FRONTEND_MESSAGES / f"{BASE}.json").read_text(encoding="utf-8"))

    for locale, config in TARGETS.items():
        path = FRONTEND_MESSAGES / f"{locale}.json"
        data = json.loads(path.read_text(encoding="utf-8"))
        cc = OpenCC(config)
        filled_tree, count = fill(base, data, cc)
        print(f"[tc-fill] {locale} ({config}) 待补 {count} 条")
        if args.dry_run or count == 0:
            continue
        path.write_text(
            json.dumps(filled_tree, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        print(f"[tc-fill] {locale} 已写入 {path.name}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
