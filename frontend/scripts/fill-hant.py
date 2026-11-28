"""从 zh-cn 基线补齐 zh-hk / zh-mo / zh-tw 缺失词条（字形转换 + 后续 glossary 用词归一）。

仅填充缺失键，不覆盖已有译文。
--replace-en：把「值与 en-gb 完全相同」的键也视为未翻译并覆盖（用于清理英文占位）。
对象数组按元素逐个转换。
用法：python scripts/fill-hant.py <target-locale> <opencc-config> [--replace-en]
"""
import json
import sys
from pathlib import Path

from opencc import OpenCC

ROOT = Path(__file__).resolve().parent.parent
MSG = ROOT / "i18n" / "messages"

locale = sys.argv[1]
config = sys.argv[2] if len(sys.argv) > 2 else "s2hk"
cc = OpenCC(config)

base = json.loads((MSG / "zh-cn.json").read_text(encoding="utf-8"))
target_path = MSG / f"{locale}.json"
target = json.loads(target_path.read_text(encoding="utf-8"))
en = json.loads((MSG / "en-gb.json").read_text(encoding="utf-8"))
replace_en = "--replace-en" in sys.argv

filled = 0
skipped = 0


def conv(v):
    if isinstance(v, str):
        return cc.convert(v)
    if isinstance(v, list):
        return [conv(x) for x in v]
    if isinstance(v, dict):
        return {k: conv(x) for k, x in v.items()}
    return v


def fill(src, dst, en_src=None, trail=""):
    global filled, skipped
    for k, v in src.items():
        path = f"{trail}{k}"
        en_v = en_src.get(k) if isinstance(en_src, dict) else None
        if isinstance(v, dict):
            if k not in dst or not isinstance(dst.get(k), dict):
                # 目标缺失整棵子树：整体转换
                dst[k] = conv(v)
                filled += count_leaves(v)
                continue
            fill(v, dst[k], en_v if isinstance(en_v, dict) else None, path + ".")
        else:
            cur = dst.get(k)
            is_en_placeholder = (
                replace_en
                and isinstance(cur, str)
                and isinstance(en_v, str)
                and cur == en_v
            )
            if isinstance(cur, str) and cur.strip() and not is_en_placeholder:
                skipped += 1
                continue
            if isinstance(cur, list):
                skipped += 1
                continue
            if isinstance(cur, str) and not cur.strip():
                dst[k] = conv(v)
            else:
                dst[k] = conv(v)
            filled += count_leaves(v)


def count_leaves(v):
    if isinstance(v, str):
        return 1
    if isinstance(v, list):
        return sum(count_leaves(x) for x in v)
    if isinstance(v, dict):
        return sum(count_leaves(x) for x in v.values())
    return 0


fill(base, target, en)
target_path.write_text(
    json.dumps(target, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
)
print(f"[fill-hant] {locale} ({config})：补入 {filled} 条，跳过已有 {skipped} 条")
