import { RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { RulerKind, RulerRun } from "../conflictModel";
import { useI18n, type Key } from "../i18n";

interface Props {
  /** The scrolling element; rows are measured inside it, relative to its content. */
  scrollRef: RefObject<HTMLDivElement | null>;
  /** Attribute that names each rendered row (`data-row`, `data-srow`, `data-line`). */
  attr: string;
  runs: RulerRun[];
  /** Rows with search matches, in order. */
  hitRows: string[];
  /** Row of the current search match. */
  currentRow: string | null;
}

/** A run placed on the ruler, as fractions of the scroll content height. */
interface Placed {
  run: RulerRun;
  top: number;
  height: number;
}

/** Ticks closer than this fraction of the content share one tick. */
const TICK_STEP = 1000;

const KIND_LABEL: Record<RulerKind, Key> = {
  onlyTarget: "conflict.onlyTarget",
  onlyCommit: "conflict.onlyCommit",
  changed: "conflict.changed",
  conflict: "conflict.conflictBlock",
};

const pct = (f: number) => `${(f * 100).toFixed(3)}%`;

/**
 * A strip beside the scroll area that stands for the whole content: colored marks where
 * the runs are, ticks for search matches and a box for the visible part. Positions come
 * from the rendered rows (rows wrap and have different heights), measured when the
 * content or the size changes, never on scroll. Click jumps there; dragging scrolls.
 */
export function OverviewRuler({ scrollRef, attr, runs, hitRows, currentRow }: Props) {
  const { t } = useI18n();
  const rulerRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; scrollTop: number } | null>(null);
  const [marks, setMarks] = useState<Placed[]>([]);
  const [ticks, setTicks] = useState<number[]>([]);
  const [current, setCurrent] = useState<number | null>(null);

  /** Moves the viewport box; runs on scroll without re-rendering. */
  const updateBox = useCallback(() => {
    const el = scrollRef.current;
    const box = boxRef.current;
    if (!el || !box) return;
    const total = el.scrollHeight;
    if (total <= el.clientHeight || total === 0) {
      box.style.display = "none";
      return;
    }
    box.style.display = "";
    box.style.top = pct(el.scrollTop / total);
    box.style.height = pct(el.clientHeight / total);
  }, [scrollRef]);

  const measure = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const total = el.scrollHeight;
    const index = new Map<string, HTMLElement>();
    if (total > 0) {
      el.querySelectorAll<HTMLElement>(`[${attr}]`).forEach((n) => {
        const k = n.getAttribute(attr);
        if (k !== null && !index.has(k)) index.set(k, n);
      });
    }
    const span = (first: string, last: string): { top: number; height: number } | null => {
      const a = index.get(first);
      const b = index.get(last) ?? a;
      if (!a || !b) return null;
      const top = a.offsetTop;
      return { top: top / total, height: Math.max(0, b.offsetTop + b.offsetHeight - top) / total };
    };
    const placed: Placed[] = [];
    for (const run of runs) {
      const s = span(run.firstRow, run.lastRow);
      if (s) placed.push({ run, ...s });
    }
    const seen = new Set<number>();
    for (const row of hitRows) {
      const s = span(row, row);
      if (s) seen.add(Math.round(s.top * TICK_STEP));
    }
    const cur = currentRow !== null ? span(currentRow, currentRow) : null;
    setMarks(placed);
    setTicks([...seen]);
    setCurrent(cur ? cur.top : null);
    updateBox();
  }, [scrollRef, attr, runs, hitRows, currentRow, updateBox]);

  const measureRef = useRef(measure);
  measureRef.current = measure;

  // Content changes: measured right after the rows are in the DOM.
  useLayoutEffect(() => measure(), [measure]);

  // Size changes (window resize, maximize, wrapping, revealed lines) and scrolling.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => measureRef.current());
    });
    observer.observe(el);
    for (const child of Array.from(el.children)) observer.observe(child);
    el.addEventListener("scroll", updateBox, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      el.removeEventListener("scroll", updateBox);
    };
  }, [scrollRef, updateBox]);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    const ruler = rulerRef.current;
    if (e.button !== 0 || !el || !ruler) return;
    e.preventDefault();
    const rect = ruler.getBoundingClientRect();
    const total = el.scrollHeight;
    const y = e.clientY - rect.top;
    const boxTop = (el.scrollTop / total) * rect.height;
    const boxBottom = boxTop + (el.clientHeight / total) * rect.height;
    // Outside the box: center the content at that point, then keep dragging from there.
    if (y < boxTop || y > boxBottom) el.scrollTop = (y / rect.height) * total - el.clientHeight / 2;
    drag.current = { y: e.clientY, scrollTop: el.scrollTop };
    ruler.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    const ruler = rulerRef.current;
    if (!drag.current || !el || !ruler) return;
    const height = ruler.getBoundingClientRect().height || 1;
    el.scrollTop = drag.current.scrollTop + ((e.clientY - drag.current.y) * el.scrollHeight) / height;
  };

  const endDrag = () => {
    drag.current = null;
  };

  const label = (run: RulerRun) => {
    const what = t(KIND_LABEL[run.kind]);
    return run.from === run.to ? t("conflict.rulerLine", { from: run.from, what }) : t("conflict.rulerLines", { from: run.from, to: run.to, what });
  };

  return (
    <div
      ref={rulerRef}
      className="overview-ruler"
      aria-hidden="true"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
    >
      {marks.map((m, i) => (
        <div key={i} className={`ruler-mark ${m.run.kind}`} style={{ top: pct(m.top), height: `max(2px, ${pct(m.height)})` }} title={label(m.run)} />
      ))}
      {ticks.map((k) => (
        <div key={k} className="ruler-tick" style={{ top: pct(k / TICK_STEP) }} />
      ))}
      {current !== null && <div className="ruler-tick current" style={{ top: pct(current) }} />}
      <div ref={boxRef} className="ruler-box" />
    </div>
  );
}
