export type TikTokChannel = "tiktok" | "tiktok2";

export function parseTikTokChannel(value: string | null | undefined): TikTokChannel {
  return value === "tiktok2" || value === "2" ? "tiktok2" : "tiktok";
}

export function tiktokConfig(channel: TikTokChannel = "tiktok") {
  const prefix = channel === "tiktok2" ? "TTS2" : "TTS";
  const region = (
    process.env[`${prefix}_REGION`] ||
    process.env.TTS_REGION ||
    "US"
  ).toUpperCase();
  return {
    channel,
    appKey: process.env[`${prefix}_APP_KEY`] || "",
    appSecret: process.env[`${prefix}_APP_SECRET`] || "",
    serviceId: process.env[`${prefix}_SERVICE_ID`] || "",
    region,
    amountField: process.env.AMOUNT_FIELD || "sub_total",
    api: "https://open-api.tiktokglobalshop.com",
    authHost: "https://auth.tiktok-shops.com",
    authorize:
      region === "US"
        ? "https://services.us.tiktokshop.com/open/authorize"
        : "https://services.tiktokshop.com/open/authorize",
  };
}

export function tiktokConfigured(channel: TikTokChannel = "tiktok") {
  const cfg = tiktokConfig(channel);
  return Boolean(cfg.appKey && cfg.appSecret && cfg.serviceId);
}
