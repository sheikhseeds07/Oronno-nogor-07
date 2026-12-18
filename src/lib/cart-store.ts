import { create } from "zustand";
import { persist } from "zustand/middleware";

export type CartItem = {
  id: string;
  name: string;
  slug: string;
  price: number;
  image: string;
  quantity: number;
  stock: number;
  category_id?: string | null;
  is_freebie?: boolean;
};

type CartState = {
  items: CartItem[];
  bumpKey: number;
  add: (item: Omit<CartItem, "quantity">, qty?: number) => void;
  remove: (id: string) => void;
  setQty: (id: string, qty: number) => void;
  clear: () => void;
  count: () => number;
  subtotal: () => number;
};

export const useCart = create<CartState>()(
  persist(
    (set, get) => ({
      items: [],
      bumpKey: 0,
      add: (item, qty = 1) => {
        const currentItems = get().items;
        if (item.is_freebie && currentItems.some((i) => i.is_freebie && i.id !== item.id)) return;
        if (item.is_freebie) qty = 1;
        const existing = currentItems.find((i) => i.id === item.id);
        if (existing) {
          set({
            items: get().items.map((i) =>
              i.id === item.id ? { ...i, price: item.is_freebie ? 0 : i.price, is_freebie: item.is_freebie ? true : i.is_freebie, category_id: item.category_id ?? i.category_id, quantity: Math.min(i.quantity + qty, i.is_freebie ? 1 : (item.stock || 999)) } : i,
            ),
            bumpKey: get().bumpKey + 1,
          });
        } else {
          set({ items: [...currentItems, { ...item, quantity: item.is_freebie ? 1 : qty }], bumpKey: get().bumpKey + 1 });
        }
      },
      remove: (id) => set({ items: get().items.filter((i) => i.id !== id) }),
      setQty: (id, qty) =>
        set({
          items: get()
            .items.map((i) => (i.id === id ? { ...i, quantity: i.is_freebie ? 1 : Math.max(1, qty) } : i))
            .filter((i) => i.quantity > 0),
        }),
      clear: () => set({ items: [] }),
      count: () => get().items.reduce((s, i) => s + i.quantity, 0),
      subtotal: () => get().items.reduce((s, i) => s + i.price * i.quantity, 0),
    }),
    {
      name: "oronno-nogor-cart",
      skipHydration: true,
      onRehydrateStorage: () => (state) => {
        const excludedComboId = "4e66b185-981a-4a9d-b23f-23ec18a77c21";
        if (!state?.items.some((item) => item.id === excludedComboId && item.is_freebie)) return;
        useCart.setState((current) => ({
          items: current.items.map((item) => item.id === excludedComboId
            ? { ...item, price: item.price > 0 ? item.price : 299, is_freebie: false }
            : item),
        }));
      },
    },
  ),
);

let cartHydrationPromise: Promise<void> | null = null;

export function hydrateCartStore(): Promise<void> {
  if (useCart.persist.hasHydrated()) return Promise.resolve();
  if (!cartHydrationPromise) {
    cartHydrationPromise = new Promise<void>((resolve, reject) => {
      let unsubscribe: (() => void) | undefined;
      const finish = () => {
        unsubscribe?.();
        cartHydrationPromise = null;
        resolve();
      };
      unsubscribe = useCart.persist.onFinishHydration(finish);
      try {
        useCart.persist.rehydrate();
        if (useCart.persist.hasHydrated()) finish();
      } catch (error) {
        unsubscribe?.();
        cartHydrationPromise = null;
        reject(error);
      }
    });
  }
  return cartHydrationPromise;
}
