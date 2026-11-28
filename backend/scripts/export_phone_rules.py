#!/usr/bin/env python3
"""导出手机号规则单一真源（审计项 P2-11）

后端 `app/schemas/register.py::_PHONE_RULES` 是权威校验；前端只做即时提示。
本脚本把它导出为前端常量，避免两端各维护一份正则导致「前端放过、后端 400」。

用法：
    python scripts/export_phone_rules.py          # 写入 frontend/lib/data/phone-rules.generated.json
    python scripts/export_phone_rules.py --check  # 只校验是否与后端一致（CI 用）
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))

from app.schemas.register import _PHONE_RULES  # noqa: E402

OUT = BACKEND_DIR.parent / "frontend" / "lib" / "data" / "phone-rules.generated.json"

# 区号 → ISO 3166-1 alpha-2（前端用 Intl.DisplayNames 生成各语言国家名）
ISO: dict[str, str] = {
    "+86": "CN", "+852": "HK", "+853": "MO", "+886": "TW", "+44": "GB",
    "+1": "US", "+81": "JP", "+82": "KR", "+65": "SG", "+61": "AU",
    "+49": "DE", "+33": "FR", "+39": "IT", "+34": "ES", "+7": "RU",
    "+91": "IN", "+60": "MY", "+63": "PH", "+66": "TH", "+84": "VN",
    "+62": "ID", "+64": "NZ", "+55": "BR", "+52": "MX",
}


def build() -> dict:
    rules = []
    for cc, (_country, pattern) in _PHONE_RULES.items():
        iso = ISO.get(cc)
        if not iso:
            raise SystemExit(f"[phone-rules] 缺少 {cc} 的 ISO 映射，请补充 ISO 表")
        rules.append({"cc": cc, "iso": iso, "pattern": pattern.pattern})
    return {"rules": rules}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()

    payload = build()
    text = json.dumps(payload, ensure_ascii=False, indent=2, sort_keys=True) + "\n"

    if args.check:
        if not OUT.exists():
            print(f"[phone-rules] 缺少生成文件：{OUT}")
            return 1
        current = json.loads(OUT.read_text(encoding="utf-8"))
        if current != payload:
            print("[phone-rules] 失败：前端规则与后端 _PHONE_RULES 不一致，请运行 export_phone_rules.py")
            return 1
        print(f"[phone-rules] OK：{len(payload['rules'])} 条规则与后端一致")
        return 0

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(text, encoding="utf-8")
    print(f"[phone-rules] 已写入 {OUT.relative_to(BACKEND_DIR.parent)}（{len(payload['rules'])} 条）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
