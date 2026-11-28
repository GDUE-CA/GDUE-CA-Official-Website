"""学号规则单测：纯函数，不建库、不启 TestClient。

tests/conftest.py 的 TestClient 目前与 starlette 签名不匹配（没有 client= 参数），
本文件刻意不依赖任何 fixture，保证在测试基础设施修好之前也能独立跑通。

运行：cd backend && python -m pytest tests/test_student_id.py -q
"""
import pytest

from datetime import date

from app.utils.student_id import (
    DEPARTMENTS,
    FORMS,
    LEVELS,
    W_LIKELY_GRADUATED,
    W_NON_FULLTIME,
    W_UNKNOWN_DEPARTMENT,
    W_UNKNOWN_FORM,
    W_UNKNOWN_LEVEL,
    StudentIdError,
    check,
    coerce,
    cohort_year_range,
    describe,
    normalize,
    parse,
)

REF = date(2026, 11, 27)  # 固定基准日，避免测试随系统时间漂移

VALID_CASES = [
    # (输入, 期望年份, 期望提示码集合)
    ("25551202001", 2025, set()),                                   # 25 音乐（普高全日制本科）
    ("25551117005", 2025, set()),                                   # 25 计算机
    ("24551202189", 2024, set()),                                   # 24 音乐
    ("23550420058", 2023, set()),                                   # 23 商务英语
    ("2555 1202024", 2025, set()),                                  # 空格规整
    ("2555-1202060", 2025, set()),                                  # 连字符规整
    ("２５５５１２０２００１", 2025, set()),                             # 全角数字规整
    (25551202002.0, 2025, set()),                                   # Excel 数字型
    ("22550423004", 2022, {W_LIKELY_GRADUATED}),                     # 22 级：满 4 年，疑似毕业
    ("25511202001", 2025, {W_NON_FULLTIME}),                        # 形式 1 成人脱产
    ("25559902001", 2025, {W_UNKNOWN_DEPARTMENT}),                   # 系别 99 不在附表
    ("25751202001", 2025, {W_UNKNOWN_LEVEL}),                        # 层次 7 未定义
    ("25591202001", 2025, {W_UNKNOWN_FORM}),                         # 形式 9 未定义
    ("18551202001", 2018, {W_LIKELY_GRADUATED}),                     # 窗口下边界，可通过但提示
]

INVALID_CASES = [
    # (输入, 期望错误码)
    ("", "empty"),
    (None, "empty"),
    ("2555120200", "bad_length"),      # 10 位（接龙里常见抄错）
    ("255512020601", "bad_length"),    # 12 位
    ("2555120206A", "not_digits"),
    ("abc", "not_digits"),             # 旧实现 int() 会 500，这里必须安全返回
    ("99551202060", "bad_year"),       # 2099
    ("27551202001", "bad_year"),       # 未来年份
    ("17551202001", "bad_year"),       # 2017：超出 8 年窗口
]


@pytest.mark.parametrize("raw,year,warns", VALID_CASES)
def test_valid_cases(raw, year, warns):
    result = check(raw, today=REF)
    assert result.ok, result.message
    assert result.student is not None
    assert result.student.year == year
    assert {w.code for w in result.warnings} == warns


@pytest.mark.parametrize("raw,code", INVALID_CASES)
def test_invalid_cases(raw, code):
    result = check(raw, today=REF)
    assert not result.ok
    assert result.code == code
    assert result.student is None


@pytest.mark.parametrize("raw", ["abc", "", None, "0", "2" * 40, -1, 3.14, object()])
def test_check_never_raises(raw):
    """任何脏输入都只能返回结论，不能抛异常。"""
    assert check(raw, today=REF).ok is False


def test_segments_and_names():
    sid = parse("25551117001", today=REF)
    assert sid.value == "25551117001"
    assert sid.level == "5" and sid.level_name == "本科"
    assert sid.form == "5" and sid.form_name == "普高全日制本科"
    assert sid.department == "11" and sid.department_name == "计算机科学系"
    assert sid.serial == "17001"


def test_normalize_idempotent():
    assert normalize("2555-120 2060") == "25551202060"
    assert normalize(normalize("２５５５１２０２００１")) == "25551202001"
    assert normalize(None) == ""
    assert normalize(True) == ""  # bool 不能变成 "1"


def test_year_bounds_follow_server_date():
    assert cohort_year_range(REF) == (2018, 2026)
    assert cohort_year_range(date(2030, 3, 1)) == (2022, 2030)
    # 下限不低于 2010（2013 版附表只覆盖到 2010 起的编码）
    assert cohort_year_range(date(2015, 9, 1)) == (2010, 2015)


def test_parse_raises_domain_error_not_valueerror_only():
    with pytest.raises(StudentIdError) as exc:
        parse("17551202001", today=REF)
    assert exc.value.code == "bad_year"
    assert "2018–2026" in exc.value.message
    assert exc.value.hint  # 年份越界才带人工录入提示


def test_coerce_normalizes_and_rejects():
    assert coerce("２５５５１２０２００１") == "25551202001"
    with pytest.raises(ValueError, match="11 位"):
        coerce("2555120200")
    with pytest.raises(ValueError, match="11 位"):
        coerce("")


def test_reference_tables_shape():
    assert set(LEVELS) == {"5", "6"}
    assert set(FORMS) == {"1", "2", "5", "6"}
    assert DEPARTMENTS["11"] == "计算机科学系"


def test_describe_is_readable():
    line = describe(check("25551117001", today=REF))
    assert "2025级" in line and "计算机科学系" in line
    assert describe(check("abc", today=REF)).startswith("拒绝")
