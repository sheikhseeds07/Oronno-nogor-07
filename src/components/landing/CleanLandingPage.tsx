import { getLandingPageForRoute } from "@/lib/landing-page-cache.functions";
import { SafeImage } from "@/components/SafeImage";
import { useNavigate } from "@tanstack/react-router";
import { landingBaseSlug, landingDataSlug } from "@/lib/landing-slug";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState, useMemo, useRef, useEffect, useCallback } from "react";
import { publicSiteSettingsQuery } from "@/lib/site-settings-query";
import { createLandingCheckoutIntent, finalizeLandingCheckoutIntent, placeOrder } from "@/lib/place-order.functions";
import { useCheckoutAutofill } from "@/lib/useCheckoutAutofill";
import { taka } from "@/lib/format";
import { toast } from "sonner";
import { notifyOrderError } from "@/lib/order-block";
import { Check, ShoppingCart, User, Phone, MapPin, Leaf, Sprout, Wallet, Truck, ShieldCheck, Award, Headphones, X } from "lucide-react";
import { trackInitiateCheckout, trackPurchase } from "@/lib/fbq";
import { BrandLoader } from "@/components/layout/BrandLoader";
import { Footer } from "@/components/layout/Footer";
import { FacebookPixel } from "@/components/layout/FacebookPixel";
import { trackVisit } from "@/lib/track-visit";
import { getFbContext } from "@/lib/fb-context";
import { toImg, imgSrcSet, imgFallback, markImgLoaded } from "@/lib/img";
import brandLogoFile from "@/assets/logo.jpg";
import { mergeContent, SeedRow } from "@/lib/landing-content";
import { PHONE_ERROR, isValidBdPhone, phoneSubmitError, normalizeBdPhone, toAsciiDigits } from "@/lib/bd-phone";
import { Button } from "@/components/ui/button";
import { LpOptionalOrderFields } from "@/components/landing/lp-shared";

const bnNum=(n:number|string)=>String(n).replace(/[0-9]/g,d=>"০১২৩৪৫৬৭৮৯"[Number(d)]);
const bnTaka=(n:number)=>"৳"+bnNum(Math.round(Number(n)||0).toLocaleString("en-US"));

const LANDING_CHECKOUT_GROUP_STYLE = `
.lp-confirm-cta{position:relative;overflow:hidden;width:100%;display:inline-flex;align-items:center;justify-content:center;gap:10px;min-height:54px;padding:14px 20px;border:0;border-radius:16px;font-size:17px;font-weight:800;letter-spacing:-.01em;color:#fff;cursor:pointer;background:linear-gradient(135deg,#047857 0%,#059669 45%,#10b981 100%);box-shadow:0 14px 34px -14px rgba(4,120,87,.75),0 2px 0 0 rgba(255,255,255,.18) inset;transition:transform .18s cubic-bezier(.22,1,.36,1),box-shadow .18s ease,filter .18s ease;animation:lpConfirmRise .45s cubic-bezier(.22,1,.36,1) both}
.lp-confirm-cta::after{content:"";position:absolute;top:0;bottom:0;left:-40%;width:35%;background:linear-gradient(100deg,transparent,rgba(255,255,255,.42),transparent);transform:skewX(-18deg);animation:lpConfirmShine 2.8s ease-in-out infinite}
.lp-confirm-cta:hover{transform:translateY(-2px);box-shadow:0 20px 40px -14px rgba(4,120,87,.8)}
.lp-confirm-cta:active{transform:translateY(0) scale(.985)}
.lp-confirm-cta:disabled{opacity:.65;cursor:not-allowed;animation:none}
.lp-confirm-cta:disabled::after{display:none}
.lp-confirm-amount{font-variant-numeric:tabular-nums}
@keyframes lpConfirmShine{0%{left:-40%}55%{left:120%}100%{left:120%}}
@keyframes lpConfirmRise{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:translateY(0)}}
@media (prefers-reduced-motion:reduce){.lp-confirm-cta,.lp-confirm-cta::after,.lp-nutrimix-decline{animation:none}}
.lp-nutrimix-decline{position:relative;overflow:hidden;isolation:isolate;animation:lpNutrimixDeclinePulse 2.8s ease-in-out infinite;box-shadow:0 8px 18px -12px rgba(239,68,68,.65),0 0 0 1px rgba(248,113,113,.12);transition:transform .2s cubic-bezier(.22,1,.36,1),box-shadow .2s ease,background-color .2s ease,border-color .2s ease}
.lp-nutrimix-decline::after{content:"";position:absolute;inset:0;z-index:-1;background:linear-gradient(105deg,transparent 25%,rgba(255,255,255,.72) 48%,transparent 70%);transform:translateX(-130%) skewX(-16deg);animation:lpNutrimixDeclineShine 3.6s ease-in-out infinite;pointer-events:none}
.lp-nutrimix-decline:hover{transform:translateY(-1px);border-color:#fca5a5;background:#fff1f2;box-shadow:0 12px 24px -12px rgba(239,68,68,.7),0 0 0 2px rgba(248,113,113,.1)}
.lp-nutrimix-decline:active{transform:scale(.985)}
@keyframes lpNutrimixDeclinePulse{0%,100%{box-shadow:0 8px 18px -12px rgba(239,68,68,.55),0 0 0 1px rgba(248,113,113,.10)}50%{box-shadow:0 10px 22px -11px rgba(239,68,68,.72),0 0 0 2px rgba(248,113,113,.16)}}
@keyframes lpNutrimixDeclineShine{0%,18%{transform:translateX(-130%) skewX(-16deg)}42%,100%{transform:translateX(130%) skewX(-16deg)}}
.lp-nutrimix-accept{position:relative;isolation:isolate;overflow:hidden;background:linear-gradient(110deg,#047857 0%,#059669 38%,#16a34a 72%,#22c55e 100%);box-shadow:0 10px 26px -10px rgba(5,150,105,.9),0 0 0 1px rgba(255,255,255,.16) inset,0 2px 0 rgba(255,255,255,.18) inset;animation:lpNutrimixAcceptGlow 2.4s ease-in-out infinite;transition:transform .2s cubic-bezier(.22,1,.36,1),box-shadow .2s ease,filter .2s ease}
.lp-nutrimix-accept::before{content:"";position:absolute;inset:2px;border-radius:11px;border:1px solid rgba(255,255,255,.18);pointer-events:none}
.lp-nutrimix-accept::after{content:"";position:absolute;top:-20%;bottom:-20%;left:-45%;width:32%;background:linear-gradient(105deg,transparent,rgba(255,255,255,.62),transparent);transform:skewX(-18deg);animation:lpNutrimixAcceptShine 3.2s ease-in-out infinite;pointer-events:none}
.lp-nutrimix-accept:hover{transform:translateY(-2px);filter:brightness(1.06);box-shadow:0 16px 30px -10px rgba(5,150,105,.95),0 0 0 2px rgba(52,211,153,.16)}
.lp-nutrimix-accept:active{transform:scale(.985)}
.lp-nutrimix-accept>*{position:relative;z-index:1}
@keyframes lpNutrimixAcceptGlow{0%,100%{box-shadow:0 10px 26px -10px rgba(5,150,105,.78),0 0 0 1px rgba(255,255,255,.14) inset}50%{box-shadow:0 13px 30px -9px rgba(5,150,105,.95),0 0 0 2px rgba(52,211,153,.18)}}
@keyframes lpNutrimixAcceptShine{0%,18%{left:-45%}44%,100%{left:125%}}
@media(prefers-reduced-motion:reduce){.lp-nutrimix-accept,.lp-nutrimix-accept::after{animation:none}}

.lp-product-checkout-group { border:1px solid #dfeae2; border-radius:18px; background:#fff; overflow:hidden; }
.lp-product-checkout-group .lp-checkout-shell { border-top:1px solid #dfeae2; }
.lp-product-checkout-group .lp-inline-selector { padding:8px 10px; margin:0; border-bottom:1px solid #edf3ee; background:#fff; }
.lp-product-checkout-group .lp-inline-title { font-size:11px; font-weight:800; color:#64748b; margin-bottom:6px; }
.lp-product-checkout-group .lp-inline-options { display:flex; flex-direction:column; gap:5px; }
.lp-product-checkout-group .lp-inline-option { min-height:48px; padding:6px 8px; border-radius:10px; }
.lp-product-checkout-group .lp-inline-option img { width:34px; height:34px; border-radius:8px; }
.lp-product-checkout-group .lp-inline-option .lp-option-name { font-size:12px; line-height:1.25; }
.lp-product-checkout-group .lp-inline-option .lp-option-price { font-size:13px; }
.lp-product-checkout-group .lp-inline-summary { border:0; border-top:1px solid #edf3ee; border-radius:0; }
.lp-product-checkout-group .lp-inline-summary > div { padding-top:7px; padding-bottom:7px; }
@media (max-width:640px) {
  .lp-product-checkout-group .lp-inline-selector { padding:7px 8px; }
  .lp-product-checkout-group .lp-inline-option { min-height:46px; padding:5px 7px; }
}
`;

