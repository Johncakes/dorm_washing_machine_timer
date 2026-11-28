import Image from "next/image";

/** The page title with the 경기도 symbol in front. The symbol is decorative; the title text names the site. */
export function Brand() {
  return (
    <h1 className="brand">
      <Image className="brand-mark" src="/gyeonggi-symbol.png" alt="" width={517} height={190} priority />
      <span className="brand-text">경기푸른미래관 세탁 모니터링</span>
    </h1>
  );
}
