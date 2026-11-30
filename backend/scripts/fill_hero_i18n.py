"""首页 Hero 多语言文案一次性补齐脚本（部署侧工具，后端启动路径不调用）。

背景：Hero 配置以 {locale: text} 存库，历史上只填了 zh-cn / en-gb，
其余 11 语种为空 → 公开接口按兜底链回退到中文，导致英/日/韩/欧语首页
Hero 标题、口号、按钮与统计卡标签整块显示简体中文。

本脚本把库中空缺（缺失或空串）的语种字段用 DEFAULT_HERO_SEED 的对应文案补齐，
不覆盖任何已有非空值；覆盖范围：正文四字段、按钮标签、统计卡标签与数值。

用法（在 backend/ 目录执行）：
    .venv/Scripts/python scripts/fill_hero_i18n.py --dry-run   # 只统计不写库
    .venv/Scripts/python scripts/fill_hero_i18n.py             # 实际写入并清缓存
"""
from __future__ import annotations

import argparse
import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.api.hero import DEFAULT_HERO_SEED, HERO_CACHE_KEY, HERO_LOCALES  # noqa: E402
from app.core.kv import get_kv  # noqa: E402
from app.db.models import HeroConfig  # noqa: E402
from app.db.session import engine, async_session  # noqa: E402


def fill_map(current: dict, seed: dict) -> tuple[dict, int]:
    """把 seed 中非空而 current 缺失/空串的语种补上；返回 (新字典, 补齐条数)。"""
    out = dict(current or {})
    filled = 0
    for loc, value in seed.items():
        cur = out.get(loc)
        if not isinstance(cur, str) or not cur.strip():
            out[loc] = value
            filled += 1
    return out, filled


async def main(dry_run: bool) -> int:
    seed = DEFAULT_HERO_SEED
    total = 0

    async with async_session() as db:
        row = await db.get(HeroConfig, 1)
        if row is None:
            print("hero_config 无记录：全新部署会直接使用 13 语种 Seed，无需补齐")
            return 0

        texts = dict(row.texts or {})
        for loc in HERO_LOCALES:
            merged, n = fill_map(dict(texts.get(loc) or {}), seed["texts"][loc])
            texts[loc] = merged
            total += n
        row.texts = texts

        buttons = [dict(b) for b in (row.buttons or [])]
        seed_buttons = {b["id"]: b for b in seed["buttons"]}
        for b in buttons:
            sb = seed_buttons.get(str(b.get("id") or ""))
            if not sb:
                continue
            label, n = fill_map(b.get("label") or {}, sb["label"])
            b["label"] = label
            total += n
        row.buttons = buttons

        stats = [dict(s) for s in (row.stats or [])]
        for idx, s in enumerate(stats):
            if idx >= len(seed["stats"]):
                break
            ss = seed["stats"][idx]
            label, n1 = fill_map(s.get("label") or {}, ss["label"])
            s["label"] = label
            value, n2 = fill_map(s.get("value") or {}, ss["value"])
            s["value"] = value
            total += n1 + n2
        row.stats = stats

        if dry_run:
            await db.rollback()
            print(f"[dry-run] 待补齐多语言文案 {total} 条（未写库）")
        else:
            await db.commit()
            print(f"已补齐多语言文案 {total} 条")

    if not dry_run:
        try:
            await get_kv().delete(HERO_CACHE_KEY)
            print(f"已清除缓存 {HERO_CACHE_KEY}")
        except Exception as exc:  # noqa: BLE001 —— 缓存不可用不影响数据已落库
            print(f"缓存清除失败（可忽略，60 秒后自然过期）：{exc}")

    await engine.dispose()
    return 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="补齐 hero_config 的 13 语种文案")
    parser.add_argument("--dry-run", action="store_true", help="只统计，不写库")
    args = parser.parse_args()
    raise SystemExit(asyncio.run(main(args.dry_run)))
