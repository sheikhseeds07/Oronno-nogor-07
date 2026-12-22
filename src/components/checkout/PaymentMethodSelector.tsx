import { useEffect, useState } from "react";
import { Check, Wallet, Smartphone } from "lucide-react";

export type PaymentChoice = "cod" | "advance";

export function setPaymentChoiceCookie(choice: PaymentChoice) {
  document.cookie = `ss_payment_method=${choice}; path=/; max-age=86400; samesite=lax`;
}

export function PaymentMethodSelector({ phone, themeColor = "#166534", total }: { phone: string; themeColor?: string; total?: number }) {
  const [enabled, setEnabled] = useState(false);
  const [amount, setAmount] = useState(50);
  const [advanceOnly, setAdvanceOnly] = useState(false);
  const [choice, setChoice] = useState<PaymentChoice>("cod");

  useEffect(() => { setPaymentChoiceCookie(choice); }, [choice]);

  useEffect(() => {
    const digits = phone.replace(/\D/g, "");
    const valid = /^01[3-9][0-9]{8}$/.test(digits);
    const t = setTimeout(() => {
      fetch(`/api/public/payment-config${valid ? `?phone=${digits}` : ""}`, { cache: "no-store" })
        .then((r) => r.json())
        .then((d) => {
          setEnabled(Boolean(d.enabled));
          setAmount(Number(d.advance_amount) || 50);
          setAdvanceOnly(Boolean(d.advance_only));
          if (d.advance_only) setChoice("advance");
        })
        .catch(() => setEnabled(false));
    }, valid ? 600 : 0);
    return () => clearTimeout(t);
  }, [phone]);

  const option = (value: PaymentChoice, title: string, sub: string, Icon: typeof Wallet) => {
    const active = choice === value;
    return (
      <button type="button" onClick={() => setChoice(value)} className="w-full flex items-center gap-2 border text-left bg-white rounded-[10px] px-2 py-2 min-h-[48px] transition"
        style={active ? { borderColor: themeColor, background: themeColor + "0D", boxShadow: `0 0 0 1px ${themeColor}` } : { borderColor: "#dcece0" }}>
        <span className="grid place-items-center w-8 h-8 rounded-lg shrink-0" style={{ background: themeColor + "1A", color: themeColor }}><Icon className="w-4 h-4" /></span>
        <span className="flex-1 min-w-0">
          <span className="block text-[12px] font-semibold text-slate-900">{title}</span>
          <span className="block text-[10px] text-slate-500">{sub}</span>
        </span>
        <span className="grid place-items-center w-4 h-4 rounded-full border-2 shrink-0" style={active ? { background: themeColor, borderColor: themeColor } : { borderColor: "#cbd5e1" }}>
          {active && <Check className="w-2.5 h-2.5 text-white" strokeWidth={3} />}
        </span>
      </button>
    );
  };

  return (
    <div className="lp-inline-selector">
      <div className="lp-inline-title">পেমেন্ট মাধ্যম</div>
      <div className="lp-inline-options flex flex-col gap-[5px]">
        {!advanceOnly && option("cod", "ক্যাশ অন ডেলিভারি", "পণ্য হাতে পেয়ে পেমেন্ট করুন", Wallet)}
        {enabled && (advanceOnly
          ? option("advance", `বিকাশ/নগদে ৳${amount} অগ্রিম`, total ? `বাকি ৳${Math.max(0, total - amount)} ডেলিভারির সময় দিন` : "বাকি টাকা ডেলিভারির সময় দিন", Smartphone)
          : option("advance", "বিকাশ/নগদে সম্পূর্ণ পেমেন্ট", total ? `এখনই সম্পূর্ণ ৳${total} পেমেন্ট করুন` : "এখনই সম্পূর্ণ পেমেন্ট করুন", Smartphone))}
        {advanceOnly && (
          <p className="text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2">
            আপনার আগের ডেলিভারি ইতিহাসের কারণে এই অর্ডারে ৳{amount} অগ্রিম পেমেন্ট করতে হবে। বাকি টাকা পণ্য হাতে পেয়ে দেবেন।
          </p>
        )}
      </div>
    </div>
  );
}
