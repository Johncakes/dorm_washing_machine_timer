import type { Metadata } from "next";
import { THEME_BOOT_SCRIPT } from "@/lib/laundry/theme";
import { Providers } from "./providers";
import "./globals.css";

const TITLE = "경기푸른미래관 세탁 모니터링";
const DESCRIPTION = "세탁기·건조기 상태와 남은 시간";

/**
 * The public address link previews point at (og:image must be absolute): LAUNDRY_PUBLIC_URL,
 * else https:// plus the first LAUNDRY_ALLOWED_HOSTS name, else none.
 */
function publicUrl(): URL | undefined {
  const host = process.env.LAUNDRY_ALLOWED_HOSTS?.split(",")[0]?.trim();
  const value = process.env.LAUNDRY_PUBLIC_URL?.trim() || (host ? `https://${host}` : "");

  try {
    return value ? new URL(value) : undefined;
  } catch {
    return undefined;
  }
}

export const metadata: Metadata = {
  metadataBase: publicUrl(),
  title: TITLE,
  description: DESCRIPTION,
  // A square app/opengraph-image.png, so messengers show a small thumbnail rather than a big card.
  openGraph: { type: "website", siteName: TITLE, title: TITLE, description: DESCRIPTION, locale: "ko_KR" },
  twitter: { card: "summary" },
  // The name and full-screen launch when added to an iPhone home screen (needed for push there).
  appleWebApp: { capable: true, title: "세탁 모니터링", statusBarStyle: "default" },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    // The boot script sets data-theme before React hydrates, which React would otherwise flag.
    <html lang="ko" suppressHydrationWarning>
      <head>
        {/* Applies a saved light/dark choice before the page draws. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
