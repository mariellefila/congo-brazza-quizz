export function getShareOrigin() {
  try {
    const configured = window.CBQ_SHARE_ORIGIN || (window.location.origin === "https://www.congobrazza-quiz.com" ? "https://share-dev.congobrazza-quiz.com" : null);
    const url = new URL(configured);
    return url.protocol === 'https:' && url.origin === configured ? url.origin : null;
  } catch {
    return null;
  }
}
