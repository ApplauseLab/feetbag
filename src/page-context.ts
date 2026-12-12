import type { FeedbackPageContext, FeedbackReportPayload } from "./types.js";

export function inferEnvironment() {
  const host = window.location.hostname;
  if (host.includes("localhost") || host.includes("127.0.0.1")) return "local";
  if (host.includes("staging")) return "staging";
  return "production";
}

export function browserMetadata(): FeedbackReportPayload["browser"] {
  return {
    userAgent: navigator.userAgent,
    language: navigator.language,
    viewport: { width: window.innerWidth, height: window.innerHeight },
    screen: { width: window.screen.width, height: window.screen.height },
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}

export function pageContext(): FeedbackPageContext {
  return {
    title: document.title,
    origin: window.location.origin,
    route: `${window.location.pathname}${window.location.search}${window.location.hash}` || "/",
    pathname: window.location.pathname || "/",
    search: window.location.search,
    hash: window.location.hash,
    referrer: document.referrer,
  };
}

export function samePage(a: FeedbackPageContext, b: FeedbackPageContext) {
  return a.origin === b.origin && a.route === b.route;
}
