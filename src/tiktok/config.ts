export function tiktokConfig() {
  const region = (process.env.TTS_REGION || "US").toUpperCase();
  return {
    appKey: process.env.TTS_APP_KEY || "",
    appSecret: process.env.TTS_APP_SECRET || "",
    serviceId: process.env.TTS_SERVICE_ID || "",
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

export function tiktokConfigured() {
  const cfg = tiktokConfig();
  return Boolean(cfg.appKey && cfg.appSecret && cfg.serviceId);
}
