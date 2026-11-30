import Image from "next/image";
import Link from "next/link";

/**
 * The page title with the 경기도 symbol in front. The symbol is decorative; the title text names the site.
 * On narrow screens the symbol and title give way to the 경기푸른미래관 logo (official, from gbfh.co.kr),
 * and the title text stays for screen readers. The whole title links to the dashboard.
 */
export function Brand() {
  return (
    <h1 className="brand">
      <Link className="brand-link" href="/">
        <Image className="brand-mark" src="/gyeonggi-symbol.png" alt="" width={517} height={190} priority />
        <span className="brand-text">경기푸른미래관 세탁 모니터링</span>
        <Image className="brand-logo brand-logo-light" src="/gbfh-logo.png" alt="" width={203} height={57} priority />
        <Image className="brand-logo brand-logo-dark" src="/gbfh-logo-dark.png" alt="" width={203} height={57} priority />
      </Link>
    </h1>
  );
}
