import Link from 'next/link';

export function Brand({ href = '/' }: { href?: string }) {
  return (
    <Link href={href} className="brand" aria-label="MIDAS Technologies — inicio">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/icon-192.png" alt="" width={38} height={38} />
      <span className="brand-text">
        <span className="brand-title">MIDAS</span>
        <span className="brand-sub">TECHNOLOGIES</span>
      </span>
    </Link>
  );
}
