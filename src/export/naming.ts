import type { FeedbackExportSnapshot } from "./package.js";

export function feedbackNaming({ payload }: FeedbackExportSnapshot) {
  const domain = new URL(payload.url).hostname;
  const datetime = new Date(payload.createdAt).toISOString().replace(/\.\d{3}Z$/, "Z");
  return {
    title: `Feetbag - ${domain} - ${datetime.replace("T", " ").replace("Z", " UTC")}`,
    filename: `feetbag-${domain.replace(/[^a-z0-9.-]/gi, "-")}-${datetime.replace(/:/g, "-")}.zip`,
  };
}

const imageExtensions: Record<string, string> = { png: "png", jpeg: "jpg", jpg: "jpg", webp: "webp", gif: "gif", avif: "avif", bmp: "bmp" };

/** File extension for an image content type; untyped images keep the historical `png`. */
export function imageExtension(contentType: string | undefined) {
  const subtype = /^\s*image\/([^;+\s]+)/i.exec(contentType ?? "")?.[1]?.toLowerCase();
  if (!subtype) return "png";
  return imageExtensions[subtype] ?? (subtype.replace(/[^a-z0-9]+/g, "-").slice(0, 16).replace(/^-|-$/g, "") || "png");
}
