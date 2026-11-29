import { SafeImage } from "@/components/SafeImage";
import { useEffect, useState } from "react";

const POPUP_DURATION = 10000;

/**
 * Guarantee card + growing-instruction popup for landing page templates.
 *
 * Shows once per session per slug and closes automatically after 10 seconds.
 * The CTA delegates to the landing template's normal order action, then dismisses
 * the popup.
 *
 * Animations are intentionally calm (no opacity flicker / shimmer sweeps) so
 * the card never looks like it is flashing on mobile.
 */

export const GUARANTEE_POPUP_STYLE = `
@keyframes gpFade{from{opacity:0}to{opacity:1}}
@keyframes gpCard{0%{opacity:0;transform:scale(.92) translateY(12px)}100%{opacity:1;transform:scale(1) translateY(0)}}
@keyframes gpLogo{0%,100%{transform:translate3d(0,0,0)}50%{transform:translate3d(0,-4px,0)}}
@keyframes gpAura{0%,100%{transform:scale(.94)}50%{transform:scale(1.08)}}
.gp-popup{position:fixed;inset:0;z-index:1000;display:grid;place-items:center;padding:16px;animation:gpFade .26s ease-out}
.gp-backdrop{position:absolute;inset:0;background:rgba(2,18,12,.6);backdrop-filter:blur(5px);-webkit-backdrop-filter:blur(5px)}
.gp-card{position:relative;width:min(370px,92vw);aspect-ratio:1/1;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:26px 26px 22px;border-radius:28px;color:#fff;text-align:center;overflow:hidden;background:radial-gradient(circle at 50% 0%,#0a6b50 0%,#04352a 58%,#011c16 100%);box-shadow:0 38px 100px rgba(0,0,0,.6),inset 0 1px 0 rgba(255,255,255,.14);transform:translateZ(0);backface-visibility:hidden;animation:gpCard .5s cubic-bezier(.22,1,.36,1) both}
.gp-card::before{content:"";position:absolute;inset:0;border-radius:28px;padding:1.5px;background:linear-gradient(120deg,rgba(134,239,172,.7),rgba(253,230,138,.6),rgba(134,239,172,.7));-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask-composite:exclude;pointer-events:none}
.gp-card::after{content:"";position:absolute;width:260px;height:260px;top:-100px;right:-90px;border-radius:999px;background:radial-gradient(circle,rgba(34,197,94,.26),transparent 70%);pointer-events:none}
.gp-ring{position:absolute;inset:7px;border-radius:22px;border:1px solid rgba(255,255,255,.09);pointer-events:none}
.gp-close{position:absolute;right:10px;top:10px;width:32px;height:32px;display:grid;place-items:center;border:1px solid rgba(255,255,255,.18);border-radius:50%;background:rgba(255,255,255,.08);color:#fff;font-size:21px;line-height:1;cursor:pointer;transition:transform .2s,background .2s;z-index:2}
.gp-close:hover{transform:rotate(90deg);background:rgba(255,255,255,.16)}
.gp-logo-wrap{position:relative;width:92px;height:92px;display:grid;place-items:center;margin-bottom:2px}
.gp-logo-aura{position:absolute;inset:6px;border-radius:999px;background:rgba(34,197,94,.28);filter:blur(7px);animation:gpAura 4s ease-in-out infinite}
.gp-logo{position:relative;width:68px;height:68px;border-radius:999px;object-fit:cover;border:2.5px solid rgba(187,247,208,.6);box-shadow:0 16px 40px rgba(34,197,94,.38),inset 0 1px 0 rgba(255,255,255,.28);animation:gpLogo 4s ease-in-out infinite;background:#04352a}
.gp-title{margin:14px 0 4px;font-size:25px;font-weight:900;letter-spacing:.3px;line-height:1.25;background:linear-gradient(135deg,#fff 20%,#bbf7d0 70%,#fde68a);-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent}
.gp-divider{display:flex;align-items:center;gap:7px;margin:2px 0 10px;color:#fde68a}
.gp-divider::before,.gp-divider::after{content:"";height:1px;width:34px;background:linear-gradient(90deg,transparent,rgba(253,230,138,.75));}
.gp-divider::after{background:linear-gradient(90deg,rgba(253,230,138,.75),transparent)}
.gp-card p{margin:0;color:#f0fdf4;font-family:"Noto Serif Bengali","Hind Siliguri",serif;font-size:14px;font-weight:800;line-height:1.62;letter-spacing:.05px;max-width:296px;text-shadow:0 1px 10px rgba(0,0,0,.28)}
.gp-card p strong{color:#fff1a6;font-weight:900;text-shadow:0 0 12px rgba(253,230,138,.22);text-decoration:underline;text-decoration-color:rgba(253,230,138,.55);text-decoration-thickness:1px;text-underline-offset:3px}
.gp-cta{position:relative;overflow:hidden;width:100%;max-width:280px;margin-top:18px;padding:13px 16px;border:1px solid rgba(134,239,172,.55);border-radius:15px;background:linear-gradient(135deg,#22c55e 0%,#166534 55%,#14532d 100%);color:#fff;font-size:15px;font-weight:900;letter-spacing:.2px;display:flex;align-items:center;justify-content:center;gap:9px;box-shadow:0 14px 34px rgba(5,46,22,.45),inset 0 1px 0 rgba(255,255,255,.24);cursor:pointer;transition:transform .2s cubic-bezier(.22,1,.36,1),box-shadow .2s}
.gp-cta:hover{transform:translateY(-1px);box-shadow:0 18px 44px rgba(5,46,22,.55)}
.gp-cta:active{transform:scale(.985)}
.gp-trust{margin-top:12px;display:inline-flex;align-items:center;gap:5px;font-size:11px;font-weight:800;color:#a7f3d0}
.gp-trust .gp-tick{display:grid;place-items:center;width:15px;height:15px;border-radius:999px;background:rgba(34,197,94,.28);border:1px solid rgba(134,239,172,.5);color:#bbf7d0;font-size:10px;font-weight:900}
.gp-closing .gp-popup{animation:none!important}
.gp-closing .gp-backdrop{opacity:0;transition:opacity .22s ease}
.gp-closing .gp-card{animation:none!important;opacity:0;transform:scale(.96) translateY(4px);transition:opacity .22s ease,transform .22s ease}
@media (max-width:400px){.gp-card{padding:22px 16px 18px}.gp-title{font-size:21px;margin:12px 0 4px}.gp-card p{font-size:12.5px;line-height:1.58}.gp-logo-wrap{width:82px;height:82px}.gp-logo{width:60px;height:60px}}
@media (max-height:560px){.gp-card{aspect-ratio:auto;height:auto}}
@media (prefers-reduced-motion:reduce){.gp-popup,.gp-card,.gp-logo,.gp-logo-aura,.gp-cta{animation:none!important}}
`;

