#!/usr/bin/env bash
# 健康检查：经 Nginx 探测后端深度健康端点（含 DB/磁盘/可选 Redis）与前端首页
set -euo pipefail
python - <<'PY'
import sys, urllib.request
for url in ("http://127.0.0.1:8080/api/health/deep", "http://127.0.0.1:8080/zh-cn"):
    try:
        req = urllib.request.Request(url, headers={"X-Health-Check": "1"})
        with urllib.request.urlopen(req, timeout=4) as r:
            if r.status >= 400:
                sys.exit(f"{url} -> {r.status}")
    except Exception as e:
        sys.exit(f"{url} -> {e}")
PY
