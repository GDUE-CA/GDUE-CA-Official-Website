"""领域服务层：可脱离 HTTP 单测的业务规则。

路由只负责 I/O 适配；这里显式接收 AsyncSession（如需查询），不依赖 Request/Response。
"""
