import React from 'react';
import { motion } from 'motion/react';
import { tapHaptic } from '../../services/haptics';

export interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  /** Track colour when on (Tailwind bg class). */
  onColor?: string;
}

const KNOB_SPRING = { type: 'spring', stiffness: 520, damping: 34 } as const;

/** iOS-style switch: the knob springs across (interruptible) and squashes a little while pressed. */
export const Switch: React.FC<SwitchProps> = ({ checked, onChange, label, onColor = 'bg-emerald-500' }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    onClick={(e) => {
      e.stopPropagation();
      tapHaptic();
      onChange(!checked);
    }}
    // 44px tall hit area around the 31px track
    className="relative -my-1.5 py-1.5 shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-full"
  >
    <span
      className={`flex w-[51px] h-[31px] rounded-full p-[2px] transition-colors duration-200 ${checked ? `${onColor} justify-end` : 'bg-slate-200 dark:bg-white/15 justify-start'}`}
    >
      <motion.span
        layout
        transition={KNOB_SPRING}
        whileTap={{ scaleX: 1.15 }}
        className="block w-[27px] h-[27px] rounded-full bg-white shadow-[0_2px_6px_rgba(15,23,42,0.25)]"
      />
    </span>
  </button>
);
