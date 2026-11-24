import test from "node:test";
import assert from "node:assert/strict";

import {
  canAccess,
  isCsrfFailure,
  isSessionExpired,
  UNSAFE_METHODS,
} from "../lib/authFlow.ts";

test("权限守卫：super_admin 恒通过，只读不等于可管理", () => {
  const matrix = { users: ["view"], dashboard: ["view", "manage"] };
  assert.equal(canAccess(matrix, "users", "view", "member"), true);
  assert.equal(canAccess(matrix, "users", "manage", "member"), false);
  assert.equal(canAccess(matrix, "users", "manage", "super_admin"), true);
  assert.equal(canAccess(null, "users", "view", "member"), false);
});

test("CSRF 流程：仅 403 + 指定业务码触发令牌刷新", () => {
  assert.equal(isCsrfFailure(403, { code: 1008 }), true);
  assert.equal(isCsrfFailure(403, { code: "csrf_failed" }), true);
  assert.equal(isCsrfFailure(403, { code: 1003 }), false);
  assert.equal(isCsrfFailure(401, { code: 1008 }), false);
  assert.equal(isCsrfFailure(403, null), false);
});

test("登录态失效：401 与业务码 1002 均判定为过期", () => {
  assert.equal(isSessionExpired(401), true);
  assert.equal(isSessionExpired(200, { code: 1002 }), true);
  assert.equal(isSessionExpired(403, { code: 1003 }), false);
  assert.equal(isSessionExpired(200, null), false);
});

test("写请求方法集合覆盖 CSRF 保护范围", () => {
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    assert.equal(UNSAFE_METHODS.has(method), true);
  }
  assert.equal(UNSAFE_METHODS.has("GET"), false);
});
