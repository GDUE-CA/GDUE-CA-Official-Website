"""兼容 shim：实现已迁移到 app.integrations.ip_location。

使用 sys.modules 别名而非符号转发，确保模块级单例/计数器只有一份。
"""
import sys as _sys

from app.integrations import ip_location as _impl

_sys.modules[__name__] = _impl
