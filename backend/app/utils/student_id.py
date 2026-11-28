"""GDUE 学号规则：纯领域校验（无 HTTP、无文件 IO、无第三方依赖）。

结构 / Structure
    YY | 层次 | 形式 | XX | NNNNN      （共 11 位）
    YY    入学年份后两位，2000 + YY
    层次  培养层次码，5=本科 6=专科
    形式  学习形式码，1=成人脱产 2=成人业余 5=普高全日制本科 6=普高全日制专科
    XX    入学时系别号（2013 版《信息化应用系统信息编码管理规定》附表二）
    NNNNN 流水号

校验分层 / Layering
    硬校验（唯一会拒绝的两种情况，官方资料可支撑）
        1. 规整后必须是 11 位半角数字
        2. 入学年份落在 [max(MIN_COHORT_YEAR, 服务端今年 - COHORT_WINDOW_YEARS), 服务端今年]
    提示项（只告警、永不拒绝，供人工审核参考）
        unknown_level / unknown_form / non_fulltime / unknown_department / likely_graduated

    本模块不抛 HTTPException：HTTP 映射在 app/services/student_identity.py。
    年份上限以服务端时间为准，禁止信任浏览器时间。

输入规整 / Normalization
    全角数字 → 半角、去空白与常见分隔符、Excel 数字型（25551202002.0）→ 整数文本。
    单字段表单只要 11 位格式（Pydantic 用它做 422）；年份区间是业务策略，
    由 API / service 层按服务端时间判定。
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date

STUDENT_ID_LENGTH = 11

# 学号年份下限：早于 2010 的编码不在 2013 版附表覆盖范围内
MIN_COHORT_YEAR = 2010
# 在读回溯窗口：沿用既有业务口径（服务端今年 - 8 起）。改这里等于改注册门槛
COHORT_WINDOW_YEARS = 8
# 常规本科/专科修业年限：用于"疑似已毕业"提示
PROGRAMME_YEARS = 4

# 2013 版附表二 / official department codes (2013)
DEPARTMENTS: dict[str, str] = {
    "01": "教育系",
    "02": "政法系",
    "03": "中文系",
    "04": "外语系",
    "05": "数学系",
    "06": "物理系",
    "07": "化学系",
    "08": "生物系",
    "09": "体育系",
    "10": "美术系",
    "11": "计算机科学系",
    "12": "音乐系",
    "13": "思想政治理论教学部",
}

LEVELS: dict[str, str] = {"5": "本科", "6": "专科"}
FORMS: dict[str, str] = {
    "1": "成人脱产",
    "2": "成人业余",
    "5": "普高全日制本科",
    "6": "普高全日制专科",
}

# 错误码 / error codes（硬校验失败）
E_EMPTY = "empty"
E_NOT_DIGITS = "not_digits"
E_BAD_LENGTH = "bad_length"
E_BAD_YEAR = "bad_year"

# 提示码 / warning codes（永不拒绝）
W_UNKNOWN_LEVEL = "unknown_level"
W_UNKNOWN_FORM = "unknown_form"
W_NON_FULLTIME = "non_fulltime"
W_UNKNOWN_DEPARTMENT = "unknown_department"
W_LIKELY_GRADUATED = "likely_graduated"

# 学号年份越界时的统一提示（与旧接口文案保持一致，前端按 detail 直出）
YEAR_HINT = "如确属特殊情况，请联系管理员人工录入"

_FULLWIDTH_DIGITS = str.maketrans("０１２３４５６７８９", "0123456789")
_SEPARATORS = re.compile(r"[\s\-_'’]")


class StudentIdError(ValueError):
    """硬校验失败（领域异常，不是 HTTP 异常）。"""

    def __init__(self, code: str, message: str, hint: str | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.hint = hint


@dataclass(frozen=True)
class StudentId:
    """拆段结果 / parsed segments."""

    raw: object          # 原始输入
    value: str           # 规整后的 11 位
    year: int            # 四位入学年份
    level: str           # 培养层次码
    form: str            # 学习形式码
    department: str      # 系别号
    serial: str          # 后五位流水

    @property
    def level_name(self) -> str:
        return LEVELS.get(self.level, "未知识别")

    @property
    def form_name(self) -> str:
        return FORMS.get(self.form, "未知形式")

    @property
    def department_name(self) -> str | None:
        """入学时所在系；转专业后可能与现属学院不符。"""
        return DEPARTMENTS.get(self.department)


@dataclass(frozen=True)
class StudentIdIssue:
    """一条提示 / one advisory warning."""

    code: str
    message: str


@dataclass(frozen=True)
class StudentIdCheck:
    """校验结论 / validation outcome."""

    ok: bool
    code: str
    message: str
    student: StudentId | None = None
    hint: str | None = None
    warnings: tuple[StudentIdIssue, ...] = field(default_factory=tuple)

    def as_dict(self) -> dict:
        sid = self.student
        return {
            "ok": self.ok,
            "code": self.code,
            "message": self.message,
            "hint": self.hint,
            "value": sid.value if sid else None,
            "year": sid.year if sid else None,
            "level": sid.level if sid else None,
            "level_name": sid.level_name if sid else None,
            "form": sid.form if sid else None,
            "form_name": sid.form_name if sid else None,
            "department": sid.department if sid else None,
            "department_name": sid.department_name if sid else None,
            "serial": sid.serial if sid else None,
            "warnings": [{"code": w.code, "message": w.message} for w in self.warnings],
        }


def normalize(raw: object) -> str:
    """规整输入：全角→半角、去分隔符、Excel 数字型转文本。

    不做长度/字符集判断，由 parse / coerce 决定是否可用。
    """
    if raw is None or isinstance(raw, bool):
        return ""
    if isinstance(raw, float):
        # Excel 会把 25551202002 读成 25551202002.0；带小数则原样保留交给后续拒绝
        raw = int(raw) if raw.is_integer() else raw
    s = str(raw).strip().translate(_FULLWIDTH_DIGITS)
    return _SEPARATORS.sub("", s)


def cohort_year_range(today: date | None = None) -> tuple[int, int]:
    """允许的入学年份区间（闭区间）；以服务端日期为准。"""
    ref = today or date.today()
    return max(MIN_COHORT_YEAR, ref.year - COHORT_WINDOW_YEARS), ref.year


def parse(raw: object, *, today: date | None = None) -> StudentId:
    """硬校验并拆段；失败抛 StudentIdError。"""
    s = normalize(raw)
    if not s:
        raise StudentIdError(E_EMPTY, "学号为空")
    if not s.isdigit():
        raise StudentIdError(E_NOT_DIGITS, "学号必须是 11 位纯数字")
    if len(s) != STUDENT_ID_LENGTH:
        raise StudentIdError(E_BAD_LENGTH, f"学号必须是 11 位纯数字（当前 {len(s)} 位）")

    lower, upper = cohort_year_range(today)
    year = 2000 + int(s[:2])
    if year < lower or year > upper:
        raise StudentIdError(
            E_BAD_YEAR,
            f"学号年份 {year} 不在允许范围（{lower}–{upper}）",
            YEAR_HINT,
        )
    return StudentId(
        raw=raw,
        value=s,
        year=year,
        level=s[2],
        form=s[3],
        department=s[4:6],
        serial=s[6:],
    )


def check(raw: object, *, today: date | None = None) -> StudentIdCheck:
    """硬校验 + 生成提示；任何输入都返回结论，绝不抛异常。"""
    try:
        sid = parse(raw, today=today)
    except StudentIdError as exc:
        return StudentIdCheck(ok=False, code=exc.code, message=exc.message, hint=exc.hint)

    ref = today or date.today()
    warnings: list[StudentIdIssue] = []

    if sid.level not in LEVELS:
        warnings.append(StudentIdIssue(W_UNKNOWN_LEVEL, f"培养层次码 {sid.level} 不是 5/6"))
    if sid.form not in FORMS:
        warnings.append(StudentIdIssue(W_UNKNOWN_FORM, f"学习形式码 {sid.form} 不在已知取值"))
    elif sid.form != "5":
        # 成人 / 专科学生的前四位不是 55，批量导入时值得单独看一眼，但不该拒绝
        warnings.append(StudentIdIssue(W_NON_FULLTIME, f"非普高全日制（{sid.form_name}）"))
    if sid.department not in DEPARTMENTS:
        warnings.append(StudentIdIssue(W_UNKNOWN_DEPARTMENT, f"系别号 {sid.department} 不在 2013 版附表"))
    if ref.year - sid.year >= PROGRAMME_YEARS:
        warnings.append(
            StudentIdIssue(W_LIKELY_GRADUATED, f"{sid.year} 级已满 {PROGRAMME_YEARS} 年，可能已毕业")
        )
    return StudentIdCheck(ok=True, code="ok", message="通过", student=sid, warnings=tuple(warnings))


def coerce(raw: object) -> str:
    """Pydantic 字段级校验：只做规整 + 11 位数字，返回规整值。

    年份区间依赖服务端时间，属于业务策略，不在这里判定（见 services/student_identity）。
    """
    s = normalize(raw)
    if not s.isdigit() or len(s) != STUDENT_ID_LENGTH:
        raise ValueError("学号必须是 11 位纯数字")
    return s


def describe(result: StudentIdCheck) -> str:
    """一行人类可读摘要 / one-line summary."""
    if not result.ok:
        return f"拒绝（{result.code}）：{result.message}"
    sid = result.student
    assert sid is not None
    line = (
        f"{sid.value}  {sid.year}级  {sid.level_name}  {sid.form_name}  "
        f"{sid.department}({sid.department_name or '未知'})  流水{sid.serial}"
    )
    if result.warnings:
        line += "  ⚠ " + "；".join(w.message for w in result.warnings)
    return line