const REF_STYLE = `

/* Scoped mobile performance tuning; original landing background is preserved. */
.seedcombo-copy-smooth .lp-premium-header{backdrop-filter:none;-webkit-backdrop-filter:none;background:rgba(255,255,255,.98)}
.seedcombo-copy-smooth .lp-ref-cta,
.seedcombo-copy-smooth .lp-ref-cta::after,
.seedcombo-copy-smooth .lp-fancy-ico,
.seedcombo-copy-smooth .lp-nutrimix-decline,
.seedcombo-copy-smooth .lp-nutrimix-decline::after,
.seedcombo-copy-smooth .lp-nutrimix-accept,
.seedcombo-copy-smooth .lp-nutrimix-accept::after{animation:none!important}
.seedcombo-copy-smooth .seed-hero-frame img{transition-duration:420ms!important}
.seedcombo-copy-smooth .lp-card,
.seedcombo-copy-smooth .combo-table,
.seedcombo-copy-smooth .lp-product-checkout-group,
.seedcombo-copy-smooth .lp-trust-note,
.seedcombo-copy-smooth .lp-order-note{box-shadow:0 5px 16px -12px rgba(4,47,32,.28)}
.seedcombo-copy-smooth .lp-premium-header,
.seedcombo-copy-smooth .lp-card,
.seedcombo-copy-smooth .combo-table,
.seedcombo-copy-smooth .lp-product-checkout-group{transition:none}
@media(prefers-reduced-motion:reduce){
  .seedcombo-copy-smooth *,.seedcombo-copy-smooth *::before,.seedcombo-copy-smooth *::after{scroll-behavior:auto!important;animation:none!important;transition:none!important}
}


.lp-premium-header{background:rgba(255,255,255,.94);backdrop-filter:blur(10px);border-bottom:1px solid #d9efe2;box-shadow:0 2px 10px -6px rgba(6,78,59,.25)}
.lp-fancy-list{border-radius:18px;overflow:hidden;background:linear-gradient(180deg,#ffffff,#f6fffa);border:1px solid #d6efe0;box-shadow:0 14px 34px -22px rgba(6,78,59,.55)}
.lp-fancy-row{position:relative;display:flex;align-items:flex-start;gap:12px;padding:11px 14px;transition:background .25s ease,transform .25s ease}
.lp-fancy-row+.lp-fancy-row{border-top:1px solid #eaf5ee}
.lp-fancy-row:nth-child(even){background:rgba(236,253,243,.55)}
.lp-fancy-row::before{content:"";position:absolute;left:0;top:0;bottom:0;width:3px;background:linear-gradient(180deg,#22c55e,#0f8a4d);transform:scaleY(0);transform-origin:top;transition:transform .3s ease}
.lp-fancy-row:hover{background:#f0fdf4;transform:translateX(2px)}
.lp-fancy-row:hover::before{transform:scaleY(1)}
.lp-fancy-ico{display:grid;place-items:center;width:40px;height:40px;border-radius:12px;flex:0 0 auto;margin-top:2px;background:linear-gradient(135deg,#e9fbef,#d2f5e0);box-shadow:inset 0 0 0 1px rgba(16,122,79,.15),0 4px 10px -6px rgba(6,78,59,.5);animation:lpIcoFloat 4s ease-in-out infinite}
@keyframes lpIcoFloat{0%,100%{transform:translateY(0)}50%{transform:translateY(-2px)}}
.lp-fancy-check{color:#0f8a4d;flex:0 0 auto;margin-top:8px}
.lp-ref-band{background:transparent;margin:0 -16px 0;padding:0 10px 8px;border-radius:0 0 22px 22px}
.lp-root{max-width:100%;-webkit-overflow-scrolling:touch;overscroll-behavior-y:auto;scroll-behavior:smooth}
.lp-hdr-timer{display:flex;flex-direction:column;align-items:flex-end;gap:2px}
.lp-hdr-timer-row{display:flex;align-items:center;gap:4px}
.lp-hdr-timer-note{font-size:9px;font-weight:800;color:#d97706;letter-spacing:.02em;line-height:1}
.lp-hdr-timer b{background:#1a8944;color:#fff;font-size:13px;font-weight:800;padding:3px 6px;border-radius:6px;min-width:28px;text-align:center;font-variant-numeric:tabular-nums;line-height:1.2}
.lp-hdr-timer i{font-style:normal;color:#1a8944;font-weight:800;font-size:13px}
.lp-hdr-timer em{font-style:normal;display:block;font-size:9px;color:#64748b;font-weight:700;text-align:center;margin-top:2px}
.lp-card{background:#fff;border:1px solid #e6efe8;border-radius:18px;box-shadow:0 20px 44px -32px rgba(6,78,59,.45)}
.top-hook{width:100%;max-width:520px;margin:0 auto;padding:10px 14px;text-align:center;background:transparent;position:relative;color:#064e3b;overflow:hidden;border-bottom:5px solid #ffd700;box-shadow:none;border-radius:0 0 18px 18px}
.top-hook h1{font-size:34px;font-weight:900;margin:0 0 4px 0;letter-spacing:.5px;line-height:1.25;text-shadow:none}
.top-hook h1 .hl-line{display:block}
.price-badge{display:inline-block;font-size:34px;font-weight:900;padding:5px 18px;border-radius:30px;background:linear-gradient(90deg,#ffd700,#ffb703);color:#111;box-shadow:0 6px 20px rgba(255,180,0,0.6);position:relative;animation:refPulse 1.6s infinite;line-height:1.2}
@keyframes refPulse{0%,100%{transform:scale(1)}50%{transform:scale(1.08)}}
.top-hook .ribbon{position:absolute;top:-6px;right:-6px;background:#ff4b00;color:#fff;font-size:12px;font-weight:700;padding:4px 8px;border-radius:4px;text-transform:uppercase;box-shadow:0 2px 6px rgba(0,0,0,0.3)}
.hook-divider{width:70px;height:3px;background:linear-gradient(90deg,#ffd700,#ffb703);margin:7px auto 6px;border-radius:2px}
.hook-delivery{font-size:16px;opacity:.95;display:flex;justify-content:center;align-items:center;gap:6px}
.hook-delivery.seedcombo-copy-delivery{color:#B8860B;font-weight:900;opacity:1;text-shadow:0 1px 1px rgba(120,75,0,.18)}

.hook-delivery span{font-size:18px}
.seed48-new-page .top-hook{padding:14px 12px 13px;border:1px solid rgba(16,95,57,.14);border-bottom:0;border-radius:20px;background:linear-gradient(145deg,#fffef8 0%,#f0fff5 52%,#fff8e8 100%);box-shadow:0 12px 28px -18px rgba(6,78,59,.42)}
.seed48-new-page .top-hook h1{margin:0;color:#123d2a;font-size:inherit;line-height:1.2;letter-spacing:0;text-shadow:none}
.seed48-new-page .hook-divider{display:none}
.seed48-new-page .hook-delivery{position:relative;display:flex;align-items:center;justify-content:center;gap:9px;width:fit-content;max-width:100%;margin:13px auto 1px;padding:10px 16px;border:1px solid #b9dfc6;border-radius:14px;background:linear-gradient(110deg,#e9f8ee 0%,#fff 48%,#fff6dc 100%);color:#14532d;font-size:clamp(14px,3.8vw,17px);font-weight:900;line-height:1.45;box-shadow:0 7px 18px -12px rgba(6,78,59,.55),inset 0 1px 0 rgba(255,255,255,.9);animation:seed48-delivery-bounce 2.8s ease-in-out infinite}
.seedcombo-copy-smooth.seed48-new-page .seedcombo-copy-subtitle{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;box-sizing:border-box;width:100%;max-width:100%;min-width:0;overflow:hidden;white-space:normal;text-align:center;padding:5px 6px;gap:0;font-size:clamp(13px,3.8vw,15px);line-height:1.2;}.seedcombo-copy-smooth.seed48-new-page .seedcombo-copy-subtitle-icon{position:absolute;left:10px;top:50%;z-index:2;width:19px;height:19px;flex:0 0 19px;transform:translateY(-50%);pointer-events:none;}.seedcombo-copy-smooth.seed48-new-page .seedcombo-copy-subtitle-line{display:block;box-sizing:border-box;width:100%;max-width:100%;min-width:0;white-space:nowrap;overflow:visible;text-align:center;line-height:1.2;letter-spacing:-.3px;transform-origin:center;}.seedcombo-copy-smooth.seed48-new-page .seedcombo-copy-subtitle-line:first-of-type{box-sizing:border-box;width:calc(100% - 34px);max-width:calc(100% - 34px);margin-left:34px;margin-right:0;padding:0;font-size:clamp(12px,3.8vw,14px)!important;font-weight:900;letter-spacing:-.3px;line-height:1.3;white-space:normal;overflow:visible;text-overflow:clip;transform:none;transform-origin:center;}.seedcombo-copy-smooth.seed48-new-page .seedcombo-copy-subtitle-line:last-child{font-size:clamp(13px,3.8vw,15px);transform:scaleX(.98);}.seedcombo-copy-smooth.seed48-new-page .seedcombo-copy-free-highlight{display:inline-block;padding:0 4px;border-radius:5px;background:linear-gradient(110deg,#f59e0b,#facc15 48%,#fbbf24);color:#542d05;font-weight:900;line-height:inherit;vertical-align:baseline;}@media(max-width:380px){.seedcombo-copy-smooth.seed48-new-page .seedcombo-copy-subtitle-line:first-of-type{font-size:clamp(11.5px,3.7vw,13px)!important;}.seedcombo-copy-smooth.seed48-new-page .seedcombo-copy-subtitle-line:last-child{font-size:clamp(12px,3.55vw,13.5px);}}
.seed48-new-page .hook-delivery svg{width:21px;height:21px;flex:0 0 auto;padding:3px;box-sizing:content-box;border-radius:9px;background:#14532d;color:#fff;filter:drop-shadow(0 2px 3px rgba(6,78,59,.18))}
.seed48-new-page .hook-delivery:before,.seed48-new-page .hook-delivery:after{content:"";position:absolute;top:50%;width:5px;height:5px;border-radius:50%;background:#d6a63b;transform:translateY(-50%);box-shadow:0 0 0 3px rgba(214,166,59,.13)}
.seed48-new-page .hook-delivery:before{left:6px}
.seed48-new-page .hook-delivery:after{right:6px}
.seed48-new-page .seed48-headline{display:flex;flex-direction:column;align-items:center;gap:5px}
.seed48-new-page .seed48-kicker{display:inline-flex;align-items:center;gap:5px;padding:3px 11px;border:1px solid #e9cf86;border-radius:999px;background:linear-gradient(90deg,#fff7dc,#fffdf4);color:#95630c;font:800 12px/1.4 'Hind Siliguri','Noto Sans Bengali',sans-serif;letter-spacing:.02em;animation:seed48-rise .65s both}
.seed48-new-page .seed48-main{display:block;color:#14532d;font-size:clamp(22px,6.1vw,30px);font-weight:950;line-height:1.22;animation:seed48-rise .7s .08s both}
.seed48-new-page .seed48-free{display:block;color:#166534;font-size:clamp(21px,5.8vw,28px);font-weight:900;line-height:1.25;animation:seed48-rise .7s .16s both}
.seed48-new-page .seed48-free b{display:inline-block;margin-left:2px;padding:1px 9px 3px;border-radius:9px;background:linear-gradient(110deg,#f59e0b,#facc15 48%,#fbbf24);color:#542d05;text-shadow:0 1px 0 rgba(255,255,255,.4);box-shadow:0 4px 12px rgba(180,116,10,.2);animation:seed48-offer-glow 2.4s ease-in-out infinite}
.seed48-new-page .seed48-total{display:flex;align-items:center;justify-content:center;gap:8px;flex-wrap:wrap;margin-top:3px;padding:6px 13px;border:1px solid rgba(255,255,255,.22);border-radius:13px;background:linear-gradient(105deg,#064e3b,#13734b 58%,#b7791f 145%);color:#fff;box-shadow:0 7px 17px rgba(6,78,59,.2);animation:seed48-rise .75s .24s both}
.seed48-new-page .seed48-total strong{font-size:clamp(24px,6.3vw,31px);font-weight:950;line-height:1.15;color:#ffdf79;text-shadow:0 2px 5px rgba(0,0,0,.25)}
.seed48-new-page .seed48-total small{font-size:clamp(14px,4vw,17px);font-weight:800;color:#fff;line-height:1.3}
.seedcombo-premium-page .top-hook{position:relative;width:100%;padding:12px 7px 11px;border:1px solid #dce9df;border-radius:20px;background:linear-gradient(145deg,#fffefa 0%,#f5f8f2 58%,#edf5ee 100%);box-shadow:0 12px 28px -22px rgba(18,61,42,.38),inset 0 1px 0 rgba(255,255,255,.95);overflow:hidden}
.seedcombo-premium-page .top-hook:before{content:"";position:absolute;top:-76px;right:-42px;width:150px;height:150px;border-radius:50%;background:radial-gradient(circle,rgba(91,145,105,.16),transparent 70%);pointer-events:none}.seedcombo-premium-page .top-hook:after{content:"";position:absolute;left:16px;right:16px;top:0;height:2px;border-radius:0 0 3px 3px;background:linear-gradient(90deg,transparent,#a8c6aa 22%,#c49a62 50%,#a8c6aa 78%,transparent);opacity:.8;pointer-events:none}
.seedcombo-premium-page .top-hook h1{position:relative;margin:0;color:#123d2a;font-size:inherit;line-height:1.08;letter-spacing:0}
.seedcombo-premium-page .seedcombo-headline{display:flex;flex-direction:column;align-items:center;gap:4px;width:100%}
.seedcombo-premium-page .seedcombo-offer-tag{display:inline-flex;align-items:center;justify-content:center;padding:3px 11px;border:1px solid #d7e5d9;border-radius:999px;background:rgba(255,255,255,.78);color:#55745c;font-family:'Hind Siliguri','Noto Sans Bengali',sans-serif;font-size:10px;font-weight:850;line-height:1.35;letter-spacing:.015em;box-shadow:0 2px 7px -6px rgba(18,61,42,.35)}
.seedcombo-premium-page .seedcombo-title{display:block;width:100%;max-width:none;padding:0 1px;color:#123d2a;font-family:'Noto Serif Bengali','Hind Siliguri','Noto Sans Bengali',serif;font-size:clamp(27px,7.5vw,36px);font-weight:950;line-height:1.17;letter-spacing:-.045em;text-wrap:balance;text-shadow:0 1px 0 rgba(255,255,255,.9)}
.seedcombo-premium-page .seedcombo-title-highlight{position:relative;display:inline-flex;align-items:center;justify-content:center;vertical-align:baseline;margin:2px 4px 4px;padding:1px 11px 3px;border:1px solid #b9d0bd;border-radius:9px;background:linear-gradient(135deg,#e8f1e7 0%,#dcebdd 100%);color:#174b35;font-family:'Hind Siliguri','Noto Sans Bengali',sans-serif;font-size:.94em;font-weight:950;line-height:1.2;letter-spacing:-.025em;text-shadow:0 1px 0 rgba(255,255,255,.7);box-shadow:0 3px 0 -1px #a8c4ad,0 6px 13px -10px rgba(18,61,42,.5),inset 0 1px 0 rgba(255,255,255,.9);white-space:nowrap}
.seedcombo-premium-page .seedcombo-title-highlight:after{content:"";position:absolute;left:10px;right:10px;bottom:2px;height:1px;border-radius:2px;background:rgba(76,125,86,.25);pointer-events:none}
.seedcombo-premium-page .seedcombo-price-panel{position:relative;isolation:isolate;display:inline-flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;width:auto;min-width:154px;max-width:100%;margin:7px auto 2px;padding:7px 25px 9px;border:1px solid #1d6549;border-radius:17px;background:linear-gradient(145deg,#174b37 0%,#0e3c2d 58%,#123f30 100%);box-shadow:0 8px 0 -3px #9ab49b,0 13px 22px -15px rgba(9,49,34,.62),inset 0 1px 0 rgba(255,255,255,.16);overflow:hidden}
.seedcombo-premium-page .seedcombo-price-panel:before{content:"";position:absolute;z-index:-1;inset:0;background:radial-gradient(ellipse at 50% -15%,rgba(176,213,173,.2),transparent 65%);pointer-events:none}.seedcombo-premium-page .seedcombo-price-panel:after{content:"";position:absolute;left:18px;right:18px;top:0;height:1px;background:linear-gradient(90deg,transparent,rgba(222,196,143,.72),transparent);pointer-events:none}
.seedcombo-premium-page .seedcombo-price-label{position:relative;z-index:1;display:inline-flex;align-items:center;justify-content:center;margin-bottom:0;padding:1px 10px;border:1px solid rgba(221,199,153,.35);border-radius:999px;background:rgba(244,239,221,.12);color:#e6d5a9;font-family:'Hind Siliguri','Noto Sans Bengali',sans-serif;font-size:10px;font-weight:850;line-height:1.5;letter-spacing:.025em}
.seedcombo-premium-page .seedcombo-old-price{position:relative;z-index:1;display:inline-block;margin-top:1px;color:#b7c9bb;font-size:10px;font-weight:750;text-decoration:line-through;line-height:1.1}
.seedcombo-premium-page .seedcombo-price-value{position:relative;z-index:1;display:flex;align-items:baseline;justify-content:center;gap:2px;white-space:nowrap;color:#fffdf5;font-family:'Hind Siliguri','Noto Sans Bengali',sans-serif;font-size:clamp(46px,11.2vw,57px);font-weight:950;line-height:.98;letter-spacing:-.065em;text-shadow:0 2px 10px rgba(0,0,0,.18)}
.seedcombo-premium-page .seedcombo-price-value .currency{color:#d9c99f;font-size:.46em;font-weight:900;letter-spacing:0}
.seedcombo-premium-page .hook-divider{display:none}
.seedcombo-premium-page .hook-delivery{display:flex;align-items:center;justify-content:center;gap:6px;width:fit-content;max-width:100%;margin:6px auto 0;padding:5px 12px;border:1px solid #d4e4d5;border-radius:999px;background:linear-gradient(100deg,#edf4ec,#fff 70%);color:#285b3e;font-family:'Hind Siliguri','Noto Sans Bengali',sans-serif;font-size:clamp(12px,3.5vw,14px);font-weight:850;line-height:1.35;box-shadow:0 4px 12px -10px rgba(18,61,42,.35)}
.seedcombo-premium-page .hook-delivery svg{width:14px;height:14px;flex:0 0 auto;color:#16804b}
@media(max-width:380px){.seedcombo-premium-page .top-hook{padding:8px 4px}.seedcombo-premium-page .seedcombo-headline{gap:3px}.seedcombo-premium-page .seedcombo-title{font-size:26px}.seedcombo-premium-page .seedcombo-price-value{font-size:44px}.seedcombo-premium-page .seedcombo-price-label{font-size:11px}.seedcombo-premium-page .hook-delivery{margin-top:3px;padding:4px 8px;font-size:11px}}
@media(prefers-reduced-motion:reduce){.seedcombo-premium-page .seedcombo-offer-tag,.seedcombo-premium-page .seedcombo-title,.seedcombo-premium-page .seedcombo-price-panel{animation:none!important}}

@keyframes seed48-rise{from{opacity:0;transform:translateY(9px)}to{opacity:1;transform:translateY(0)}}
@keyframes seed48-delivery-bounce{0%,100%{transform:translateY(0)}50%{transform:translateY(-3px)}}
@keyframes seed48-offer-glow{0%,100%{filter:saturate(1);box-shadow:0 4px 12px rgba(180,116,10,.18)}50%{filter:saturate(1.22);box-shadow:0 6px 18px rgba(180,116,10,.34)}}
@media(max-width:380px){.seed48-new-page .top-hook{padding:12px 8px 11px}.seed48-new-page .seed48-headline{gap:4px}.seed48-new-page .seed48-main{font-size:22px}.seed48-new-page .seed48-free{font-size:20px}.seed48-new-page .seed48-total{gap:5px;padding:6px 9px}}
@media(prefers-reduced-motion:reduce){.seed48-new-page .seed48-kicker,.seed48-new-page .seed48-main,.seed48-new-page .seed48-free,.seed48-new-page .seed48-total,.seed48-new-page .seed48-free b,.seed48-new-page .hook-delivery{animation:none!important}}
.lp-ref-cta{position:relative;overflow:hidden;display:flex;align-items:center;justify-content:center;gap:10px;width:100%;max-width:440px;margin:0 auto;background:linear-gradient(135deg,#ff2d20 0%,#ff0000 55%,#d40000 100%);color:#fff;border:3px solid #fff;border-radius:12px;font-size:22px;font-weight:700;padding:13px 20px;line-height:1.4;box-shadow:0 16px 34px -16px rgba(255,0,0,.85),0 2px 0 rgba(255,255,255,.25) inset;transition:transform .18s cubic-bezier(.22,1,.36,1),box-shadow .18s ease;animation:lpCtaBeat 2.6s ease-in-out infinite}
.lp-ref-cta::after{content:"";position:absolute;top:0;bottom:0;left:-45%;width:38%;background:linear-gradient(100deg,transparent,rgba(255,255,255,.45),transparent);transform:skewX(-18deg);animation:lpConfirmShine 3s ease-in-out infinite}
.lp-ref-cta:hover{transform:translateY(-2px);box-shadow:0 22px 40px -16px rgba(255,0,0,.9)}
.lp-ref-cta:active{transform:scale(.98)}
@keyframes lpCtaBeat{0%,100%{transform:scale(1)}50%{transform:scale(1.02)}}
@media(max-width:480px){.lp-ref-cta{font-size:19px;padding:12px 16px}}
.combo-table{width:100%;max-width:520px;margin:0 auto;border-collapse:separate;border-spacing:0;font-size:14px;border-radius:14px;overflow:hidden;box-shadow:0 4px 15px rgba(0,0,0,0.1);text-align:center}
.combo-table caption{caption-side:top;font-size:20px;font-weight:700;margin-bottom:12px;color:#064e3b}
.combo-table th{background:linear-gradient(135deg,#ff7043,#ffb74d);color:#fff;padding:10px 6px;font-weight:700;letter-spacing:.5px;text-shadow:0 1px 2px rgba(0,0,0,.2)}
.combo-table td{padding:8px 6px;border-bottom:1px solid #e0e0e0;color:#2c2c2c}
.combo-table tr:nth-child(odd) td{background:#e8f5e9}
.combo-table tr:nth-child(even) td{background:#fffde7}
.combo-table tr:last-child td{border-bottom:none}
@media(max-width:600px){.combo-table th,.combo-table td{padding:8px 4px;font-size:13px}}
.cute-timer-container{text-align:center;background:linear-gradient(180deg,#fffdf7,#fff4e3);border:1.5px dashed #b59441;border-radius:15px;padding:10px 15px;max-width:320px;margin:10px auto}
.timer-label{font-size:14px;color:#555;margin:0 0 5px 0;font-weight:600}
.timer-display{display:flex;justify-content:center;align-items:center;gap:8px}
.time-part{display:flex;flex-direction:column;align-items:center}
.time-part span{background:#1a8944;color:#fff;font-size:20px;font-weight:700;padding:4px 8px;border-radius:6px;min-width:35px;display:inline-block;line-height:1.2}
.time-part label{font-size:10px;color:#1a8944;font-weight:700;margin-top:3px}
.time-separator{font-size:20px;font-weight:700;color:#1a8944;margin-top:-15px}
@media(max-width:480px){.cute-timer-container{padding:8px 10px;max-width:280px}.time-part span{font-size:18px;padding:3px 6px}}
.lp-footer-wrap>footer{padding-bottom:78px}
.lp-order-note{display:flex;align-items:center;gap:8px;justify-content:center;text-align:left;background:linear-gradient(135deg,#f0fdf4,#ecfdf5);border:1px solid #bbf7d0;border-radius:14px;padding:9px 12px;font-size:12px;font-weight:600;color:#14532d;line-height:1.5;box-shadow:0 4px 14px -10px rgba(6,78,59,.5)}
.lp-order-note svg{color:#16a34a}
.lp-trust-note{background:#fff;border:3px solid #fff;border-radius:20px;box-shadow:0 64px 80px -40px rgba(0,0,0,.12);padding:24px 16px;text-align:center;font-size:13px;font-weight:600;color:#000;line-height:1.6}

.lp-agri-bg{position:relative;background:transparent;}
.lp-agri-bg::before{content:"";position:absolute;inset:0;z-index:-1;pointer-events:none;background-color:#b8d4bc;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='220' height='220'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='3' stitchTiles='stitch'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3C/filter%3E%3Crect width='220' height='220' filter='url(%23n)' opacity='0.10'/%3E%3C/svg%3E"),url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='120' viewBox='0 0 120 120'%3E%3Cg fill='none' stroke='%23064e3b' stroke-opacity='0.10' stroke-width='1.2'%3E%3Cpath d='M30 96c0-24 12-40 34-48-6 24-16 38-34 48z'/%3E%3Cpath d='M30 96c14-14 24-28 34-48'/%3E%3Cpath d='M90 36c0 24-12 40-34 48 6-24 16-38 34-48z'/%3E%3Cpath d='M90 36c-14 14-24 28-34 48'/%3E%3C/g%3E%3Cg fill='%23064e3b' fill-opacity='0.06'%3E%3Ccircle cx='12' cy='24' r='2.4'/%3E%3Ccircle cx='108' cy='96' r='2.4'/%3E%3Ccircle cx='60' cy='6' r='1.8'/%3E%3Ccircle cx='60' cy='114' r='1.8'/%3E%3C/g%3E%3C/svg%3E"),repeating-linear-gradient(45deg,rgba(6,78,59,.03) 0px,rgba(6,78,59,.03) 1px,rgba(255,255,255,0) 1px,rgba(255,255,255,0) 10px),radial-gradient(ellipse 130% 70% at 50% -10%,rgba(6,78,59,.34) 0%,rgba(6,78,59,0) 60%),radial-gradient(ellipse 110% 55% at 50% 112%,rgba(180,120,20,.20) 0%,rgba(180,120,20,0) 64%),radial-gradient(ellipse 150% 95% at 50% 50%,rgba(255,255,255,.45) 0%,rgba(255,255,255,0) 68%),radial-gradient(ellipse 80% 60% at 50% 50%,rgba(255,255,255,0) 30%,rgba(6,78,59,.16) 100%),linear-gradient(180deg,#b8d4bc 0%,#cfe0d1 35%,#d6e5d6 70%,#c2d8c5 100%);background-size:220px 220px,120px 120px,auto,auto,auto,auto,auto,auto;background-repeat:repeat,repeat,repeat,no-repeat,no-repeat,no-repeat,no-repeat,no-repeat;background-attachment:scroll;}
.lp-root{-webkit-font-smoothing:antialiased}
html{scroll-behavior:smooth}
@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
.lp-agri-bg .lp-card,.lp-agri-bg .combo-table,.lp-agri-bg .lp-product-checkout-group{background:#fff;border-radius:18px;box-shadow:0 1px 0 rgba(255,255,255,.9) inset,0 18px 34px -22px rgba(4,47,32,.55),0 2px 8px -4px rgba(4,47,32,.25)}
.lp-agri-bg .lp-trust-note,.lp-agri-bg .lp-order-note{box-shadow:0 20px 40px -26px rgba(4,47,32,.6)}
`;

