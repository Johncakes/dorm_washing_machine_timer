import type { Metadata } from "next";
import { ErrorLogPage } from "@/components/admin/ErrorLogPage";

export const metadata: Metadata = {
  title: "오류 기록 · 경기푸른미래관 세탁 모니터링",
  robots: { index: false, follow: false },
};

export default function Page() {
  return <ErrorLogPage />;
}
