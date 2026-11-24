"""权限服务层：把核心判定与账号级覆盖组合成可直接返回前端的有效矩阵。

纯函数、无 session / Request 依赖；规则本身仍由 app.core.permissions 单一真值源提供。
"""
from __future__ import annotations

from app.core.permissions import (
    PERMISSION_MODULES,
    has_permission,
    merge_group_permissions,
    resolve_role_permissions,
)

__all__ = [
    "PERMISSION_MODULES",
    "has_permission",
    "merge_group_permissions",
    "effective_permission_matrix",
]


def effective_permission_matrix(
    role_value: str,
    *,
    builtin_perms: dict | None = None,
    custom_perms: dict | None = None,
    group_perms: list[dict | None] | None = None,
    overrides: dict | None = None,
) -> dict[str, list[str]] | None:
    """有效权限矩阵快照；super_admin 返回 None 表示恒全通过。

    覆盖顺序：角色/用户组默认 → 账号级 overrides（命中模块即完全替换）。
    """
    matrix = resolve_role_permissions(
        role_value,
        custom_perms=custom_perms,
        builtin_perms=builtin_perms,
        group_perms=group_perms,
    )
    if matrix is None or not overrides:
        return matrix
    for module, actions in overrides.items():
        if module in PERMISSION_MODULES:
            matrix[module] = sorted(set(actions)) if isinstance(actions, list) else []
    return matrix
