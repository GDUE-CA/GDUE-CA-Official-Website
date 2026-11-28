"""博客内容领域服务：Markdown 渲染消毒、定时发布、标签加载与状态校验。

纯业务逻辑，不依赖 FastAPI 路由层；仅以 HTTPException 表达 400/404 语义，
便于后续替换为领域异常而不影响调用方签名。
"""
from datetime import datetime, timezone

import nh3
from fastapi import HTTPException
from markdown_it import MarkdownIt
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import BlogPost, BlogPostStatus, BlogTag

# Markdown → HTML（commonmark + GFM 表格/删除线），原始 HTML 经 nh3 消毒后再输出
_md = MarkdownIt().enable(["table", "strikethrough"])

# nh3 白名单：博客渲染所需的安全标签 / 属性（其余一律剔除）
_NH3_TAGS = {
    "a", "abbr", "b", "blockquote", "br", "caption", "code", "del", "div",
    "em", "figcaption", "figure", "h1", "h2", "h3", "h4", "h5", "h6", "hr",
    "i", "img", "ins", "kbd", "li", "mark", "ol", "p", "pre", "q", "s",
    "span", "strong", "sub", "sup", "table", "tbody", "td", "th", "thead",
    "tr", "u", "ul",
}
_NH3_ATTRS = {
    "a": {"href", "title", "target"},
    "abbr": {"title"},
    "code": {"class"},
    "div": {"class"},
    "img": {"src", "alt", "title", "width", "height", "loading"},
    "pre": {"class"},
    "span": {"class"},
    "td": {"align"},
    "th": {"align"},
}


def render_html(md_text: str) -> str:
    """Markdown 渲染 + nh3 消毒（仅允许安全标签/属性，剔除脚本与事件属性）。"""
    return nh3.clean(
        _md.render(md_text),
        tags=_NH3_TAGS,
        attributes=_NH3_ATTRS,
        url_schemes={"http", "https", "mailto"},
    )


def naive_utc_now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


async def auto_publish_scheduled(db: AsyncSession) -> None:
    """惰性定时发布：scheduled_at ≤ now 的定时文章转为已发布。

    在公开/管理列表与详情读取时调用，到点后首次访问即生效，无需后台进程。
    """
    now = naive_utc_now()
    rows = (await db.execute(
        select(BlogPost).where(
            BlogPost.status == BlogPostStatus.SCHEDULED,
            BlogPost.scheduled_at.is_not(None),
            BlogPost.scheduled_at <= now,
        )
    )).scalars().all()
    if not rows:
        return
    for p in rows:
        p.status = BlogPostStatus.PUBLISHED
        p.published_at = now
    await db.commit()


async def load_tags_or_400(db: AsyncSession, tag_ids: list[int]) -> list[BlogTag]:
    """按 ID 集合加载标签，不存在时 400。"""
    if not tag_ids:
        return []
    tags = (await db.execute(
        select(BlogTag).where(BlogTag.id.in_(tag_ids))
    )).scalars().all()
    if len(tags) != len(set(tag_ids)):
        raise HTTPException(status_code=400, detail="包含不存在的标签")
    return list(tags)


def check_status_transition(new_status: str, scheduled_at: datetime | None) -> BlogPostStatus:
    """发布/定时状态校验：定时发布必须提供晚于当前的时间。"""
    st = BlogPostStatus(new_status)
    if st == BlogPostStatus.SCHEDULED:
        if scheduled_at is None:
            raise HTTPException(status_code=400, detail="定时发布必须填写定时发布时间")
        if scheduled_at <= naive_utc_now():
            raise HTTPException(status_code=400, detail="定时发布时间必须晚于当前时间")
    return st


async def ensure_slug_unique(db: AsyncSession, slug: str, exclude_id: int | None = None) -> None:
    stmt = select(BlogPost).where(BlogPost.slug == slug)
    if exclude_id is not None:
        stmt = stmt.where(BlogPost.id != exclude_id)
    exists = (await db.execute(stmt)).scalar_one_or_none()
    if exists:
        raise HTTPException(status_code=400, detail="slug 已被其他文章使用")


async def published_post_by_slug_or_404(db: AsyncSession, slug: str) -> BlogPost:
    """按 slug 取已发布文章；草稿/归档一律 404（不暴露存在性）。"""
    await auto_publish_scheduled(db)
    p = (await db.execute(
        select(BlogPost).where(BlogPost.slug == slug)
    )).scalar_one_or_none()
    if not p or p.status != BlogPostStatus.PUBLISHED:
        raise HTTPException(status_code=404, detail="文章不存在")
    return p


def metric_out(p: BlogPost) -> dict:
    """统一返回 4 项计数（避免重复 model_dump）。"""
    return {
        "like_count": p.like_count or 0,
        "comment_count": p.comment_count or 0,
        "share_count": p.share_count or 0,
        "favourite_count": p.favourite_count or 0,
    }
