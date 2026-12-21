"use client";

import { ErrorScreen } from "@/components/ErrorScreen";
import { THEME_BOOT_SCRIPT } from "@/lib/laundry/theme";
import "./globals.css";

/** Replaces the root layout when it fails, so it brings its own document, styles and theme. */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="ko" suppressHydrationWarning>
      <head>
        <title>경기푸른미래관 세탁 모니터링</title>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body>
        <ErrorScreen error={error} retry={retry} />
      </body>
    </html>
  );
}
