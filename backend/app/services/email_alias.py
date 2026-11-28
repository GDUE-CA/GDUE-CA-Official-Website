"""邮箱派生工具：仅用于注册/找回流程的内部哈希与占位地址判断。"""
import hashlib


def email_hash(email: str) -> str:
    return hashlib.sha256(email.strip().lower().encode("utf-8")).hexdigest()


def is_placeholder_email(email: str) -> bool:
    """注册时未提供邮箱生成的占位地址，不视为绑定邮箱。"""
    return email.strip().lower().endswith("@users.placeholder")
