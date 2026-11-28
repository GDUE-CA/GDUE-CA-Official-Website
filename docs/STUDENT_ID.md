# 学号规则与校验 / Student ID rules

本文是学号规则的唯一说明；代码实现见 `backend/app/utils/student_id.py`（纯校验）与
`backend/app/services/student_identity.py`（HTTP 映射）。桌面版「广二师学号校验器」的规则已全部迁移到
这两个模块，不再保留两份实现。

## 结构

```
YY | 层次 | 形式 | XX | NNNNN     共 11 位
```

| 段 | 位数 | 含义 | 依据 |
| --- | --- | --- | --- |
| YY | 2 | 入学年份后两位，`2000 + YY` | 校方学号编码规则 |
| 层次 | 1 | `5` 本科 / `6` 专科 | 同上 |
| 形式 | 1 | `1` 成人脱产、`2` 成人业余、`5` 普高全日制本科、`6` 普高全日制专科 | 同上 |
| XX | 2 | 入学时系别号 | 2013 版《信息化应用系统信息编码管理规定》附表二 |
| NNNNN | 5 | 流水号 | 同上 |

系别号表（`DEPARTMENTS`）：01 教育、02 政法、03 中文、04 外语、05 数学、06 物理、07 化学、
08 生物、09 体育、10 美术、11 计算机科学、12 音乐、13 思想政治理论教学部。

> 系别号记录的是**入学时**所在系；转专业后可能与现属学院不一致，只作提示，不作拒绝理由。

## 硬校验与提示

**硬校验（会拒绝）——只做官方资料能支撑的两条：**

1. 规整后必须是 11 位半角数字（全角数字、空白、`-`/`_`/`'`/`’` 会被规整掉，Excel 数字型会被还原）。
2. 入学年份落在 `[max(2010, 服务端今年 - 8), 服务端今年]`，以**服务端**日期为准。

**提示（永不拒绝，供人工审核参考）：**

| 提示码 | 触发条件 |
| --- | --- |
| `unknown_level` | 层次码不是 5/6 |
| `unknown_form` | 形式码不在已知取值 |
| `non_fulltime` | 形式码合法但不是 5（成人 / 专科） |
| `unknown_department` | 系别号不在 2013 版附表 |
| `likely_graduated` | 入学年份距今 ≥ 4 年（常规修业年限） |

参数集中在 `app/utils/student_id.py` 顶部：`COHORT_WINDOW_YEARS = 8`、`MIN_COHORT_YEAR = 2010`、
`PROGRAMME_YEARS = 4`。改窗口等于改注册门槛，需同步更新本文与前端文案。

## 分层

| 层 | 文件 | 职责 |
| --- | --- | --- |
| 纯校验 | `app/utils/student_id.py` | `normalize` / `parse` / `check` / `coerce`，零 HTTP 依赖，任何脏输入只返回结论 |
| HTTP 门面 | `app/services/student_identity.py` | `require_student_id` 失败抛 400 并给出可读原因；`inspect_student_id` 只查不抛 |
| 表单格式 | `app/schemas/{club_apply,school_verify}.py` | 字段校验用 `coerce`，只判 11 位格式（422） |
| 前端预校验 | `frontend/lib/studentId.ts` | `normalizeStudentId` / `isStudentIdFormat`，与后端同一口径 |

年份区间属于业务策略，因此不放进 Pydantic：schema 只保证"格式像学号"，年份由服务端按当天时间判定。

## 生效位置

- `POST /api/setting/school-verify`、`POST /api/club-apply`、访客版社团报名：格式 422 + 年份 400。
- `PATCH /api/auth/profile`（已验证用户自行改学号）：同样走 `require_student_id`。旧实现是
  `int(student_id[:2])`，遇到非数字会抛 `ValueError` 变成 500，已随迁移修掉。
- 批量名单检查：`python scripts/check_student_ids.py 名单.xlsx`（退出码 1 = 存在被拒学号）。

## 刻意不收紧的地方

以下几处仍使用宽松字段（`[A-Za-z0-9-]{1,32}` 或仅长度限制），**不要**顺手改成 11 位硬校验，
否则会拒掉管理员手工建档的非标准账号：

- `schemas/auth.py` 的 `AdminUserCreate` / `UserAdminUpdate` / `ManualReviewRequest`；
- `schemas/register.py` 的活动报名（允许外校 / 社会报名）；
- `schemas/realname.py` 的实名申请（历史档案里存在非 11 位编号）。

如需对这批数据做体检，用 `scripts/check_student_ids.py` 离线跑一遍，按提示人工处置。
