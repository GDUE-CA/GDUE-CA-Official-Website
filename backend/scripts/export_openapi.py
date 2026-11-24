#!/usr/bin/env python3
"""导出 OpenAPI schema 到 stdout，供前端 codegen 与 CI 契约检查使用。

用法：python scripts/export_openapi.py > ../backend/openapi.json
"""
import json
import sys

from app.main import app

json.dump(app.openapi(), sys.stdout, ensure_ascii=False, indent=2, sort_keys=True)
sys.stdout.write("\n")
