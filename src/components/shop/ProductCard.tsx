import { SafeImage } from "@/components/SafeImage";
import { ShoppingCart, Minus, Plus, Check, Sparkles } from "lucide-react";
import { memo, useRef, useState } from "react";
import { taka, bnDigits } from "@/lib/format";
import { useCart } from "@/lib/cart-store";
import { trackAddToCart } from "@/lib/fbq";
import { toImg, imgSrcSet, IMAGE_PLACEHOLDER } from "@/lib/img";
import { ProductQuickView } from "./ProductQuickView";

export type Product = {
  id: string;
  name: string;
  slug: string;
  price: number;
  sale_price: number | null;
  images: string[] | null;
  stock: number;
  category_id?: string | null;
  description?: string;
  short_description?: string;
};

function flyProductToCart(image: string, source: HTMLElement) {
  if (typeof window === "undefined") return;
  const target = document.querySelector('button[aria-label="অর্ডার কার্ট"]') as HTMLElement | null;
  if (!target) return;

  const from = source.getBoundingClientRect();
  const to = target.getBoundingClientRect();
  const size = Math.min(92, Math.max(58, Math.min(from.width, from.height) * 0.34));
  const startX = from.left + from.width / 2 - size / 2;
  const startY = from.top + from.height / 2 - size / 2;
  const endSize = 22;
  const endX = to.left + to.width / 2 - endSize / 2;
  const endY = to.top + to.height / 2 - endSize / 2;

  const layer = document.createElement("div");
  layer.setAttribute("aria-hidden", "true");
  Object.assign(layer.style, { position: "fixed", inset: "0", zIndex: "9999", pointerEvents: "none", overflow: "hidden" });

  const orb = document.createElement("div");
  Object.assign(orb.style, {
    position: "fixed", left: `${startX - 8}px`, top: `${startY - 8}px`, width: `${size + 16}px`, height: `${size + 16}px`, borderRadius: "999px",
    background: "radial-gradient(circle, rgba(34,197,94,.30), rgba(34,197,94,0) 70%)", opacity: "0", transform: "scale(.65)",
    transition: "opacity .16s ease, transform .7s cubic-bezier(.16,1,.3,1)"
  });

  const img = document.createElement("img");
  img.onerror = () => { img.onerror = null; img.src = IMAGE_PLACEHOLDER; };
  img.src = toImg(image);
  img.alt = "";
  Object.assign(img.style, {
    position: "fixed", left: `${startX}px`, top: `${startY}px`, width: `${size}px`, height: `${size}px`, objectFit: "cover", borderRadius: "16px",
    boxShadow: "0 12px 28px rgba(0,0,0,.22), 0 0 0 2px rgba(255,255,255,.92)", opacity: "0",
    transform: "translate3d(0,0,0) scale(.78) rotate(-4deg)",
    transition: "left .68s cubic-bezier(.2,.85,.25,1), top .68s cubic-bezier(.2,.85,.25,1), width .68s cubic-bezier(.2,.85,.25,1), height .68s cubic-bezier(.2,.85,.25,1), opacity .16s ease, transform .68s cubic-bezier(.2,.85,.25,1)"
  });

  const spark = document.createElement("span");
  spark.textContent = "✦";
  Object.assign(spark.style, {
    position: "fixed", left: `${startX + size / 2 - 7}px`, top: `${startY + size / 2 - 10}px`, color: "#fbbf24", fontSize: "18px", fontWeight: "900",
    opacity: "0", transform: "scale(.5) rotate(-20deg)", transition: "opacity .15s ease, left .62s ease, top .62s ease, transform .62s ease"
  });

  layer.append(orb, img, spark);
  document.body.appendChild(layer);

  requestAnimationFrame(() => {
    img.style.opacity = "1";
    img.style.left = `${endX}px`;
    img.style.top = `${endY}px`;
    img.style.width = `${endSize}px`;
    img.style.height = `${endSize}px`;
    img.style.transform = "translate3d(0,0,0) scale(.92) rotate(10deg)";
    orb.style.opacity = "1";
    orb.style.transform = "scale(1.25)";
    spark.style.opacity = "1";
    spark.style.left = `${endX + 5}px`;
    spark.style.top = `${endY - 12}px`;
    spark.style.transform = "scale(1) rotate(20deg)";
  });

  window.setTimeout(() => {
    img.style.opacity = "0";
    img.style.transform = "translate3d(0,0,0) scale(.55) rotate(20deg)";
    orb.style.opacity = "0";
    spark.style.opacity = "0";
  }, 540);
  window.setTimeout(() => layer.remove(), 820);
}

