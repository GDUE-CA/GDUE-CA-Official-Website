"""对外稳定账号 ID（UID）生成器。

用途：SSO / OIDC 绑定等外部系统识别账号。
- 与 username 解耦：SSO 首次登录可能生成混乱的用户名，不能再作为稳定键；
- 创建后永不修改，不随用户名、邮箱、昵称变化；
- 非连续、不可枚举，避免泄露注册量或按 ID 遍历账号。

格式：9 位纯数字，首位 1–9（不允许前导零），如 `482913675`。
与 QQ / 米哈游 UID 的直觉一致：可口头转述、无大小写歧义、可直接复制粘贴。
随机分配而非自增，避免暴露用户规模。
"""
from __future__ import annotations

import secrets

UID_LENGTH = 9
UID_MIN = 10 ** (UID_LENGTH - 1)   # 100000000
UID_MAX = 10 ** UID_LENGTH - 1     # 999999999


def generate_uid() -> str:
    """生成一个 9 位纯数字 UID（100000000–999999999，均匀随机）。"""
    return str(secrets.randbelow(UID_MAX - UID_MIN + 1) + UID_MIN)
