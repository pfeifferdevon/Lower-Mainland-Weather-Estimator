import { useEffect, useRef } from "react";

const CONE = 92;

/** Height of the waves above or below the water level, in pixels, at x and time t in seconds. */
const wave = (x: number, t: number) =>
  7 * Math.sin(x / 95 + t * 0.9) + 4 * Math.sin(x / 47 - t * 1.3) + 2 * Math.sin(x / 23 + t * 2.1);

/** Share of days lost at which the sea is full. Few real periods lose more than half. */
const FULL = 0.6;
/** Sky kept above a full sea, in pixels, so the cone still fits on the highest wave. */
const HEADROOM = 86;

/** Distance from the top of a scene of height h to the water. Some sea always shows, even with no days lost. */
const surface = (h: number, lost: number) => {
  const empty = h * 0.9;
  return empty - (empty - HEADROOM) * Math.min(Math.max(lost / FULL, 0), 1);
};

function sea(c: CanvasRenderingContext2D, w: number, h: number, top: (x: number) => number, fill: string | CanvasGradient, crest?: string) {
  c.beginPath();
  for (let x = 0; x <= w + 6; x += 6) c.lineTo(x, top(x));
  if (crest) {
    c.strokeStyle = crest;
    c.lineWidth = 2.5;
    c.stroke();
  }
  c.lineTo(w + 6, h);
  c.lineTo(0, h);
  c.fillStyle = fill;
  c.fill();
}

/** A traffic cone with its base centred on 0,0. */
function cone(c: CanvasRenderingContext2D) {
  // Half the width of the body at a height above the base.
  const half = (up: number) => 25 - (up / (CONE - 10)) * 19;
  const band = (from: number, to: number, fill: string) => {
    c.beginPath();
    c.moveTo(-half(from), -10 - from);
    c.lineTo(-half(to), -10 - to);
    c.lineTo(half(to), -10 - to);
    c.lineTo(half(from), -10 - from);
    c.fillStyle = fill;
    c.fill();
  };
  c.beginPath();
  c.roundRect(-37, -11, 74, 12, 4);
  c.fillStyle = "#c9480c";
  c.fill();
  const body = c.createLinearGradient(-25, 0, 25, 0);
  body.addColorStop(0, "#ff8a3d");
  body.addColorStop(0.45, "#fb6a1a");
  body.addColorStop(1, "#d64f0c");
  c.beginPath();
  c.ellipse(0, -CONE, half(CONE - 10), 3, 0, 0, Math.PI * 2);
  c.fillStyle = "#d64f0c";
  c.fill();
  c.save();
  band(0, CONE - 10, "#fb6a1a");
  c.clip();
  c.fillStyle = body;
  c.fillRect(-30, -CONE, 60, CONE);
  c.restore();
  band(29, 43, "#fff");
  band(54, 65, "#fff");
}

/**
 * A side view of the sea behind the result. The water level follows the share of working days lost.
 * The cone floats over the element with the class "cone-lane", which keeps the text clear of it.
 */
export function Ocean({ lost }: { lost: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const target = useRef(lost);
  const redraw = useRef(() => {});

  useEffect(() => {
    target.current = lost;
    redraw.current();
  }, [lost]);

  useEffect(() => {
    const el = canvas.current!;
    const c = el.getContext("2d")!;
    const still = matchMedia("(prefers-reduced-motion: reduce)");
    let w = 0;
    let h = 0;
    let laneX = 0;
    let level = target.current;
    let t = 0;
    let last = 0;
    let frame = 0;
    let visible = true;

    const draw = () => {
      const y = surface(h, level);
      c.clearRect(0, 0, w, h);
      sea(c, w, h, (x) => y - 9 + wave(x * 0.8 + 400, t * 0.7), "#2a7599");

      // The cone rides the front wave, so it rises, falls and tips with the water under it.
      const x = laneX + 5 * Math.sin(t * 0.45);
      const slope = (wave(x + 24, t) - wave(x - 24, t)) / 48;
      c.save();
      c.translate(x, y + wave(x, t) + 24);
      c.rotate(Math.atan(slope) * 0.9 + 0.09 * Math.sin(t * 1.15));
      cone(c);
      c.restore();

      const water = c.createLinearGradient(0, y, 0, h);
      water.addColorStop(0, "rgb(17 98 138 / 0.86)");
      water.addColorStop(Math.min(0.5, 60 / Math.max(h - y, 1)), "#0d5880");
      water.addColorStop(1, "#083b58");
      sea(c, w, h, (px) => y + wave(px, t), water, "rgb(214 238 248 / 0.5)");
    };

    const step = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      t += dt;
      level += (target.current - level) * (1 - Math.exp(-dt * 3));
      draw();
      frame = requestAnimationFrame(step);
    };

    // Runs only while the scene is on screen, and holds still for people who ask for less motion.
    const update = () => {
      cancelAnimationFrame(frame);
      if (still.matches) {
        level = target.current;
        draw();
      } else if (visible) {
        last = performance.now();
        frame = requestAnimationFrame(step);
      }
    };
    redraw.current = () => {
      if (still.matches) update();
    };

    const size = new ResizeObserver(() => {
      const scale = Math.min(devicePixelRatio || 1, 2);
      w = el.clientWidth;
      h = el.clientHeight;
      el.width = Math.round(w * scale);
      el.height = Math.round(h * scale);
      c.setTransform(scale, 0, 0, scale, 0, 0);
      const lane = el.parentElement!.querySelector<HTMLElement>(".cone-lane")!;
      laneX = lane.offsetLeft + lane.offsetWidth / 2;
      draw();
    });
    const seen = new IntersectionObserver(([e]) => {
      visible = e!.isIntersecting;
      update();
    });
    size.observe(el);
    seen.observe(el);
    still.addEventListener("change", update);
    return () => {
      cancelAnimationFrame(frame);
      size.disconnect();
      seen.disconnect();
      still.removeEventListener("change", update);
    };
  }, []);

  return <canvas className="ocean" ref={canvas} aria-hidden="true" />;
}
