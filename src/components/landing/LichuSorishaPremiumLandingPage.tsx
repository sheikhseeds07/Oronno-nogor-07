import { useEffect } from "react";
import { PureHeartHoneyLandingPage } from "@/components/landing/PureHeartHoneyLandingPage";

const premiumHeadlineCss = `
.ph[data-lichu-premium="true"] .ph-mark { max-width: 680px; padding: 12px 8px 8px; }
.ph[data-lichu-premium="true"] .ph-mark h1 {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1px;
  font-size: clamp(25px, 6.7vw, 43px);
  line-height: 1.28;
  letter-spacing: -.035em;
  font-weight: 800;
  color: #173d1e;
}
.ph[data-lichu-premium="true"] .ph-mark .ph-line {
  display: block;
  white-space: normal;
  text-wrap: balance;
}
.ph[data-lichu-premium="true"] .ph-mark .ph-hl::before { display: none; }
.ph[data-lichu-premium="true"] .ph-mark .ph-line2 {
  margin-top: 0 !important;
  color: #173d1e !important;
}
.ph[data-lichu-premium="true"] .ph-mark .ph-line2::before {
  content: "+";
  display: block;
  margin: 2px auto 0;
  color: #718574;
  font-family: "Anek Bangla", sans-serif;
  font-size: .62em;
  font-weight: 500;
  line-height: 1.1;
}
.ph[data-lichu-premium="true"] .ph-mark > div { display: none; }
.ph[data-lichu-premium="true"] .ph-mark::after {
  content: "মাত্র ৯৯৯ টাকা";
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin: 18px auto 2px;
  padding: 11px 30px 12px;
  border: 1px solid rgba(255,255,255,.72);
  border-radius: 16px;
  background: #173d1e;
  color: #fff;
  box-shadow: 0 10px 26px rgba(23,61,30,.16), inset 0 1px 0 rgba(255,255,255,.12);
  font-family: "Baloo Da 2", "Anek Bangla", "Hind Siliguri", sans-serif;
  font-size: clamp(25px, 6.4vw, 36px);
  font-weight: 800;
  line-height: 1.35;
  letter-spacing: -.02em;
  white-space: nowrap;
}
.ph[data-lichu-premium="true"] .ph-mark + p { display: none; }
@media (max-width: 380px) {
  .ph[data-lichu-premium="true"] .ph-mark h1 { font-size: clamp(22px, 6.4vw, 26px); }
  .ph[data-lichu-premium="true"] .ph-mark::after { padding: 9px 24px 10px; font-size: 25px; }
}
@media (prefers-reduced-motion: reduce) {
  .ph[data-lichu-premium="true"] .ph-mark::after { animation: none; }
}
`;

export function LichuSorishaPremiumLandingPage({ slug }: { slug: string }) {
  useEffect(() => {
    const root = document.querySelector<HTMLElement>(".ph");
    if (!root) return;
    root.dataset.lichuPremium = "true";
    return () => { delete root.dataset.lichuPremium; };
  }, [slug]);

  return (
    <>
      <style>{premiumHeadlineCss}</style>
      <PureHeartHoneyLandingPage slug={slug} />
    </>
  );
}
