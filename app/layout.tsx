import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "경기푸른미래관 세탁 모니터링",
  description: "세탁기·건조기 상태와 남은 시간",
  icons: { icon: "/favicon.svg" },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
