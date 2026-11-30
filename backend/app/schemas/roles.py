"""角色 / 权限矩阵 Pydantic 模型（审计 P2-05：从 api/roles.py 迁入）。

校验依赖的常量与 `_check_matrix` 一并迁入，避免 schemas 反向依赖 router。
"""
from pydantic import BaseModel, Field, field_validator

from app.core.permissions import STORED_ACTIONS, PERMISSION_MODULES
from app.core.security import Role

# 内置角色保护规则：super_admin 仅查看；其余内置可编辑不可删除
BUILTIN_KEYS = {r.value for r in Role}
PROTECTED_BUILTIN = Role.SUPER_ADMIN.value


class RoleDefOut(BaseModel):
    role: str
    user_count: int
    # 默认权限矩阵摘要：module -> actions（super_admin 恒全模块 view+manage，由端点补齐）
    default_modules: dict[str, list[str]]


class CustomRoleOut(BaseModel):
    id: int
    name: str
    description: str | None = None
    permissions: dict[str, list[str]]
    user_count: int


class RolesOverviewOut(BaseModel):
    roles: list[RoleDefOut]
    modules: list[str]
    custom_roles: list[CustomRoleOut]


class OverrideUserOut(BaseModel):
    id: int
    username: str
    display_name: str | None = None
    role: str
    is_active: bool
    permission_overrides: dict[str, list[str]]

    model_config = {"from_attributes": True}


class CustomRoleUpsert(BaseModel):
    name: str = Field(min_length=1, max_length=64)
    description: str | None = Field(default=None, max_length=200)


class MatrixSavePayload(BaseModel):
    """三级矩阵批量保存：builtin = {role_key: {module: [actions]}}；
    custom = {role_id_str: {module: [actions]}}。super_admin 键拒绝。"""
    builtin: dict[str, dict[str, list[str]]] = Field(default_factory=dict)
    custom: dict[str, dict[str, list[str]]] = Field(default_factory=dict)

    @field_validator("builtin")
    @classmethod
    def _check_builtin(cls, v: dict) -> dict:
        for role_key, matrix in v.items():
            if role_key == PROTECTED_BUILTIN:
                raise ValueError("super_admin 角色仅查看，不可编辑")
            if role_key not in BUILTIN_KEYS:
                raise ValueError(f"未知内置角色：{role_key}")
            _check_matrix(matrix)
        return v

    @field_validator("custom")
    @classmethod
    def _check_custom(cls, v: dict) -> dict:
        for role_id_str, matrix in v.items():
            if not role_id_str.isdigit():
                raise ValueError(f"非法自定义角色 id：{role_id_str}")
            _check_matrix(matrix)
        return v


def _check_matrix(matrix: dict[str, list[str]]) -> None:
    """模块/动作白名单校验（field_validator 外复用）。

    动作集合除 view / manage / delete 外，还允许存储标记 `!delete`
    （表示「显式禁止删除」，供「能改不能删」这种组合表达）。
    """
    for module, actions in matrix.items():
        if module not in PERMISSION_MODULES:
            raise ValueError(f"未知权限模块：{module}")
        if not isinstance(actions, list) or any(a not in STORED_ACTIONS for a in actions):
            raise ValueError(f"非法动作集合：{module}")
