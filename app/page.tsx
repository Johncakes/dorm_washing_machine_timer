import { Analytics } from "@/components/Analytics";
import { LaundryDashboard } from "@/components/LaundryDashboard";
import { publicUrl } from "@/lib/server/site";

// Read at build time: the page is prerendered, so the Docker build passes it in.
const UMAMI_WEBSITE_ID = process.env.UMAMI_WEBSITE_ID?.trim();

/** The dashboard. Usage is counted here only, so time spent on /admin isn't. */
export default function Page() {
  return (
    <>
      <LaundryDashboard />
      {UMAMI_WEBSITE_ID && <Analytics websiteId={UMAMI_WEBSITE_ID} domain={publicUrl()?.hostname} />}
    </>
  );
}
