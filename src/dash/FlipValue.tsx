"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";

function numericValue(value: string) {
  const cleaned = value.replace(/[^0-9.-]/g, "");
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function FlipChar({
  char,
  direction,
}: {
  char: string;
  direction: 1 | -1;
}) {
  return (
    <span className="flip-char">
      <AnimatePresence initial={false} mode="popLayout">
        <motion.span
          key={char}
          className="flip-char-face"
          initial={{ y: direction > 0 ? "110%" : "-110%", opacity: 0.35 }}
          animate={{ y: "0%", opacity: 1 }}
          exit={{ y: direction > 0 ? "-110%" : "110%", opacity: 0.35 }}
          transition={{ duration: 0.38, ease: [0.22, 1, 0.36, 1] }}
        >
          {char}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

export function FlipValue({
  value,
  className = "",
}: {
  value: string;
  className?: string;
}) {
  const previous = useRef(value);
  const [direction, setDirection] = useState<1 | -1>(1);
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    setReduceMotion(
      window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    );
  }, []);

  useEffect(() => {
    const before = numericValue(previous.current);
    const after = numericValue(value);
    if (before != null && after != null && after !== before) {
      setDirection(after > before ? 1 : -1);
    }
    previous.current = value;
  }, [value]);

  if (reduceMotion || value === "—") {
    return <span className={className}>{value}</span>;
  }

  return (
    <span className={`flip-value ${className}`.trim()} aria-label={value}>
      {value.split("").map((char, index) =>
        /[0-9]/.test(char) ? (
          <FlipChar key={index} char={char} direction={direction} />
        ) : (
          <span key={index} className="flip-sym">
            {char}
          </span>
        ),
      )}
    </span>
  );
}
