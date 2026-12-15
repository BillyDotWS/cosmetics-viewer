import { useEffect, useRef, useState } from "react";
import type { Cosmetic } from "../catalog";
import { CHAT_COLORS } from "../three/cosmetic";
import { still } from "../three/render";

/**
 * A title is its text. At thumbnail size a 3D name tag over a player is a 6px smudge, so the
 * album sets the text itself in the in-game face and chat colours.
 */
function TitleStill({ text, colors }: { text: string; colors: string[] }) {
  const hexes = colors.map((c) => CHAT_COLORS[c] ?? c);
  const chars = [...text];
  return (
    <div className="still title-still" aria-hidden="true">
      <span>
        {chars.map((ch, i) => (
          <span key={`${i}${ch}`} style={{ color: hexes[Math.floor((i / chars.length) * hexes.length)] ?? "#fff" }}>
            {ch}
          </span>
        ))}
      </span>
    </div>
  );
}

/** The album picture of a cosmetic: rendered once the space scrolls near the viewport. */
export function Still({ item }: { item: Cosmetic }) {
  const title = item.visual?.title;
  if (title?.text) return <TitleStill text={title.text} colors={title.colors ?? ["gold"]} />;
  return <ModelStill item={item} />;
}

/** Effects worn by a player; their stills sit on a dark slot so pale particles show. */
const EFFECTS = new Set(["GADGET_PARTICLE", "GADGET_ARROW_TRAIL", "GADGET_DOUBLE_JUMP", "GADGET_DEATH", "GADGET_WIN_EFFECT"]);

function ModelStill({ item }: { item: Cosmetic }) {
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
    <div className={EFFECTS.has(item.category) ? "still effect" : "still"} ref={ref}>
      {src && <img src={src} alt="" width={256} height={256} draggable={false} />}
    </div>
  );
}
