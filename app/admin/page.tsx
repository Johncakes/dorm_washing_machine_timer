import type { Metadata } from "next";
import { AdminPage } from "@/components/admin/AdminPage";

export const metadata: Metadata = {
  title: "관리자 · 경기푸른미래관 세탁 모니터링",
  robots: { index: false, follow: false },
};

export default function Page() {
  return <AdminPage />;
}
