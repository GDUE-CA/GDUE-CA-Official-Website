"""多用户组三态合并真值表：allow > readonly > deny（P2-4 验收）。"""
from app.core.permissions import PERMISSION_MODULES, has_permission, merge_group_permissions

MODULE = PERMISSION_MODULES[0]


def test_merge_allow_beats_deny():
    merged = merge_group_permissions([{MODULE: ["view", "manage"]}, {MODULE: []}])
    assert merged[MODULE] == ["view", "manage"]
    assert has_permission("member", None, MODULE, "manage", group_perms=[{MODULE: ["view", "manage"]}, {MODULE: []}])


def test_merge_readonly_beats_deny_and_never_becomes_manage():
    groups = [{MODULE: ["view"]}, {MODULE: []}]
    merged = merge_group_permissions(groups)
    assert merged[MODULE] == ["view"]
    assert has_permission("member", None, MODULE, "view", group_perms=groups)
    assert not has_permission("member", None, MODULE, "manage", group_perms=groups)


def test_merge_all_deny_is_deny():
    groups = [{MODULE: []}, {MODULE: []}, None]
    assert merge_group_permissions(groups)[MODULE] == []
    assert not has_permission("member", None, MODULE, "view", group_perms=groups)


def test_merge_allow_beats_readonly():
    groups = [{MODULE: ["view"]}, {MODULE: ["view", "manage"]}]
    assert merge_group_permissions(groups)[MODULE] == ["view", "manage"]


def test_merge_ignores_unknown_modules_and_bad_shapes():
    merged = merge_group_permissions([{"not_a_module": ["manage"]}, "bad"])
    assert all(v == [] for v in merged.values())