type Addon={product_id?:string;name:string;price:number;image?:string;old_price?:number;badge?:string;delivery_fee?:number|null};
type SiteSettings={site_name?:string;tagline?:string;logo_url?:string};
export function CleanLandingPage({slug}:{slug:string}){
 const navigate=useNavigate(); const runPlaceOrder=useServerFn(placeOrder); const runCreateLandingIntent=useServerFn(createLandingCheckoutIntent); const runFinalizeLandingIntent=useServerFn(finalizeLandingCheckoutIntent); const [submitting,setSubmitting]=useState(false); const [nutrimixOpen,setNutrimixOpen]=useState(false); const [nutrimix,setNutrimix]=useState<any>(null); const orderInFlightRef=useRef(false); const orderCreatedRef=useRef(false); const landingIntentIdRef=useRef<string|null>(null); const landingCheckoutSessionRef=useRef<string|null>(null); const landingInitiateCheckoutRef=useRef(false); const [selectedPkg,setSelectedPkg]=useState(0); const [seedPulse,setSeedPulse]=useState<number|null>(null); const [form,setForm]=useState({name:"",phone:"",address:"",note:"",altPhone:""}); const [formInView,setFormInView]=useState(false); const [phoneErr,setPhoneErr]=useState(""); const [reviewSlide,setReviewSlide]=useState(0); const reviewTrackRef=useRef<HTMLDivElement|null>(null);
 const orderSectionRef=useRef<HTMLElement|null>(null); const phoneRef=useRef<HTMLInputElement|null>(null);

 const {data:page,isLoading}=useQuery({queryKey:["landing-clean",slug],staleTime:5*60_000,gcTime:10*60_000,refetchOnWindowFocus:false,queryFn: () => getLandingPageForRoute({ data: { slug: landingDataSlug(slug) } })});
 const { data: settingsRow } = useQuery(publicSiteSettingsQuery); const settings=(settingsRow?.settings as SiteSettings)??{};
 const C=mergeContent((page as {planting_steps?:unknown}|null)?.planting_steps);
 const reviewImages=Array.isArray(C.customer_review_images)?C.customer_review_images.filter((image):image is string=>typeof image==="string"&&image.length>0):[];
 useEffect(()=>{if(reviewImages.length<2)return;const track=reviewTrackRef.current;if(!track)return;const reduced=window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;if(reduced)return;const timer=window.setInterval(()=>{setReviewSlide(current=>{const next=(current+1)%reviewImages.length;const el=reviewTrackRef.current?.children.item(next) as HTMLElement|null;if(el)reviewTrackRef.current?.scrollTo({left:el.offsetLeft,behavior:"smooth"});return next;});},3800);return()=>window.clearInterval(timer);},[reviewImages.length]);
 const asArr=<T,>(v:unknown):T[]=>Array.isArray(v)?v as T[]:[]; const product=(page?.products??null) as {id:string;name:string;price:number;sale_price:number|null;images:string[]|null}|null; const addons=asArr<Addon>(page?.addons);
 const heroImage=page?.hero_image||product?.images?.[0]||"/placeholder.svg";
 const price=(page?.sale_price??product?.sale_price??page?.regular_price??product?.price??0) as number; const regular=(page?.regular_price??product?.price??null) as number|null; const themeColor=(page?.theme_color as string)||"#16a34a";
 type Pkg={label:string;price:number;old?:number|null;image?:string;badge?:string;product_id?:string;name:string;delivery_fee:number}; const defaultDelivery=Number((page as {main_delivery_fee?:number|null}|null)?.main_delivery_fee??page?.delivery_inside??70);
 const packages:Pkg[]=useMemo(()=>{const list:Pkg[]=[];if(landingBaseSlug(slug)!=="seedcombo"&&product)list.push({label:product.name,name:product.name,price,old:regular,image:heroImage,product_id:product.id,delivery_fee:defaultDelivery});addons.forEach(a=>list.push({label:a.name,name:a.name,price:a.price,old:a.old_price,image:a.image,badge:a.badge,product_id:a.product_id,delivery_fee:a.delivery_fee==null?defaultDelivery:Number(a.delivery_fee)}));return list},[slug,product,addons,price,regular,heroImage,defaultDelivery]);
 const selected=packages[selectedPkg]||packages[0]; const subtotal=selected?selected.price:price; const deliveryFee=selected?selected.delivery_fee:defaultDelivery; const total=subtotal+deliveryFee;
 const scrollToOrder=()=>{const scroll=()=>{const section=orderSectionRef.current??document.getElementById("order");if(!section)return false;const target=(section.querySelector("#lp-order-form") as HTMLElement|null)??section;const stickyHeader=document.querySelector<HTMLElement>(".sticky.top-0");const headerOffset=stickyHeader?.offsetHeight??0;const top=target.getBoundingClientRect().top+window.scrollY-headerOffset-12;window.scrollTo({top:Math.max(top,0),behavior:"smooth"});return true};window.requestAnimationFrame(()=>{if(!scroll())window.setTimeout(scroll,250)});};
 const firedICRef=useRef(false); useEffect(()=>{const el=orderSectionRef.current;if(!el||typeof IntersectionObserver==="undefined")return;const obs=new IntersectionObserver(([entry])=>{const visible=entry.isIntersecting&&entry.intersectionRatio>0.15;setFormInView(visible);if(visible&&!firedICRef.current&&selected?.product_id){firedICRef.current=true;trackInitiateCheckout([{id:selected.product_id,name:selected.name,price:selected.price,quantity:1}],total)}},{threshold:[0,0.15,0.5,1]});obs.observe(el);return()=>obs.disconnect()},[selected?.product_id,selected?.name,selected?.price,total]);
 useCheckoutAutofill({form,setForm:updater=>setForm(f=>updater(f) as typeof f),items:selected?[{id:selected.product_id||`addon-${selectedPkg}`,name:selected.name,price:selected.price,quantity:1}]:[],subtotal,total,deliveryFee});
 const openNutrimix=async()=>{
  if(!((C.template as string)==="all-product"||landingBaseSlug(slug)==="seedcombo")||landingBaseSlug(slug)==="nutrimix"||C.nutrimix_popup_enabled===false||submitting)return;
  if(!selected?.product_id){/* No catalog ID yet: keep checkout usable and place the selected landing offer directly. */await submit();return;}
  if(!form.name||!form.address){toast.error("সব তথ্য পূরণ করুন");return;}
  const phoneValidationError=phoneSubmitError(form.phone);
  if(phoneValidationError){setPhoneErr(phoneValidationError);toast.error(phoneValidationError);return;}
  if(form.altPhone&&!isValidBdPhone(form.altPhone)){toast.error(phoneSubmitError(form.altPhone));return;}
  const p={id:"landing-popup-nutrimix",name:C.nutrimix_offer_name||"NUTRIMIX - গাছের খাদ্য",price:Number(C.nutrimix_offer_price)||0,sale_price:Number(C.nutrimix_offer_price)||0,old_price:Number(C.nutrimix_offer_old_price)||0,images:C.nutrimix_offer_image?[C.nutrimix_offer_image]:[]};
  if(!p.name||p.price<=0){toast.error("Popup Product-এর নাম ও দাম সেট করুন");return;}
  try{
    if(!landingCheckoutSessionRef.current)landingCheckoutSessionRef.current=crypto.randomUUID();
    const seedItem={id:selected.product_id,name:selected.name,price:selected.price,quantity:1};
    const nutrimixItem={id:p.id,name:p.name,price:p.price,quantity:1};
    if(!landingInitiateCheckoutRef.current){landingInitiateCheckoutRef.current=true;trackInitiateCheckout([seedItem],total);}
    const intent=await runCreateLandingIntent({data:{checkout_session_id:landingCheckoutSessionRef.current,customer_name:form.name,customer_phone:normalizeBdPhone(form.phone),customer_address:form.address,delivery_fee:deliveryFee,seed_items:[seedItem],nutrimix_item:nutrimixItem,notes:form.note||null,alternative_phone:form.altPhone||null,...getFbContext()}});
    landingIntentIdRef.current=intent.id;
    setNutrimix(p);setNutrimixOpen(true);
  }catch(error){landingInitiateCheckoutRef.current=false;notifyOrderError(error)}
 };
 const placeWithNutrimix=async(include:boolean)=>{
  setNutrimixOpen(false);
  if(orderInFlightRef.current)return;
  if(!landingIntentIdRef.current)return;
  orderInFlightRef.current=true;
  setSubmitting(true);
  try{
   const order=await runFinalizeLandingIntent({data:{intent_id:landingIntentIdRef.current,include_nutrimix:include,emit_purchase:true,...getFbContext()}});
   const purchaseItems=[{id:selected?.product_id||`addon-${selectedPkg}`,name:selected?.name||"Seed",price:selected?.price||0,quantity:1},...(include&&nutrimix?[{id:nutrimix.id,name:nutrimix.name,price:Number(nutrimix.sale_price??nutrimix.price),quantity:1}]:[])];
   const purchaseTotal=purchaseItems.reduce((sum,item)=>sum+item.price*item.quantity,0)+deliveryFee;
   trackPurchase(purchaseItems,purchaseTotal, order.id, order.marketing_source);
   toast.success(include?"অর্ডার সফল হয়েছে! NUTRIMIX সহ":"অর্ডার সফল হয়েছে!");
   navigate({to:"/order/$id",params:{id:order.id}});
  }catch(error){orderInFlightRef.current=false;notifyOrderError(error);setSubmitting(false)}
 };
 const handleOrderSubmit=async(e:React.FormEvent)=>{if(((C.template as string)==="all-product"||landingBaseSlug(slug)==="seedcombo")&&landingBaseSlug(slug)!=="nutrimix"&&C.nutrimix_popup_enabled!==false){e.preventDefault();if(selected?.product_id){await openNutrimix();return;}/* Older or manually-added landing offers may not yet have a catalog product ID. Do not block checkout: place the selected offer directly, preserving its configured name, price and delivery fee. */await submit(e);return;}await submit(e)};
 const submit=async(e?:React.FormEvent)=>{e?.preventDefault();if(orderCreatedRef.current||orderInFlightRef.current)return;const phoneValidationError=phoneSubmitError(form.phone);if(phoneValidationError){setPhoneErr(phoneValidationError);toast.error(phoneValidationError);phoneRef.current?.focus();phoneRef.current?.scrollIntoView({behavior:"smooth",block:"center"});return}setPhoneErr("");if(form.altPhone&&!isValidBdPhone(form.altPhone)){toast.error(phoneSubmitError(form.altPhone));return}if(!form.name||!form.phone||!form.address)return toast.error("সব তথ্য পূরণ করুন");if(!selected)return toast.error("প্যাকেজ নির্বাচন করুন");orderInFlightRef.current=true;setSubmitting(true);try{const itemId=selected.product_id||`addon-${selectedPkg}`;const items=[{id:itemId,name:selected.name,price:selected.price,quantity:1}];const fbCtx=getFbContext();const order=await runPlaceOrder({data:{customer_name:form.name,customer_phone:normalizeBdPhone(form.phone),customer_address:form.address,delivery_fee:deliveryFee,items,notes:form.note||null,alternative_phone:form.altPhone||null,...fbCtx,source_url:typeof window!=="undefined"?window.location.href:fbCtx.source_url}});orderCreatedRef.current=true;trackPurchase(items.map(i=>({id:String(i.id),name:i.name,price:i.price,quantity:1})),total, order.id, order.marketing_source);toast.success("অর্ডার সফল!");navigate({to:"/order/$id",params:{id:order.id}})}catch(err){orderInFlightRef.current=false;const msg=err instanceof Error?err.message:"অর্ডার করতে সমস্যা হয়েছে";if(msg.includes("Invalid Bangladesh mobile number")||msg.includes("01XXXXXXXXX")){setPhoneErr(PHONE_ERROR);phoneRef.current?.focus();phoneRef.current?.scrollIntoView({behavior:"smooth",block:"center"})}else{notifyOrderError(err)}setSubmitting(false)}};
 const isSeedCombo=landingBaseSlug(slug)==="seedcombo";
 const isManagedSeedComboCopy=slug==="seedcombo-copy-mwanao76"||slug==="48-seed-combo-new";
 const heroGalleryImages=Array.from(new Set([heroImage,...asArr<string>(C.hero_gallery_images),...(!isManagedSeedComboCopy&&landingBaseSlug(slug)==="seedcombo"?asArr<string>(C.gallery_images):[])].filter((image)=>typeof image==="string"&&image.trim())));
 const [heroSlideIndex,setHeroSlideIndex]=useState(0);
 useEffect(()=>{setHeroSlideIndex(0)},[page?.id,heroGalleryImages.length]);
 useEffect(()=>{if(heroGalleryImages.length<2)return;const timer=window.setInterval(()=>setHeroSlideIndex((current)=>(current+1)%heroGalleryImages.length),5000);return()=>window.clearInterval(timer)},[heroGalleryImages.length]);
 
 if(isLoading)return <div className="min-h-screen flex items-center justify-center"><BrandLoader/></div>; if(!page)return <div className="min-h-screen flex items-center justify-center text-muted-foreground">পেজ পাওয়া যায়নি</div>;
 const topBarText=(page as {top_bar_text?:string}).top_bar_text; const cta=page.cta_text||"এখনই অর্ডার করুন"; const brandName=settings.site_name||"Sheikh Seeds"; const brandLogo=settings.logo_url||brandLogoFile; const ctaStyle:React.CSSProperties={background:themeColor}; const discount=regular&&regular>price?Math.round(((regular-price)/regular)*100):0; const rawSteps=(page as {planting_steps?:unknown}|null)?.planting_steps as {seed_table?:unknown}|null|undefined; const editedSeeds=asArr<SeedRow>(rawSteps?.seed_table); const seedTable=asArr<SeedRow>((page as {seed_table?:unknown}|null)?.seed_table); const seeds:SeedRow[]=editedSeeds.length?editedSeeds:(seedTable.length?seedTable:C.seed_table);
 const RedCta=({label}:{label?:string})=><button onClick={scrollToOrder} className="lp-ref-cta"><ShoppingCart className="w-5 h-5 shrink-0"/>{label||C.red_cta_text||"অর্ডার করতে এখানে চাপ দিন"}</button>;
 const fieldLabel=(value:string)=>value.replace(/\s*\*+\s*$/,"");
  
 
 return <div className={`lp-root min-h-screen text-slate-700 ${isSeedCombo?"lp-agri-bg seed-combo-page": "bg-white"} ${isManagedSeedComboCopy?"seedcombo-copy-smooth":""} ${(slug==="48-seed-combo-new"||slug==="seedcombo-copy-mwanao76"||slug==="seedcombo")?"seed48-new-page":""} ${slug==="seedcombo"?"seedcombo-premium-page":""}`} style={{["--lp" as string]:themeColor}}><FacebookPixel eager/><style>{LANDING_CHECKOUT_GROUP_STYLE}</style><style>{REF_STYLE}</style><LandingVisitTracker slug={slug}/>
 {C.show_popup&&<WelcomePopup themeColor={themeColor} logo={brandLogo} brand={brandName} title={C.popup_title} text={C.popup_text} cta={C.popup_cta} mode={landingBaseSlug(slug) === "seedcombo"?C.popup_mode:"text"} image={landingBaseSlug(slug) === "seedcombo"?C.popup_image:""} delay={Number(C.popup_delay)||0} countdownHours={landingBaseSlug(slug) === "seedcombo"?2:undefined} onCta={scrollToOrder}/>} 

  <header className="lp-premium-header sticky top-0 z-30"><div className="container mx-auto px-3 max-w-xl py-1 flex items-center justify-between gap-2"><div className="flex min-w-0 items-center gap-2"><span className="seed-brand-mark"><SafeImage src={toImg(brandLogo)} alt={brandName} width={28} height={28} decoding="async" className="h-7 w-7 shrink-0 rounded-full object-cover bg-white"/></span><div className="leading-tight min-w-0"><div className="font-extrabold text-[14px] text-slate-900 tracking-tight truncate">{brandName}</div>{settings.tagline&&<div className="text-[9px] text-slate-500 truncate">{settings.tagline}</div>}</div></div>{C.show_countdown!==false&&<Countdown themeColor={themeColor} hours={C.countdown_hours} title={C.countdown_title} compact/>}</div></header>
  {topBarText && (rawSteps as { top_bar_enabled?: boolean } | null)?.top_bar_enabled !== false && <div className="text-white text-center text-sm sm:text-base font-extrabold leading-5 py-2 px-3 whitespace-nowrap overflow-hidden text-ellipsis" style={{ background: themeColor, fontFamily: '"Noto Serif Bengali", "Hind Siliguri", serif' }}>{topBarText}</div>}
  <div className="container mx-auto px-4 pt-0 pb-2 max-w-xl space-y-3">
   <Reveal><div className="lp-ref-band"><div className="top-hook"><h1>{(slug==="48-seed-combo-new"||slug==="seedcombo-copy-mwanao76")?<span className="seed48-headline"><span className="seed48-kicker">অফারটা শুধু আজকের জন্য</span><span className="seed48-main">২৪ প্রকার সবজির বীজ কিনলেই সাথে</span><span className="seed48-free">আরও ২৪ প্রকার বীজ <b>সম্পূর্ণ ফ্রি!</b></span><span className="seed48-total"><strong>মোট ৪৮ প্রকার</strong><small>উচ্চফলনশীল সবজির বীজ</small></span></span>:slug==="seedcombo"?<span className="seedcombo-headline"><span className="seedcombo-offer-tag">✦ আজকের বিশেষ অফার ✦</span><span className="seedcombo-title">{String(page.hero_title||page.title).split(/(২৪\s*প্রকার|চব্বিশ\s*প্রকার|24\s*প্রকার)/g).map((part,i)=>/^(২৪\s*প্রকার|চব্বিশ\s*প্রকার|24\s*প্রকার)$/.test(part)?<span key={i} className="seedcombo-title-highlight">{part}</span>:<span key={i}>{part}</span>)}</span><span className="seedcombo-price-panel"><span className="seedcombo-price-label">অফার মূল্য</span><span className="seedcombo-price-value"><span className="currency">৳</span>{bnNum(Math.round(Number(price)||0).toLocaleString("en-US"))}</span>{regular&&regular>price&&<del className="seedcombo-old-price">{bnTaka(regular)}</del>}</span></span>:(()=>{const w=String(page.hero_title||page.title).trim().split(/\s+/);return w.length>2?<><span className="hl-line">{w.slice(0,2).join(" ")}</span><span className="hl-line">{w.slice(2).join(" ")}</span></>:(page.hero_title||page.title)})()}</h1>{slug!=="48-seed-combo-new"&&slug!=="seedcombo-copy-mwanao76"&&slug!=="seedcombo"&&<div className="price-badge">{C.price_prefix} {bnTaka(price)}{C.offer_badge_text&&<div className="ribbon">{C.offer_badge_text}</div>}</div>}<div className="hook-divider"/>{page.hero_subtitle&&(slug==="seedcombo-copy-mwanao76"?<div className="hook-delivery seedcombo-copy-subtitle"><Truck className="seedcombo-copy-subtitle-icon w-4 h-4"/><span className="seedcombo-copy-subtitle-line">সারাদেশে <b className="seedcombo-copy-free-highlight">ডেলিভারি চার্জ সম্পূর্ণ ফ্রি</b></span></div>:<div className="hook-delivery"><Truck className="w-4 h-4"/>{page.hero_subtitle}</div>)}</div></div></Reveal>
 <div className="-mt-4"><RedCta/></div>
  <Reveal><div className="seed-hero-frame relative overflow-hidden">
  <div className="relative aspect-square w-full">
   {heroGalleryImages.map((image,index)=><SafeImage key={image+index} src={toImg(image,{w:900,q:82})} sizes="(max-width: 768px) 100vw, 640px" alt={page.title} width={900} height={900} fetchPriority={index===0?"high":"auto"} loading={index===0?"eager":"lazy"} decoding="async" className={`absolute inset-0 h-full w-full object-cover transition-[opacity,transform] duration-[1800ms] ease-in-out ${index===heroSlideIndex?"opacity-100 scale-100":"opacity-0 scale-[1.025]"}`} />)}
   {heroGalleryImages.length>1&&<div className="absolute bottom-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-black/30 px-3 py-2 backdrop-blur-sm">{heroGalleryImages.map((_,index)=><button key={index} type="button" onClick={()=>setHeroSlideIndex(index)} aria-label={`ইমেজ ${index+1}`} className={`h-1.5 rounded-full transition-all duration-500 ${index===heroSlideIndex?"w-6 bg-white":"w-1.5 bg-white/60"}`} />)}</div>}
  </div>
 </div></Reveal>
  {isSeedCombo&&<><div className="mt-3"><RedCta/></div><div className="seed-trust-strip" aria-label="গ্যারান্টি কার্ড ও চাষের গাইডলাইন"><div className="seed-trust-guarantee" role="note"><div className="seed-trust-guarantee-kicker text-[13px] sm:text-sm font-extrabold text-emerald-700">🌿 প্রতিটি অর্ডারের সাথে</div><div className="seed-trust-guarantee-title mt-1 text-[18px] sm:text-[21px] font-black leading-snug text-emerald-900">গ্যারান্টি কার্ড ও চাষের গাইডলাইন পাবেন</div><p className="mt-1.5 text-[13px] sm:text-sm font-medium leading-relaxed text-slate-600">বীজ থেকে সুস্থ চারা তৈরির ধাপে ধাপে নির্দেশনা দেওয়া থাকবে।</p></div></div></>}
 {C.gallery_images.length>0&&<Reveal><div className="space-y-3">{C.gallery_images.map((g,i)=><SafeImage key={g+i} src={toImg(g,{w:900,q:80})} alt={`${page.title} ${i+1}`} loading="lazy" decoding="async"  className="w-full rounded-2xl border-[3px] border-white object-cover shadow-[0_6px_24px_-12px_rgba(6,78,59,0.35)]"/>)}</div></Reveal>}
 {(C.gift_title_1||C.gift_title_2||C.gift_image)&&<Reveal>{C.gift_cta_text&&<RedCta label={C.gift_cta_text}/>}<div className="mt-4 rounded-2xl bg-white border border-emerald-100 p-4 text-center"><div className="text-[20px] sm:text-[24px] font-extrabold text-emerald-800 leading-snug">{C.gift_title_1} <span className="text-orange-600">{C.gift_title_2}</span></div>{C.gift_subtitle&&<p className="text-[13px] text-slate-500 mt-1.5">{C.gift_subtitle}</p>}{C.gift_image&&<SafeImage src={toImg(C.gift_image,{w:800,q:80})} alt={`${C.gift_title_1} ${C.gift_title_2}`.trim()} width={800} height={800} loading="lazy" decoding="async"  className="mt-3 w-full rounded-xl object-cover"/>}{C.gift_bullets.length>0&&<div className="grid grid-cols-2 gap-2 mt-3 text-left">{C.gift_bullets.map(t=><div key={t} className="flex items-start gap-1.5 rounded-lg bg-emerald-50/70 px-2.5 py-2"><Check className="w-3.5 h-3.5 mt-0.5 shrink-0 text-emerald-600" strokeWidth={3}/><span className="text-[12px] font-medium text-emerald-900 leading-snug">{t}</span></div>)}</div>}<div className="mt-4"><RedCta/></div></div></Reveal>}
   {isSeedCombo&&<div className="my-3 flex items-center gap-2.5 px-5" aria-hidden="true"><span className="h-px flex-1 bg-gradient-to-r from-transparent via-emerald-300/80 to-emerald-200/70"/><span className="rounded-full border border-emerald-100 bg-emerald-50/90 px-2.5 py-1 text-[11px] leading-none text-emerald-700 shadow-sm">🌿</span><span className="h-px flex-1 bg-gradient-to-l from-transparent via-emerald-300/80 to-emerald-200/70"/></div>}
   <Reveal><div className="seedcombo-items-premium seedcombo-items-react" aria-label="Seed Combo contents"><div className="seedcombo-items-head"><div className="seedcombo-items-kicker">🌱 PREMIUM SEED COLLECTION</div><h2 className="seedcombo-items-title">{C.seed_title || "২৪ প্রকার বীজ এক কম্বোতেই 🌿"}</h2><p className="seedcombo-items-sub">প্রতিটি বীজের নাম ও পরিমাণ এক নজরে</p></div><div className="seedcombo-items-grid">{seeds.slice(0,24).map((sd,i)=><article key={sd.name+i} onClick={()=>{setSeedPulse(i);window.setTimeout(()=>setSeedPulse(v=>v===i?null:v),420)}} className={`seedcombo-item-card is-visible ${seedPulse===i?"is-clicked":""}`} style={{animationDelay:`${Math.min(i*35,420)}ms`}} role="button" tabIndex={0} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();setSeedPulse(i);window.setTimeout(()=>setSeedPulse(v=>v===i?null:v),420)}}}><div className="seedcombo-item-img-wrap">{sd.image?<SafeImage className="seedcombo-item-img" src={toImg(sd.image,{w:180,q:82})} alt={sd.name} width={180} height={148} loading={i<4?"eager":"lazy"} fetchPriority={i<4?"high":"auto"} decoding="async" onLoad={markImgLoaded} />:<div className="seedcombo-item-placeholder">🌱</div>}</div><div className="seedcombo-item-name">{sd.name}</div><span className="seedcombo-item-qty">{sd.qty}</span></article>)}</div></div></Reveal>
  <div className="seed-quality-note" role="note" aria-label="বীজের মান যাচাই ও প্রতারণা থেকে সতর্কতা"><div className="seed-quality-note-title">🌱 বীজ কিনুন মান যাচাই করে</div><p>কম দামে বীজ কম্বোর অফার দেখেই অর্ডার করবেন না। কিছু অসাধু বিক্রেতা “কম্বো ফ্রি” বলে অতিরিক্ত ডেলিভারি চার্জ নিয়ে মাত্র ১০–২০ টাকার বা অল্প পরিমাণের নিম্নমানের বীজ পাঠিয়ে প্রতারণা করছে। তাই বীজের <b>ধরন, পরিমাণ, মান ও ডেলিভারিসহ মোট দাম</b> যাচাই করে অর্ডার করুন। {isManagedSeedComboCopy ? "আমাদের ৪৮ প্রকার বীজের সাথে থাকছে" : "আমাদের ২৪ প্রকার বীজের সাথে থাকছে"} <b>গ্যারান্টি কার্ড ও চারা তৈরির গাইডলাইন</b>। <b>কোনো অগ্রিম নয়</b>—পণ্য হাতে পেয়ে টাকা পরিশোধ করুন।</p></div>
  {slug === "seedcombo-copy-mwanao76" && ((C.customer_review_title ?? "").trim() || reviewImages.length > 0) && (
   <section aria-label="কাস্টমার রিভিউ" className="mx-auto mb-2 mt-3 w-full max-w-3xl px-2">
    {(C.customer_review_title ?? "").trim() && <h2 className="mb-2 text-center text-base font-extrabold leading-snug text-slate-900"><span className="inline-block rounded-lg bg-yellow-300 px-3 py-1.5 shadow-sm ring-1 ring-yellow-400/60">{C.customer_review_title}</span></h2>}
    {reviewImages.length > 0 && <div className="relative overflow-hidden rounded-2xl border border-emerald-200/90 bg-white p-1.5 shadow-[0_8px_24px_-16px_rgba(15,23,42,0.45)] ring-1 ring-slate-200/80">
      <div ref={reviewTrackRef} onScroll={(event)=>{const el=event.currentTarget;const next=Math.round(el.scrollLeft/Math.max(el.clientWidth,1));setReviewSlide(Math.min(Math.max(next,0),reviewImages.length-1));}} className="flex snap-x snap-mandatory overflow-x-auto overscroll-x-contain scroll-smooth rounded-xl [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
       {reviewImages.map((image,index)=><div key={`${image}-${index}`} className="flex w-full shrink-0 snap-center items-center justify-center rounded-xl border border-slate-200/80 bg-gradient-to-br from-slate-50 to-white p-1.5">
        <SafeImage src={image} alt={`কাস্টমার রিভিউ ${index+1}`} loading={index===0?"eager":"lazy"} decoding="async" className="mx-auto block h-auto max-h-[390px] w-auto max-w-full rounded-lg object-contain" style={{width:"auto",height:"auto",maxWidth:"100%"}} />
       </div>)}
      </div>
      {reviewImages.length>1 && <>
       <button type="button" aria-label="আগের রিভিউ" onClick={()=>{const next=(reviewSlide-1+reviewImages.length)%reviewImages.length;setReviewSlide(next);const el=reviewTrackRef.current?.children.item(next) as HTMLElement|null;if(el)reviewTrackRef.current?.scrollTo({left:el.offsetLeft,behavior:"smooth"});}} className="absolute left-3 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full border border-white/80 bg-white/90 text-slate-700 shadow-md backdrop-blur transition hover:bg-white">‹</button>
       <button type="button" aria-label="পরের রিভিউ" onClick={()=>{const next=(reviewSlide+1)%reviewImages.length;setReviewSlide(next);const el=reviewTrackRef.current?.children.item(next) as HTMLElement|null;if(el)reviewTrackRef.current?.scrollTo({left:el.offsetLeft,behavior:"smooth"});}} className="absolute right-3 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full border border-white/80 bg-white/90 text-slate-700 shadow-md backdrop-blur transition hover:bg-white">›</button>
       <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-white/70 bg-slate-900/45 px-2.5 py-1.5 backdrop-blur-sm">
        {reviewImages.map((_,index)=><button key={index} type="button" aria-label={`রিভিউ ${index+1}`} onClick={()=>{setReviewSlide(index);const el=reviewTrackRef.current?.children.item(index) as HTMLElement|null;if(el)reviewTrackRef.current?.scrollTo({left:el.offsetLeft,behavior:"smooth"});}} className={`h-1.5 rounded-full transition-all ${reviewSlide===index?"w-5 bg-white":"w-1.5 bg-white/60"}`} />)}
       </div>
      </>}
     </div>}
   </section>
  )}
  <section id="order" ref={orderSectionRef} className="seed-checkout-section scroll-mt-4 !mt-5"><form id="lp-order-form" onSubmit={handleOrderSubmit} className="seed-checkout-card">
   <div className="seed-checkout-block seed-checkout-details"><div className="seed-checkout-heading"><span>১</span><h2>আপনার তথ্য দিন</h2></div><div className="seed-checkout-fields"><label><b>{fieldLabel(C.name_label)} <i>*</i></b><span className="seed-checkout-input"><User/><input required value={form.name} onChange={e=>setForm({...form,name:e.target.value})} placeholder={isSeedCombo?"আপনার নাম লিখুন":"আপনার পুরো নাম"}/></span></label><label><b>{fieldLabel(C.phone_label)} <i>*</i></b><span className={`seed-checkout-input ${phoneErr?"is-error":""}`}><Phone/><input ref={phoneRef} required type="tel" inputMode="numeric" maxLength={11} value={form.phone} onChange={e=>{const v=toAsciiDigits(e.target.value).replace(/[^\d]/g,"").slice(0,11);setForm({...form,phone:v});setPhoneErr(p=>p&&isValidBdPhone(v)?"":p)}} aria-invalid={Boolean(phoneErr)} placeholder="01XXXXXXXXX"/></span>{phoneErr&&<small>{phoneErr}</small>}</label><label><b>{fieldLabel(C.address_label)} <i>*</i></b><span className="seed-checkout-input seed-checkout-address"><MapPin/><textarea required rows={3} value={form.address} onChange={e=>setForm({...form,address:e.target.value})} placeholder="গ্রাম/এলাকা, থানা, জেলা"/></span></label></div></div>
   <div className="seed-checkout-block"><LpOptionalOrderFields altPhone={form.altPhone} note={form.note} onAltPhoneChange={value=>setForm(current=>({...current,altPhone:value}))} onNoteChange={value=>setForm(current=>({...current,note:value}))} themeColor={themeColor}/></div>
   <div className="seed-checkout-block"><div className="seed-checkout-heading"><span>২</span><h2>অফার সিলেক্ট করুন</h2></div><div className="seed-checkout-offers">{packages.map((p,i)=>{const active=selectedPkg===i;return <Button type="button" variant="outline" key={i} onClick={()=>setSelectedPkg(i)} className={`seed-checkout-offer ${active?"is-selected":""}`}><span className="seed-checkout-radio">{active&&<Check/>}</span>{p.image&&<SafeImage src={toImg(p.image,{w:140,q:78})} alt="" width={58} height={58} loading="lazy" decoding="async"/>}<span className="seed-checkout-offer-copy"><strong className="break-words whitespace-normal">{p.label}</strong><small>{p.delivery_fee===0?"ফ্রি ডেলিভারি":`ডেলিভারি ${taka(p.delivery_fee)}`}</small></span><span className="seed-checkout-offer-price"><strong>{taka(p.price)}</strong>{p.old&&p.old>p.price&&<del>{taka(p.old)}</del>}{p.badge&&<em>{p.badge}</em>}</span></Button>})}</div></div>
   <div className="seed-checkout-block"><div className="seed-checkout-heading"><span>৩</span><h2>পেমেন্ট ও অর্ডার</h2></div><div className="seed-checkout-payment"><Wallet/><span><strong>ক্যাশ অন ডেলিভারি</strong><small>পণ্য হাতে পেয়ে টাকা দিন</small></span><Check/></div><div className="seed-checkout-summary"><div><span>পণ্যের মূল্য</span><b>{taka(subtotal)}</b></div><div><span>ডেলিভারি</span><b>{deliveryFee===0?"ফ্রি":taka(deliveryFee)}</b></div><div><strong>সর্বমোট</strong><b>{taka(total)}</b></div></div></div>
   <Button type="submit" disabled={submitting} className="seed-checkout-submit"><ShieldCheck/>{submitting?"অর্ডার হচ্ছে...":`${C.submit_text} — ${taka(total)}`}</Button>
  </form></section>
 </div><div className="lp-footer-wrap"><Footer/></div>
 <div className={`fixed bottom-0 left-0 right-0 z-40 transition-all duration-300 ${formInView?"bg-transparent px-3 pt-0 pb-[calc(env(safe-area-inset-bottom,0px)+2px)] pointer-events-none":"bg-white/95 backdrop-blur border-t border-emerald-100 px-3 pt-1 pb-[calc(env(safe-area-inset-bottom,0px)+2px)]"}`}><div className="container mx-auto max-w-2xl">{!formInView?<div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3"><div className="leading-tight min-w-0"><div className="text-[12px] font-bold text-slate-900 truncate">{selected?.name??brandName}</div><div className="flex items-baseline gap-1.5">{regular&&regular>price&&<span className="text-[12px] line-through text-slate-400">{bnTaka(regular)}</span>}<span className="font-extrabold text-[17px]" style={{color:themeColor}}>{bnTaka(subtotal)}</span></div></div><div className="flex items-center gap-2.5 shrink-0"><button onClick={scrollToOrder} style={ctaStyle} className="lp-pulse shrink-0 text-white px-6 py-3 rounded-xl font-extrabold text-[15px] flex items-center justify-center gap-2 transition hover:brightness-95"><ShoppingCart className="w-[18px] h-[18px]"/>{cta}</button></div></div>:<div className="pointer-events-auto"><button type={((C.template as string)==="all-product"||landingBaseSlug(slug)==="seedcombo")&&C.nutrimix_popup_enabled!==false?"button":"submit"} form={((C.template as string)==="all-product"||landingBaseSlug(slug)==="seedcombo")&&C.nutrimix_popup_enabled!==false?undefined:"lp-order-form"} onClick={((C.template as string)==="all-product"||landingBaseSlug(slug)==="seedcombo")&&C.nutrimix_popup_enabled!==false?openNutrimix:undefined} disabled={submitting} className="lp-confirm-cta"><ShieldCheck className="w-[18px] h-[18px]"/>{submitting?"অর্ডার হচ্ছে...":<>অর্ডার টি কনফার্ম করুন <span className="lp-confirm-amount">{taka(total)}</span></>}</button></div>}</div></div>
 {((C.template as string)==="all-product"||landingBaseSlug(slug)==="seedcombo")&&landingBaseSlug(slug)!=="nutrimix"&&C.nutrimix_popup_enabled!==false&&nutrimixOpen&&nutrimix&&<SeedComboNutrimixPopup product={nutrimix} seedName={selected?.name||"২৪ প্রকার সবজির বীজ কম্বো"} seedPrice={Number(selected?.price||price)} seedDeliveryFee={Number(selected?.delivery_fee??defaultDelivery)} onChoice={placeWithNutrimix} popupHeading={C.nutrimix_popup_heading} popupDescription={C.nutrimix_popup_description} popupAcceptText={C.nutrimix_popup_accept_text} popupDeclineText={C.nutrimix_popup_decline_text} displayName={slug==="seedcombo-copy-mwanao76"||slug==="48-seed-combo-new"?"NUTRIMIX অনুখাদ্য":undefined}/>} 
 </div>}
