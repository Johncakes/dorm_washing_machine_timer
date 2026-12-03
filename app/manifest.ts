import type { MetadataRoute } from "next";

/**
 * Lets phones add the dashboard to the home screen as "세탁 모니터링". iPhones only
 * deliver web push to a site opened from the home screen (iOS 16.4 or later), and
 * they need this manifest with `display: "standalone"` to allow that. The icon
 * on iPhone comes from `app/apple-icon.png`; Android uses the ones listed here.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "경기푸른미래관 세탁 모니터링",
    short_name: "세탁 모니터링",
    description: "세탁기·건조기 상태와 남은 시간",
    lang: "ko",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#ffffff",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      { src: "/apple-icon.png", sizes: "180x180", type: "image/png" },
    ],
  };
}