export const ProductCard = memo(function ProductCard({ p, priority = false }: { p: Product; priority?: boolean }) {
  const add = useCart((s) => s.add);
  const cartItems = useCart((s) => s.items);
  const seedCategoryIds = ["8a87866b-6556-4320-92aa-18e72d5b57da", "8e74bf59-fc97-4992-9f10-f9e7f5808c32", "5edc0b7e-73c7-4380-863d-73b79347ab72", "dbc8403f-96ce-4496-9ff0-dde0b16d4c92"];
  const isSeed = Boolean(p.category_id && seedCategoryIds.includes(p.category_id));
  const paidSubtotal = cartItems.filter((item) => !item.is_freebie).reduce((sum, item) => sum + item.price * item.quantity, 0);
  const freeLimit = paidSubtotal >= 1000 ? 2 : paidSubtotal >= 500 ? 1 : 0;
  const freeCount = cartItems.filter((item) => item.is_freebie).reduce((sum, item) => sum + item.quantity, 0);
  const setQty = useCart((s) => s.setQty);
  const remove = useCart((s) => s.remove);
  const inCart = useCart((s) => s.items.find((i) => i.id === p.id));
  const [open, setOpen] = useState(false);
  const [justAdded, setJustAdded] = useState(false);
  const imageRef = useRef<HTMLButtonElement | null>(null);
  const regularPrice = p.sale_price ?? p.price;
  const canTakeFree = isSeed && (inCart?.is_freebie || (!inCart && freeLimit > freeCount));
  const price = inCart?.is_freebie || canTakeFree ? 0 : regularPrice;
  const discount = p.sale_price ? Math.round(((p.price - p.sale_price) / p.price) * 100) : 0;
  const img = p.images?.[0] || "/placeholder.svg";
  const isVideoMedia = (src: string) => /\.(mp4|webm|ogg|mov|m4v)(?:$|[?#])/i.test(src);
  const imageSrc = toImg(img);

  const addItem = (asFreebie = false) => {
    if (p.stock <= 0) return;
    if (imageRef.current) flyProductToCart(img, imageRef.current);
    const selectedPrice = asFreebie ? 0 : regularPrice;
    add({ id: p.id, name: p.name, slug: p.slug, price: selectedPrice, image: img, stock: p.stock, category_id: p.category_id, is_freebie: asFreebie });
    if (selectedPrice > 0) trackAddToCart({ id: p.id, name: p.name, price: selectedPrice, quantity: 1 });
    setJustAdded(true);
    window.setTimeout(() => setJustAdded(false), 1400);
  };

  return (
    <>
      <article className="group flex h-full flex-col overflow-hidden rounded-2xl border border-border/70 bg-white shadow-[0_5px_18px_-14px_rgba(20,83,45,.5)] transition-all duration-300 hover:-translate-y-0.5 hover:border-brand/25 hover:shadow-[0_12px_28px_-16px_rgba(20,83,45,.42)]">
        <button ref={imageRef} onClick={() => setOpen(true)} className="relative block aspect-square w-full overflow-hidden bg-muted text-left" aria-label={`${p.name} বিস্তারিত দেখুন`}>
          {isVideoMedia(img) ? (
            <video src={img} autoPlay muted loop playsInline preload={priority ? "auto" : "metadata"} aria-label="পণ্যের ভিডিও" className="h-full w-full object-cover" />
          ) : (
            <SafeImage
              src={imageSrc}
              srcSet={imgSrcSet(img, [500, 800, 1000])}
              sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 220px"
              alt=""
              width={500}
              height={500}
              loading={priority ? "eager" : "lazy"}
              fetchPriority={priority ? "high" : "auto"}
              decoding="async"
              className="h-full w-full object-cover transition duration-500 ease-out group-hover:scale-[1.045]"
            />
          )}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/4 bg-gradient-to-t from-black/10 to-transparent opacity-0 transition-opacity duration-300 group-hover:opacity-100" />
          {discount > 0 && <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-0.5 rounded-lg bg-destructive px-2 py-1 text-[10px] font-extrabold text-white shadow-sm sm:left-2 sm:top-2 sm:text-xs"><Sparkles className="h-3 w-3" /> -{discount}%</span>}
          {p.stock > 0 && p.stock <= 5 && <span className="absolute bottom-1.5 right-1.5 rounded-full bg-white/92 px-2 py-0.5 text-[9px] font-bold text-brand-dark shadow-sm backdrop-blur">শেষ {bnDigits(p.stock)} টি</span>}
          {p.stock <= 0 && <span className="absolute inset-0 flex items-center justify-center bg-black/50 text-sm font-extrabold text-white backdrop-blur-[1px]">স্টক নেই</span>}
        </button>

        <div className="flex flex-1 flex-col p-2 sm:p-2.5">
          <button type="button" onClick={() => setOpen(true)} className="block w-full text-left" aria-label={`${p.name} Quick View খুলুন`}>
            <h3 lang="bn" className="min-h-[2.3rem] w-full whitespace-normal break-normal [overflow-wrap:normal] [word-break:normal] [text-indent:0] text-left text-[12.5px] font-bold leading-[1.6] tracking-normal text-foreground transition-colors group-hover:text-brand sm:text-sm sm:leading-[1.65]" style={{ fontFamily: "'Noto Serif Bengali', 'Hind Siliguri', serif" }}>{p.name}</h3>
          </button>

          <div className="mt-auto flex items-center justify-center gap-2 pt-2 text-center">
            <span className="inline-flex min-h-7 items-center rounded-lg bg-brand/8 px-2 py-1 text-[17px] font-extrabold leading-none tracking-tight text-brand-dark ring-1 ring-inset ring-brand/10 sm:text-lg">{price === 0 ? "ফ্রি" : taka(price)}</span>
            {p.sale_price && p.sale_price < p.price && (
              <span className="inline-flex flex-col items-start justify-center gap-0.5 leading-none">
                <span className="text-[9px] font-medium text-muted-foreground/80 sm:text-[10px]">আগের দাম</span>
                <span className="text-[11px] font-semibold leading-none text-muted-foreground/75 line-through decoration-muted-foreground/60 sm:text-xs">{taka(p.price)}</span>
              </span>
            )}
          </div>

          <div className="mt-2.5">
            {inCart ? (
              <div className="flex h-9 items-center justify-between overflow-hidden rounded-xl border-2 border-brand bg-brand/5 shadow-[0_3px_10px_-7px_rgba(20,83,45,.55)]">
                <button onClick={() => (inCart.quantity <= 1 ? remove(p.id) : setQty(p.id, inCart.quantity - 1))} className="flex h-full w-9 items-center justify-center text-brand transition-colors hover:bg-brand-light/70 active:scale-90" aria-label="কমান"><Minus className="h-3.5 w-3.5" /></button>
                <span className="text-xs font-extrabold text-brand-dark">{bnDigits(inCart.quantity)}</span>
                <button disabled={Boolean(inCart.is_freebie && freeCount >= freeLimit)} onClick={() => setQty(p.id, Math.min(inCart.quantity + 1, p.stock || 999))} className="flex h-full w-9 items-center justify-center text-brand transition-colors hover:bg-brand-light/70 active:scale-90" aria-label="বাড়ান"><Plus className="h-3.5 w-3.5" /></button>
              </div>
            ) : (
              <button
                disabled={p.stock <= 0}
                onClick={() => addItem(price === 0)}
                className={`group/cart relative flex h-10 w-full items-center justify-center gap-2 overflow-hidden rounded-xl border text-[13px] font-black tracking-normal transition-all duration-300 active:scale-[.975] disabled:cursor-not-allowed disabled:opacity-45 sm:h-10 sm:text-sm ${justAdded
                  ? "border-emerald-700 bg-gradient-to-r from-emerald-700 to-emerald-800 text-white shadow-[0_7px_18px_-9px_rgba(4,80,48,.8)]"
                  : price === 0
                    ? "border-orange-300 bg-gradient-to-r from-orange-400 via-rose-500 to-fuchsia-600 text-white shadow-[0_7px_20px_-8px_rgba(225,75,90,.75)] hover:-translate-y-0.5 hover:border-rose-400 hover:shadow-[0_11px_24px_-9px_rgba(225,75,90,.8)]"
                    : "border-emerald-800/70 bg-gradient-to-r from-emerald-700 via-emerald-700 to-emerald-900 text-white shadow-[0_6px_16px_-10px_rgba(4,80,48,.9)] hover:-translate-y-0.5 hover:border-emerald-700 hover:shadow-[0_10px_22px_-10px_rgba(4,80,48,.9)]"
                }`}
              >
                <span className="pointer-events-none absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/15 to-transparent transition-transform duration-700 group-hover/cart:translate-x-full" />
                <span className={`relative flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-white/30 bg-white/15 shadow-[inset_0_1px_2px_rgba(255,255,255,.2)] transition-all duration-300 ${justAdded ? "scale-110 bg-white/20" : "group-hover/cart:scale-110 group-hover/cart:bg-white/25"}`}>
                  {justAdded ? <Check className="h-4 w-4 stroke-[2.8]" /> : <ShoppingCart className="h-4 w-4 stroke-[2.6] transition-transform duration-300 group-hover/cart:-rotate-6 group-hover/cart:scale-110" />}
                </span>
                <span lang="bn" className="relative whitespace-nowrap" style={{ fontFamily: "'Noto Serif Bengali', 'Hind Siliguri', sans-serif" }}>{justAdded ? "কার্টে যোগ হয়েছে" : price === 0 ? "ফ্রিতে নিন" : "কার্টে যোগ করুন"}</span>
              </button>
            )}
          </div>
        </div>
      </article>
      {open && <ProductQuickView product={p} onClose={() => setOpen(false)} />}
    </>
  );
});
