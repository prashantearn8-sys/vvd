/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";
import { WifiOff } from "lucide-react";
import { useOnlineStatus } from "../hooks/useOnlineStatus";

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-20 md:bottom-4 left-3 md:left-4 z-50 flex items-center gap-2 rounded-lg bg-amber-500 border-2 border-black px-3 py-2 text-[11px] font-mono font-bold uppercase text-black shadow-[3px_3px_0_0_#000000]"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>OFFLINE MODE — LOCAL TOOLS ACTIVE</span>
    </div>
  );
};

export default OfflineIndicator;
