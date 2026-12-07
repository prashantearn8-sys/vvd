/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from "react";
import { CopyCheck, Check } from "lucide-react";

interface BulkApplyAllBarProps {
  fileCount: number;
  activeIndex: number;
  unitLabel?: string;
  onApplyToAll: () => void;
  /** Optional short summary of the active item's setting (e.g., "100 KB" or "PNG") */
  settingSummary?: string;
  /** Whether all files currently share identical settings */
  allSynced?: boolean;
}

export default function BulkApplyAllBar({
  fileCount,
  activeIndex,
  unitLabel = "files",
  onApplyToAll,
  settingSummary,
  allSynced = false,
}: BulkApplyAllBarProps) {
  const [justApplied, setJustApplied] = useState(false);

  useEffect(() => {
    if (!justApplied) return;
    const t = window.setTimeout(() => setJustApplied(false), 1800);
    return () => window.clearTimeout(t);
  }, [justApplied]);

  if (fileCount <= 1) return null;

  const handleClick = () => {
    onApplyToAll();
    setJustApplied(true);
  };

  return (
    <div className="bg-black border border-zinc-800 rounded-lg p-2.5 flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-2 min-w-0 text-[10px] font-mono">
        <span className="px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-700 text-zinc-200 font-bold tabular-nums shrink-0">
          #{activeIndex + 1} / {fileCount}
        </span>
        <span className="text-zinc-400 truncate">
          {settingSummary ? (
            <>
              ACTIVE: <strong className="text-white">{settingSummary}</strong>
            </>
          ) : allSynced ? (
            "All items share the same settings"
          ) : (
            "Editing selected item settings"
          )}
        </span>
      </div>

      <button
        type="button"
        onClick={handleClick}
        className={`px-3 py-1.5 rounded-md border text-[11px] font-mono font-bold uppercase tracking-wider flex items-center gap-1.5 cursor-pointer transition-all shrink-0 active:scale-95 ${
          justApplied
            ? "bg-emerald-500 text-black border-emerald-400"
            : allSynced
            ? "bg-zinc-900 text-emerald-400 border-emerald-500/40 hover:bg-white hover:text-black hover:border-white"
            : "bg-white text-black border-white hover:bg-zinc-200 shadow-[2px_2px_0_0_#ffffff]"
        }`}
        aria-label={`Apply current settings to all ${fileCount} ${unitLabel}`}
      >
        {justApplied ? (
          <>
            <Check className="w-3.5 h-3.5" />
            <span>APPLIED TO ALL ({fileCount})</span>
          </>
        ) : (
          <>
            <CopyCheck className="w-3.5 h-3.5" />
            <span>APPLY TO ALL ({fileCount})</span>
          </>
        )}
      </button>
    </div>
  );
}
