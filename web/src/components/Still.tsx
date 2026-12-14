import { useEffect, useRef, useState } from "react";
import type { Cosmetic } from "../catalog";
import { still } from "../three/render";

/** The album picture of a cosmetic: rendered once the space scrolls near the viewport. */
export function Still({ item }: { item: Cosmetic }) {
  const ref = useRef<HTMLDivElement>(null);
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    const el = ref.current!;
    let cancelled = false;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        io.disconnect();
        still(item)
          .then((url) => !cancelled && setSrc(url))
          .catch(() => {});
      },
      { rootMargin: "400px" },
    );
    io.observe(el);
    return () => {
      cancelled = true;
      io.disconnect();
    };
  }, [item]);

  return (
    <div className="still" ref={ref}>
      {src && <img src={src} alt="" width={256} height={256} draggable={false} />}
    </div>
  );
}
