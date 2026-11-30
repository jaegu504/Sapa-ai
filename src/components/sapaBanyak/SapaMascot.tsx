import React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { MASCOT_CSS, MASCOT_LAYERS } from './mascotArt';

/** 0 typing, 1 sent, 2 random wait, 3 rest (cooldown or paused), 4 done. */
export type MascotPhase = 0 | 1 | 2 | 3 | 4;

/** The Sapa sparrow from the approved Progres mockup; each phase is its own looping scene. */
export const SapaMascot: React.FC<{ phase: MascotPhase }> = ({ phase }) => (
  <div className="sapa-mascot relative w-[148px] h-[136px] shrink-0" aria-hidden="true">
    <style>{MASCOT_CSS}</style>
    <AnimatePresence initial={false}>
      <motion.div
        key={phase}
        className="absolute inset-0"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.3 }}
        // Static markup generated from the design file (mascotArt.ts), never user data.
        dangerouslySetInnerHTML={{ __html: MASCOT_LAYERS[phase] }}
      />
    </AnimatePresence>
  </div>
);
