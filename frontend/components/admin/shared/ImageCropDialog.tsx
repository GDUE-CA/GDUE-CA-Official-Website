"use client";

/**
 * ImageCropDialog —— 上传前的图片裁切（P3：首屏 / 封面图）
 *
 * 只做一件事：把选中的图片框进固定比例的画框里，允许拖动与缩放，
 * 确认后在浏览器端用 canvas 裁成目标尺寸再交给上传接口，
 * 避免一张 4000px 的原图直接铺到首屏上。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "@/i18n/provider";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export interface ImageCropDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  file: File | null;
  /** 目标比例，默认 16:9（首屏横幅） */
  aspect?: number;
  /** 输出长边像素，默认 1600 */
  outputLongEdge?: number;
  title?: React.ReactNode;
  /** 裁切完成，回调 JPEG Blob */
  onConfirm: (blob: Blob, file: File) => void | Promise<void>;
  busy?: boolean;
}

export function ImageCropDialog({
  open,
  onOpenChange,
  file,
  aspect = 16 / 9,
  outputLongEdge = 1600,
  title,
  onConfirm,
  busy = false,
}: ImageCropDialogProps) {
  const { t } = useI18n();
  const boxRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [box, setBox] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);

  /** 选中文件后生成本地预览地址 */
  useEffect(() => {
    if (!file) {
      setSrc(null);
      setNatural(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setSrc(url);
    setZoom(1);
    setOffset({ x: 0, y: 0 });
    return () => URL.revokeObjectURL(url);
  }, [file]);

  /** 量出画框尺寸（对话框打开 / 窗口缩放时） */
  useEffect(() => {
    if (!open) return;
    const el = boxRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      setBox({ w: rect.width, h: rect.height });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open]);

  const clamp = useCallback(
    (x: number, y: number, scale: number) => {
      if (!natural || box.w === 0) return { x, y };
      const dw = natural.w * scale;
      const dh = natural.h * scale;
      return {
        x: Math.min(0, Math.max(box.w - dw, x)),
        y: Math.min(0, Math.max(box.h - dh, y)),
      };
    },
    [natural, box.w, box.h]
  );

  /** 铺满画框的基准倍率（cover） */
  const baseScale =
    natural && box.w > 0 && box.h > 0
      ? Math.max(box.w / natural.w, box.h / natural.h)
      : 1;
  const scale = baseScale * zoom;

  /** 图片加载完成后居中 */
  function handleImgLoad() {
    const img = imgRef.current;
    if (!img) return;
    setNatural({ w: img.naturalWidth, h: img.naturalHeight });
  }

  useEffect(() => {
    if (!natural || box.w === 0) return;
    const s = Math.max(box.w / natural.w, box.h / natural.h) * zoom;
    setOffset({ x: (box.w - natural.w * s) / 2, y: (box.h - natural.h * s) / 2 });
    // 只在图片尺寸或画框尺寸变化时重新居中
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [natural, box.w, box.h]);

  function changeZoom(next: number) {
    setZoom(next);
    if (!natural || box.w === 0) return;
    const s = Math.max(box.w / natural.w, box.h / natural.h) * next;
    setOffset((prev) => clamp(prev.x, prev.y, s));
  }

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    dragRef.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y };
    setDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const d = dragRef.current;
    if (!d) return;
    setOffset(clamp(d.ox + (e.clientX - d.x), d.oy + (e.clientY - d.y), scale));
  }

  function onPointerUp() {
    dragRef.current = null;
    setDragging(false);
  }

  async function handleConfirm() {
    const img = imgRef.current;
    if (!img || !file || !natural || box.w === 0) return;
    const targetW = aspect >= 1 ? outputLongEdge : Math.round(outputLongEdge * aspect);
    const targetH = aspect >= 1 ? Math.round(outputLongEdge / aspect) : outputLongEdge;
    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.imageSmoothingQuality = "high";
    const sx = -offset.x / scale;
    const sy = -offset.y / scale;
    const sw = box.w / scale;
    const sh = box.h / scale;
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetW, targetH);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), "image/jpeg", 0.92)
    );
    if (!blob) return;
    await onConfirm(blob, file);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{title ?? t("admin.crop.title")}</DialogTitle>
          <DialogDescription>{t("admin.crop.hint")}</DialogDescription>
        </DialogHeader>

        <div
          ref={boxRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          className="relative w-full touch-none overflow-hidden rounded-lg border border-border bg-muted/40 select-none"
          style={{ aspectRatio: String(aspect), cursor: dragging ? "grabbing" : "grab" }}
        >
          {src && (
            <img
              ref={imgRef}
              src={src}
              alt=""
              draggable={false}
              onLoad={handleImgLoad}
              className="pointer-events-none absolute left-0 top-0 max-w-none"
              style={{
                width: natural ? natural.w * scale : undefined,
                height: natural ? natural.h * scale : undefined,
                transform: `translate(${offset.x}px, ${offset.y}px)`,
              }}
            />
          )}
        </div>

        <div className="flex items-center gap-3">
          <span className="shrink-0 text-xs text-muted-foreground">{t("admin.crop.zoom")}</span>
          <input
            type="range"
            min={1}
            max={3}
            step={0.01}
            value={zoom}
            onChange={(e) => changeZoom(Number(e.target.value))}
            className="h-1.5 w-full accent-sky-500"
            aria-label={t("admin.crop.zoom")}
          />
          <span className="w-10 shrink-0 text-right text-xs text-muted-foreground">
            {Math.round(zoom * 100)}%
          </span>
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            {t("common.cancel")}
          </Button>
          <Button
            onClick={() => {
              void handleConfirm();
            }}
            disabled={busy || !natural}
          >
            {busy ? t("common.saving") : t("admin.crop.apply")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
