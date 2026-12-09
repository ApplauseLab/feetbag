import type { FeedbackExportSnapshot } from "./package";

export function feedbackNaming({ payload }: FeedbackExportSnapshot) {
  const domain = new URL(payload.url).hostname;
  const datetime = new Date(payload.createdAt).toISOString().replace(/\.\d{3}Z$/, "Z");
  return {
    title: `Feetbag - ${domain} - ${datetime.replace("T", " ").replace("Z", " UTC")}`,
    filename: `feetbag-${domain.replace(/[^a-z0-9.-]/gi, "-")}-${datetime.replace(/:/g, "-")}.zip`,
  };
}
