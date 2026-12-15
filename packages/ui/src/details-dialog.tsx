"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import { Button } from "./button";

export function DetailsDialog({
  trigger,
  title,
  description,
  children,
  reducedMotion: forceReducedMotion = false,
}: {
  trigger: ReactNode;
  title: string;
  description: string;
  children: ReactNode;
  reducedMotion?: boolean;
}) {
  const reducedMotion = useReducedMotion();
  return (
    <Dialog.Root>
      <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/70" />
        <Dialog.Content className="details-content fixed left-1/2 top-1/2 z-50 max-h-[85vh] w-[min(92vw,48rem)] -translate-x-1/2 -translate-y-1/2 overflow-auto rounded-xl border border-slate-700 bg-slate-950 p-6 text-slate-100 shadow-xl">
          <motion.div initial={reducedMotion || forceReducedMotion ? false : { opacity: 0 }} animate={{ opacity: 1 }}>
            <Dialog.Title className="text-lg font-semibold">{title}</Dialog.Title>
            <Dialog.Description className="mt-1 text-sm text-slate-400">{description}</Dialog.Description>
            <div className="my-4">{children}</div>
            <Dialog.Close asChild>
              <Button variant="outline" size="sm">Close</Button>
            </Dialog.Close>
          </motion.div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
