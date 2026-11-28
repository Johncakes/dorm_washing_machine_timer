import type { MetadataRoute } from "next";

/**
 * Lets phones add the dashboard to the home screen. iPhones only deliver web
 * push notifications to a site opened from the home screen (iOS 16.4 or later),
 * and they need this manifest with `display: "standalone"` to allow that.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "경기푸른미래관 세탁 모니터링",
    short_name: "세탁 모니터링",
    description: "세탁기·건조기 상태와 남은 시간",
    start_url: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#ffffff",
    icons: [
      { src: "/apple-icon.png", sizes: "180x180", type: "image/png" },
      { src: "/icon.png", sizes: "64x64", type: "image/png" },
    ],
  };
}