function renderPopupText(text:string,mode:"heading"|"description"){const parts=text.split(/(৳[0-9০-৯,]+|“অনুখাদ্য”)/g);return parts.map((part,i)=>{if(/^৳[0-9০-৯,]+$/.test(part))return <span key={i} className="font-black text-amber-300">{part}</span>;if(part==="“অনুখাদ্য”")return <span key={i} className={mode==="heading"?"text-amber-300":"font-black text-white"}>{part}</span>;return <span key={i}>{part}</span>})}
const NUTRIMIX_BUTTON_STYLE = `
.lp-nutrimix-accept{position:relative;isolation:isolate;overflow:hidden;background:linear-gradient(110deg,#047857 0%,#059669 38%,#16a34a 72%,#22c55e 100%) !important;box-shadow:0 10px 26px -10px rgba(5,150,105,.9),0 0 0 1px rgba(255,255,255,.16) inset,0 2px 0 rgba(255,255,255,.18) inset;animation:lpNutrimixAcceptGlow 2.4s ease-in-out infinite;transition:transform .2s cubic-bezier(.22,1,.36,1),box-shadow .2s ease,filter .2s ease;color:#fff !important}
.lp-nutrimix-accept::before{content:"";position:absolute;inset:2px;border-radius:11px;border:1px solid rgba(255,255,255,.18);pointer-events:none}
.lp-nutrimix-accept::after{content:"";position:absolute;top:-20%;bottom:-20%;left:-45%;width:32%;background:linear-gradient(105deg,transparent,rgba(255,255,255,.62),transparent);transform:skewX(-18deg);animation:lpNutrimixAcceptShine 3.2s ease-in-out infinite;pointer-events:none}
.lp-nutrimix-accept:hover{transform:translateY(-2px);filter:brightness(1.06);box-shadow:0 16px 30px -10px rgba(5,150,105,.95),0 0 0 2px rgba(52,211,153,.16)}
.lp-nutrimix-accept:active{transform:scale(.985)}
.lp-nutrimix-accept>*{position:relative;z-index:1}
@keyframes lpNutrimixAcceptGlow{0%,100%{box-shadow:0 10px 26px -10px rgba(5,150,105,.78),0 0 0 1px rgba(255,255,255,.14) inset}50%{box-shadow:0 13px 30px -9px rgba(5,150,105,.95),0 0 0 2px rgba(52,211,153,.18)}}
@keyframes lpNutrimixAcceptShine{0%,18%{left:-45%}44%,100%{left:125%}}
.lp-nutrimix-decline{position:relative;overflow:hidden;isolation:isolate;background:#fef2f2 !important;color:#dc2626 !important;border-color:#fecaca !important;animation:lpNutrimixDeclinePulse 2.8s ease-in-out infinite;box-shadow:0 8px 18px -12px rgba(239,68,68,.65),0 0 0 1px rgba(248,113,113,.12);transition:transform .2s cubic-bezier(.22,1,.36,1),box-shadow .2s ease,background-color .2s ease,border-color .2s ease}
.lp-nutrimix-decline::after{content:"";position:absolute;inset:0;z-index:-1;background:linear-gradient(105deg,transparent 25%,rgba(255,255,255,.72) 48%,transparent 70%);transform:translateX(-130%) skewX(-16deg);animation:lpNutrimixDeclineShine 3.6s ease-in-out infinite;pointer-events:none}
.lp-nutrimix-decline:hover{transform:translateY(-1px);border-color:#fca5a5 !important;background:#fff1f2 !important;box-shadow:0 12px 24px -12px rgba(239,68,68,.7),0 0 0 2px rgba(248,113,113,.1)}
.lp-nutrimix-decline:active{transform:scale(.985)}
@keyframes lpNutrimixDeclinePulse{0%,100%{box-shadow:0 8px 18px -12px rgba(239,68,68,.55),0 0 0 1px rgba(248,113,113,.10)}50%{box-shadow:0 10px 22px -11px rgba(239,68,68,.72),0 0 0 2px rgba(248,113,113,.16)}}
@keyframes lpNutrimixDeclineShine{0%,18%{transform:translateX(-130%) skewX(-16deg)}42%,100%{transform:translateX(130%) skewX(-16deg)}}
@media(prefers-reduced-motion:reduce){.lp-nutrimix-accept,.lp-nutrimix-accept::after,.lp-nutrimix-decline,.lp-nutrimix-decline::after{animation:none!important}}
`;
export function SeedComboNutrimixPopup({product,seedName,seedPrice,seedDeliveryFee,onChoice,onClose,popupHeading,popupDescription,popupAcceptText,popupDeclineText,displayName}:{product:any;seedName:string;seedPrice:number;seedDeliveryFee:number;onChoice:(v:boolean)=>void;onClose?:()=>void;popupHeading?:string;popupDescription?:string;popupAcceptText?:string;popupDeclineText?:string;displayName?:string}){const completed=useRef(false);const price=Number(product.sale_price??product.price);const oldPrice=Number(product.old_price)||0;const saving=Math.max(0,oldPrice-price);const combinedProducts=Number(seedPrice||0)+price;const totalWithDelivery=combinedProducts+Number(seedDeliveryFee||0);const choose=useCallback((v:boolean)=>{if(completed.current)return;completed.current=true;onChoice(v)},[onChoice]);useEffect(()=>{let hiddenTimer:number|undefined;const maxTimer=window.setTimeout(()=>choose(false),120000);const onPageHide=()=>{window.setTimeout(()=>choose(false),3000)};const onVisibilityChange=()=>{if(document.visibilityState==="hidden"){if(hiddenTimer===undefined){hiddenTimer=window.setTimeout(()=>choose(false),3000)}}else if(hiddenTimer!==undefined){window.clearTimeout(hiddenTimer);hiddenTimer=undefined}};window.addEventListener("pagehide",onPageHide);document.addEventListener("visibilitychange",onVisibilityChange);return()=>{window.clearTimeout(maxTimer);window.removeEventListener("pagehide",onPageHide);document.removeEventListener("visibilitychange",onVisibilityChange);if(hiddenTimer!==undefined)window.clearTimeout(hiddenTimer)}},[choose]);return <><style>{NUTRIMIX_BUTTON_STYLE}</style><div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/80 px-2.5 py-2 backdrop-blur-[3px]" role="dialog" aria-modal="true" aria-label="বিশেষ অফার"><div className="relative w-full max-w-[340px] overflow-hidden rounded-[21px] border border-white/80 bg-white shadow-[0_28px_90px_-28px_rgba(0,0,0,.72)]" style={{fontFamily:"Hind Siliguri, Noto Sans Bengali, sans-serif"}}><button type="button" onClick={()=>{if(completed.current)return;choose(false)}} aria-label="বন্ধ করুন" className="absolute right-2.5 top-2.5 z-30 grid h-8 w-8 place-items-center rounded-full bg-white/95 text-slate-500 shadow-md ring-1 ring-slate-200 active:scale-95"><X className="h-4 w-4"/></button><div className="relative overflow-hidden bg-gradient-to-br from-emerald-950 via-emerald-800 to-emerald-700 px-3.5 pb-3 pt-3 text-white"><div className="pointer-events-none absolute -right-10 -top-14 h-32 w-32 rounded-full bg-emerald-400/20 blur-2xl"/><div className="pointer-events-none absolute -left-10 bottom-[-70px] h-36 w-36 rounded-full bg-amber-300/10 blur-2xl"/><div className="relative pr-7"><h3 className="whitespace-nowrap text-[19px] font-black leading-[1.18] tracking-tight" style={{fontFamily:"Noto Serif Bengali, Hind Siliguri, serif"}}>{renderPopupText(popupHeading||"বীজ কম্বোর সাথে “অনুখাদ্য” নিন 🌱","heading")}</h3><p className="mt-1 text-[11.5px] font-semibold leading-[1.5] text-emerald-50">{renderPopupText(popupDescription||"২৪ প্রকার সবজির বীজের সাথে ৳২০০ যোগ করেই গাছের নিয়মিত পরিচর্যার জন্য 🎁“অনুখাদ্য” /NUTRIMIX - নিয়ে নিন। যা গাছে ব্যবহার করলে সব সমস্যা সমাধান হয়ে যাবে","description")}</p></div></div><div className="p-2.5"><div className="relative rounded-2xl border border-emerald-100 bg-gradient-to-br from-emerald-50 to-white p-2 shadow-sm"><div className="flex items-center gap-2"><div className="relative shrink-0"><div className="grid h-[66px] w-[66px] place-items-center overflow-hidden rounded-[14px] bg-white ring-2 ring-white shadow-[0_8px_18px_-10px_rgba(6,78,59,.55)]"><SafeImage src={toImg(product.images?.[0]||"/placeholder.svg",{w:180,q:90})} alt={product.name||"Nutrimix"} className="h-full w-full object-cover"/></div></div><div className="min-w-0 flex-1"><b className="block text-[14.5px] font-black leading-[1.25] text-slate-900">{displayName||product.name}</b><div className="mt-0.5 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5"><span className="text-[20px] font-black leading-none text-emerald-700">{bnTaka(price)}</span>{oldPrice>price&&<del className="text-[10px] font-bold text-slate-400">{bnTaka(oldPrice)}</del>}{saving>0&&<span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[8px] font-black text-amber-800">সাশ্রয় {bnTaka(saving)}</span>}</div></div></div><div className="mt-1.5 grid grid-cols-3 gap-1 text-center text-[8.5px] font-bold text-emerald-800"><div className="rounded-lg bg-white px-1 py-1 ring-1 ring-emerald-100">🌿 গাছ পুষ্টি পাবে</div><div className="rounded-lg bg-white px-1 py-1.5 ring-1 ring-emerald-100">💚 গ্রোথ বৃদ্ধি হবে</div><div className="rounded-lg bg-white px-1 py-1.5 ring-1 ring-emerald-100">📦 একই অর্ডারে</div></div></div><div className="mt-1 rounded-xl bg-amber-50 px-2.5 py-2 text-center text-[9.5px] font-semibold leading-[1.45] text-amber-950 ring-1 ring-amber-100">এটা ব্যবহার করলে গাছে দ্বিগুণ ফলন হবে। রোগ প্রতিরোধ ক্ষমতা বৃদ্ধি পাবে, গাছের পাতা সবুজ হবে এবং গাছের গ্রোথ বাড়বে ইনশাআল্লাহ</div><button type="button" onClick={()=>choose(true)} className="lp-nutrimix-accept mt-1.5 flex min-h-[42px] w-full items-center justify-center gap-1 overflow-hidden whitespace-nowrap rounded-[13px] px-3 py-2 text-[15px] font-extrabold text-white ring-1 ring-emerald-400/30" style={{fontFamily:"Noto Serif Bengali, Hind Siliguri, Noto Sans Bengali, serif",fontWeight:800,letterSpacing:"-.02em"}}>{popupAcceptText||"🎁 ২৪ প্রকার বীজ কম্বোর সাথে অনুখাদ্যও নিন"} — মোট {bnTaka(totalWithDelivery)} <span className="ml-0.5 text-amber-200">→</span></button><button type="button" onClick={()=>choose(false)} className="lp-nutrimix-decline mt-1.5 flex min-h-[42px] w-full items-center justify-center gap-1 rounded-[13px] border border-red-200 bg-red-50 px-3 py-2 text-[13px] font-black text-red-600 ring-1 ring-red-100">{popupDeclineText||"না, শুধু ২৪ প্রকার বীজই নিবো"}</button><p className="mt-0.5 text-center text-[8px] font-semibold text-slate-400">নিশ্চিন্তে অর্ডার করুন, আমরা কল দিয়ে কনফার্ম করবো</p></div></div></div></>}
function Reveal({children}:{children:React.ReactNode}){const ref=useRef<HTMLDivElement|null>(null);const[shown,setShown]=useState(true);useEffect(()=>{const el=ref.current;if(!el||typeof IntersectionObserver==="undefined")return;const belowFold=el.getBoundingClientRect().top>window.innerHeight*.88;if(!belowFold)return;setShown(false);const obs=new IntersectionObserver(([e])=>{if(e.isIntersecting){setShown(true);obs.disconnect()}},{rootMargin:"0px 0px -5% 0px"});obs.observe(el);const fallback=window.setTimeout(()=>setShown(true),1600);return()=>{window.clearTimeout(fallback);obs.disconnect()}},[]);return <section ref={ref} className={shown?"lp-reveal lp-reveal-in":"lp-reveal"}>{children}</section>}
function Countdown({themeColor,hours=3,title,compact}:{themeColor:string;hours?:number;title?:string;compact?:boolean}){const secs=Math.max(1,Math.round((Number(hours)||3)*3600));const[left,setLeft]=useState(secs);useEffect(()=>{const KEY="lp-offer-deadline";let deadline=Number(localStorage.getItem(KEY)||0);if(!deadline||deadline<Date.now()){deadline=Date.now()+secs*1000;localStorage.setItem(KEY,String(deadline))}const tick=()=>setLeft(Math.max(0,Math.round((deadline-Date.now())/1000)));tick();const id=setInterval(tick,1000);return()=>clearInterval(id)},[secs]);const pad=(n:number)=>String(n).padStart(2,"0");const parts=[{v:pad(Math.floor(left/3600)),l:"ঘণ্টা"},{v:pad(Math.floor((left%3600)/60)),l:"মিনিট"},{v:pad(left%60),l:"সেকেন্ড"}];if(compact)return <div className="lp-hdr-timer shrink-0"><span className="lp-hdr-timer-note">⏳ অফার শেষ হতে বাকি</span><div className="lp-hdr-timer-row">{parts.map((p,i)=><div key={p.l} className="flex items-center gap-1">{i>0&&<i>:</i>}<div><b>{p.v}</b><em>{p.l}</em></div></div>)}</div></div>;
 return <div className="cute-timer-container"><p className="timer-label">{title||"অফারটি শেষ হতে আর মাত্র..."}</p><div className="timer-display">{parts.map((p,i)=><div key={p.l} className="flex items-start" style={{gap:"8px"}}>{i>0&&<div className="time-separator">:</div>}<div className="time-part"><span>{p.v}</span><label>{p.l}</label></div></div>)}</div></div>}
