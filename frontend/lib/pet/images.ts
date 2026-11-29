/**
 * 桌上对话卡的图片附件。
 *
 * 规则照 Coopanion：只缩不放，长边最多 2048；超过 6MB 再压成 JPEG；
 * 一个输入卡最多 4 张。输出 base64，随后按 OpenAI-compatible 的
 * `image_url` data URL 交给后端。
 */

export const IMAGE_MIMES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
export const IMAGE_EDGE = 2048;
export const IMAGE_BYTES = 6 * 1024 * 1024;
export const BOX_IMAGES = 4;
/** 完整对话页按 Coopanion：一次最多 8 张。 */
export const CHAT_IMAGES = 8;

export type PetImageAttachment = {
  name: string;
  mime: string;
  base64: string;
  bytes: number;
  width: number;
  height: number;
};

export class PetImageError extends Error {
  code: "unreadable" | "too-large" | "too-many";

  constructor(code: PetImageError["code"]) {
    super(code);
    this.name = "PetImageError";
    this.code = code;
  }
}

function base64Of(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new PetImageError("unreadable"));
    reader.onload = () => {
      const url = String(reader.result);
      resolve(url.slice(url.indexOf(",") + 1));
    };
    reader.readAsDataURL(blob);
  });
}

export async function fitImage(file: File): Promise<PetImageAttachment> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new PetImageError("unreadable");
  }
  try {
    const name = file.name || "image";
    const scale = Math.min(1, IMAGE_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    if (scale === 1 && file.size <= IMAGE_BYTES) {
      return {
        name,
        mime: file.type,
        base64: await base64Of(file),
        bytes: file.size,
        width,
        height,
      };
    }

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new PetImageError("unreadable");
    ctx.drawImage(bitmap, 0, 0, width, height);
    const encode = (mime: string, quality?: number) => new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, mime, quality);
    });

    let mime = file.type === "image/gif" ? "image/png" : file.type;
    let blob = await encode(mime);
    if (blob && blob.size > IMAGE_BYTES && mime !== "image/jpeg") {
      mime = "image/jpeg";
      blob = await encode(mime, 0.85);
    }
    if (!blob) throw new PetImageError("unreadable");
    if (blob.size > IMAGE_BYTES) throw new PetImageError("too-large");
    return {
      name,
      mime,
      base64: await base64Of(blob),
      bytes: blob.size,
      width,
      height,
    };
  } finally {
    bitmap.close();
  }
}
