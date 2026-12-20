export function getWebhookUrls() {
  const list = (process.env.ZAPIER_WEBHOOK_URLS ?? '')
    .split(/[,\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
  const single = process.env.ZAPIER_WEBHOOK_URL?.trim();
  return [...new Set(list.length ? list : single ? [single] : [])];
}

export function isValidZapierWebhookUrl(value: string) {
  try {
    const url = new URL(value);
    return (
      url.origin === 'https://hooks.zapier.com' &&
      !url.username &&
      !url.password &&
      !url.hash &&
      /^\/hooks\/catch\/[^/]+\/[^/]+\/?$/.test(url.pathname)
    );
  } catch {
    return false;
  }
}