function LandingVisitTracker({slug}:{slug:string}){useEffect(()=>{trackVisit(`/landing/${slug}`)},[slug]);return null}
function WelcomePopup({themeColor,logo,brand,title,text,cta,mode,image,delay,countdownHours,onCta}:{themeColor:string;logo:string;brand:string;title:string;text:string;cta:string;mode:"text"|"image";image:string;delay:number;countdownHours?:number;onCta?:()=>void}){
 const[open,setOpen]=useState(false); const[offerLeft,setOfferLeft]=useState(0);
 const close=useCallback(()=>{setOpen(false)},[]);
 useEffect(()=>{
  const wait=Math.max(Number(delay)||0,1800);
  const t=setTimeout(()=>setOpen(true),wait);
  return()=>clearTimeout(t);
 },[delay]);
 useEffect(()=>{
  if(!open||!countdownHours)return;
  const autoCloseTimer=window.setTimeout(()=>setOpen(false),10000);
  return()=>window.clearTimeout(autoCloseTimer);
 },[open,countdownHours]);
 useEffect(()=>{
  if(!open||!countdownHours)return;
  const key="seedcombo-welcome-offer-deadline";
  const duration=Math.max(1,Math.round(Number(countdownHours)*3600));
  let deadline=Number(localStorage.getItem(key)||0);
  if(!deadline||deadline<Date.now()){deadline=Date.now()+duration*1000;localStorage.setItem(key,String(deadline))}
  const tick=()=>setOfferLeft(Math.max(0,Math.round((deadline-Date.now())/1000)));
  tick(); const id=setInterval(tick,1000); return()=>clearInterval(id);
 },[open,countdownHours]);
 useEffect(()=>{
  if(!open)return;
  const onKey=(e:KeyboardEvent)=>{if(e.key==="Escape")close()};
  window.addEventListener("keydown",onKey);
  return()=>window.removeEventListener("keydown",onKey);
 },[open,close]);
 if(!open)return null;
  const imageMode=mode==="image"&&!!image;
  const CloseBtn=({dark}:{dark?:boolean})=><button onClick={close} aria-label="বন্ধ করুন" className={`absolute right-2.5 top-2.5 z-20 grid h-12 w-12 place-items-center rounded-full shadow-xl ring-2 transition active:scale-95 ${dark?"bg-rose-500 text-white ring-rose-300 hover:bg-rose-600":"bg-rose-500 text-white ring-rose-300 hover:bg-rose-600"}`}><X className="w-7 h-7" strokeWidth={3}/></button>;
   return <div className="seed-popup fixed inset-0 z-[60] flex items-center justify-center p-4" role="dialog" aria-modal="true">
    <button aria-label="বন্ধ করুন" onClick={close} className="seed-popup-backdrop absolute inset-0 animate-fade-in"/>
   {imageMode
     ?<div className="seed-popup-panel seed-popup-image relative w-full max-w-sm animate-scale-in"><CloseBtn dark/><SafeImage src={toImg(image)} alt={title||brand} className="block max-h-[72vh] w-full object-contain"/></div>
     :<div className={`seed-popup-panel relative w-full text-center animate-scale-in overflow-hidden ${countdownHours?"seed-popup-guarantee max-w-[350px] p-4 pt-6":"max-w-sm p-6 pt-8"}`} style={{["--popup-theme" as string]:themeColor,fontFamily:"Noto Serif Bengali, Hind Siliguri, serif"}}><Leaf className="absolute -left-4 -top-4 w-24 h-24 opacity-10"/><Sprout className="absolute -right-5 -bottom-6 w-28 h-28 opacity-10"/><CloseBtn/><div className={`relative flex flex-col items-center ${countdownHours?"gap-2.5":"gap-3"}`}><span className={`seed-popup-logo grid place-items-center rounded-full ${countdownHours?"h-14 w-14":"w-16 h-16"}`}><SafeImage src={toImg(logo)} alt={brand} className={`${countdownHours?"h-10 w-10":"w-12 h-12"} rounded-full object-cover`}/></span><h3 className="seed-popup-title text-[22px] font-extrabold tracking-tight">{title}</h3><p className="seed-popup-copy text-[14px] leading-relaxed">{countdownHours && text === "আমাদের কাছ থেকে বীজ কিনলেই পাবেন গ্যারান্টি কার্ড এবং বীজ থেকে চারা তৈরির সম্পূর্ণ গাইডলাইন" ? <>আমাদের কাছ থেকে বীজ কিনলেই পাবেন <strong>গ্যারান্টি কার্ড</strong> এবং বীজ থেকে চারা তৈরির <strong>সম্পূর্ণ গাইডলাইন</strong></> : text}</p>{countdownHours&&<div className="seed-popup-countdown w-full"><div className="seed-popup-countdown-title">⏳ অফার শেষ হতে বাকি</div><div className="seed-popup-countdown-time"><span><b>{String(Math.floor(offerLeft/3600)).padStart(2,"0")}</b><small>ঘণ্টা</small></span><i>:</i><span><b>{String(Math.floor((offerLeft%3600)/60)).padStart(2,"0")}</b><small>মিনিট</small></span><i>:</i><span><b>{String(offerLeft%60).padStart(2,"0")}</b><small>সেকেন্ড</small></span></div></div>}<button onClick={()=>{close();window.setTimeout(()=>onCta?.(),80)}} className="seed-popup-cta mt-1 w-full px-6 py-3 font-extrabold text-[16px] transition">{cta}</button><div className="seed-popup-proof inline-flex items-center gap-1.5 text-[11px] font-semibold"><ShieldCheck className="w-3.5 h-3.5"/> ১০০% অরিজিনাল বীজের নিশ্চয়তা</div></div></div>}
  </div>
}