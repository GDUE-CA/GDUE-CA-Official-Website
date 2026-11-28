#!/usr/bin/env python3
"""批量校验学号名单（txt / csv / xlsx）。

从桌面版「广二师学号校验器」迁移而来：规则本体已收进 app/utils/student_id.py，
本脚本只负责读文件、打印报表、给出退出码，避免同一套规则出现两份实现。

用法（在 backend/ 目录下）
    python scripts/check_student_ids.py 名单.xlsx
    python scripts/check_student_ids.py 名单.csv --column 学号
    python scripts/check_student_ids.py              # 无参数 = 内置自测
退出码
    0 全部通过（可能有提示）；1 存在被拒绝的学号；2 文件不可读或参数错误
"""
from __future__ import annotations

import argparse
import re
import sys
from datetime import date
from pathlib import Path

# 允许 `python scripts/check_student_ids.py` 直接运行（backend/ 作为包根）
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.utils.student_id import check, describe  # noqa: E402

_SEPARATORS = re.compile(r"[,\t]")


def _iter_inputs(path: Path, column: str):
    """逐行产出 (原始值, 位置说明)。xlsx 前 5 行内定位表头。"""
    suffix = path.suffix.lower()
    if suffix in (".xlsx", ".xlsm"):
        import openpyxl  # 延迟导入：纯文本名单不依赖 Excel 库

        wb = openpyxl.load_workbook(path, data_only=True, read_only=True)
        for ws in wb.worksheets:
            header_row = idx = None
            for r, row in enumerate(ws.iter_rows(min_row=1, max_row=5, values_only=True), 1):
                names = [str(c).strip() if c is not None else "" for c in (row or [])]
                if column in names:
                    header_row, idx = r, names.index(column)
                    break
            if header_row is None or idx is None:
                continue  # 该工作表没有学号列，跳过（一个文件可能多张表）
            for row in ws.iter_rows(min_row=header_row + 1, values_only=True):
                if idx < len(row) and row[idx] not in (None, ""):
                    yield row[idx], f"{ws.title}!{row[0]}"
        return
    with open(path, encoding="utf-8-sig") as fh:
        for lineno, line in enumerate(fh, 1):
            text = line.rstrip("\n")
            if not text.strip():
                continue
            # 兼容 "学号,姓名" / "学号\t姓名"
            yield _SEPARATORS.split(text, maxsplit=1)[0], f"line {lineno}"


def _run_file(path: Path, column: str) -> int:
    total = rejected = warned = 0
    for raw, where in _iter_inputs(path, column):
        result = check(raw)
        total += 1
        if not result.ok:
            rejected += 1
            print(f"[拒绝] {where}: {raw!r} -> {describe(result)}")
        elif result.warnings:
            warned += 1
            print(f"[提示] {where}: {describe(result)}")
    print(f"共 {total} 条，拒绝 {rejected} 条，带提示 {warned} 条")
    return 1 if rejected else 0


SELF_TEST_REF = date(2026, 11, 27)  # 冻结基准日：自测不随系统时间漂移

SELF_TEST_CASES = [
    # (输入, 期望通过, 期望提示数) —— 取自真实名单与官方规则
    ("25551202001", True, 0),
    ("25551117005", True, 0),
    ("24551202189", True, 0),
    ("23550420058", True, 0),
    ("2555120202 4", True, 0),
    ("2555-1202060", True, 0),
    ("２５５５１２０２００１", True, 0),
    ("25511202001", True, 1),
    ("25559902001", True, 1),
    ("2555120200", False, 0),
    ("255512020601", False, 0),
    ("99551202060", False, 0),
    ("2555120206A", False, 0),
    ("", False, 0),
]


def _self_test() -> int:
    failed = 0
    for raw, expect_ok, expect_warn in SELF_TEST_CASES:
        result = check(raw, today=SELF_TEST_REF)
        good = result.ok == expect_ok and len(result.warnings) == expect_warn
        failed += 0 if good else 1
        print(f"[{'PASS' if good else 'FAIL'}] {raw!r:18} -> {describe(result)}")
    print("self-test:", "PASS" if failed == 0 else f"{failed} FAILED")
    return 0 if failed == 0 else 1


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="GDUE 学号批量校验 / validate student-ID rosters")
    parser.add_argument("path", nargs="?", help="txt / csv / xlsx 文件；缺省运行内置自测")
    parser.add_argument("--column", default="学号", help="xlsx 中的学号列名，默认「学号」")
    args = parser.parse_args(argv)

    if not args.path:
        return _self_test()
    path = Path(args.path)
    if not path.is_file():
        print(f"文件不存在：{path}", file=sys.stderr)
        return 2
    if path.suffix.lower() not in (".xlsx", ".xlsm", ".csv", ".txt"):
        print(f"不支持的扩展名：{path.suffix}", file=sys.stderr)
        return 2
    return _run_file(path, args.column)


if __name__ == "__main__":
    sys.exit(main())