export function GuaranteePopup({ slug, delay = 600, logo, brand = "", nutrimix = false, onCta, title, text }: { slug: string; delay?: number; logo?: string; brand?: string; nutrimix?: boolean; onCta?: () => void; title?: string; text?: string }) {
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const popupKey = `hng-guarantee-seen:${slug}`;

  useEffect(() => {
    // The NUTRIMIX landing page must never show the guarantee/gift popup.
    if (nutrimix || typeof window === "undefined") return;
    let dismissed = false;
    try {
      const stored = window.sessionStorage.getItem(popupKey);
      dismissed = nutrimix ? stored === "dismissed" : stored === "1";
      if (!nutrimix && !dismissed) window.sessionStorage.setItem(popupKey, "1");
    } catch { dismissed = false; }
    if (dismissed) return;
    let opened = false;
    const show = () => { if (opened || dismissed) return; opened = true; setOpen(true); };
    const timer = window.setTimeout(show, nutrimix ? 15000 : delay);
    const closeTimer = nutrimix ? undefined : window.setTimeout(() => setOpen(false), delay + POPUP_DURATION);
    const onExitIntent = (event: MouseEvent) => { if (event.clientY <= 0) show(); };
    const onPopState = () => show();
    if (nutrimix) {
      document.addEventListener("mouseout", onExitIntent);
      window.history.pushState({ nutrimixPopupGuard: true }, "", window.location.href);
      window.addEventListener("popstate", onPopState);
    }
    return () => {
      window.clearTimeout(timer);
      if (closeTimer !== undefined) window.clearTimeout(closeTimer);
      document.removeEventListener("mouseout", onExitIntent);
      window.removeEventListener("popstate", onPopState);
    };
  }, [popupKey, delay, nutrimix]);

  // Dismiss only: never scroll the page, never navigate.
  const close = (event?: React.MouseEvent) => {
    if (nutrimix) { try { window.sessionStorage.setItem(popupKey, "dismissed"); } catch { /* ignore */ } }
    event?.preventDefault();
    event?.stopPropagation();
    setClosing(true);
    window.setTimeout(() => { setOpen(false); setClosing(false); }, 220);
  };

  if (!open) return null;

  return (
    <>
      <style>{GUARANTEE_POPUP_STYLE}</style>
      <div className={`gp-popup${closing ? " gp-closing" : ""}`} role="dialog" aria-modal="true" aria-label="গ্যারান্টি কার্ড ও নির্দেশনা">
        <div className="gp-backdrop" onClick={close} />
        <div className="gp-card">
          <span className="gp-ring" aria-hidden="true" />
          <button type="button" className="gp-close" onClick={close} aria-label="বন্ধ করুন">×</button>
          <div className="gp-logo-wrap">
            <span className="gp-logo-aura" aria-hidden="true" />
            {logo && <SafeImage className="gp-logo" src={logo} alt={brand} width={68} height={68} />}
          </div>
          <h2 className="gp-title">{nutrimix ? "ফ্রী গিফট" : (title?.trim() || "গ্যারান্টি কার্ড")}</h2>
          <span className="gp-divider" aria-hidden="true">✦</span>
          <p>{nutrimix ? <>আমাদের থেকে এই <strong>NUTRIMIX</strong> কিনলেই পাবেন <strong>২৪ প্রকার সবজির বীজ একদম ফ্রী</strong> + গ্যারান্টি কার্ড এবং বীজ থেকে চারা তৈরি + NUTRIMIX ব্যবহারের গাইডলাইন</> : (text?.trim() || "আমাদের কাছ থেকে বীজ কিনলেই পাবেন গ্যারান্টি কার্ড এবং বীজ থেকে চারা তৈরির সম্পূর্ণ গাইডলাইন")}</p>
          <button type="button" className="gp-cta" onClick={(event) => { onCta?.(); close(event); }}>
            <span>এখনই অর্ডার করুন</span>
            <span aria-hidden="true">→</span>
          </button>
          {!nutrimix && <span className="gp-trust"><span className="gp-tick" aria-hidden="true">✓</span> ১০০% অরিজিনাল বীজের নিশ্চয়তা</span>}
        </div>
      </div>
    </>
  );
}
