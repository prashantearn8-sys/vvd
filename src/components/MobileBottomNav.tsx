/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";
import { LayoutGrid, Film, Music, Image as ImageIcon, FileText } from "lucide-react";
import { RetroView } from "../types";

export type ToolCategoryFilter = "ALL" | "PDF" | "IMAGE" | "WORD" | "AUDIO" | "VIDEO" | "SIGN";

interface MobileBottomNavProps {
  currentView: RetroView;
  selectedCategory: ToolCategoryFilter;
  onSelectCategory: (category: ToolCategoryFilter) => void;
}

const TABS: {
  key: ToolCategoryFilter;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
}[] = [
  { key: "ALL", label: "All", Icon: LayoutGrid },
  { key: "VIDEO", label: "Video", Icon: Film },
  { key: "AUDIO", label: "Audio", Icon: Music },
  { key: "IMAGE", label: "Image", Icon: ImageIcon },
  { key: "PDF", label: "PDF", Icon: FileText },
];

function inferCategoryFromView(view: RetroView): ToolCategoryFilter | null {
  if (view === "home") return null;
  if (view.includes("video")) return "VIDEO";
  if (view.includes("audio")) return "AUDIO";
  if (view.includes("img") || view.includes("image_watermark") || view.includes("passport")) {
    return "IMAGE";
  }
  if (view.includes("pdf") || view.includes("word") || view.includes("excel") || view.includes("ppt")) {
    return "PDF";
  }
  return null;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  currentView,
  selectedCategory,
  onSelectCategory,
}) => {
  const activeCategory =
    currentView === "home" ? selectedCategory : inferCategoryFromView(currentView);

  return (
    <nav
      aria-label="Mobile Quick Categories"
      className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-black/95 backdrop-blur-md border-t border-zinc-800 pb-safe select-none"
    >
      <div className="grid grid-cols-5 items-center h-14 px-1">
        {TABS.map(({ key, label, Icon }) => {
          const isActive = activeCategory === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => onSelectCategory(key)}
              aria-current={isActive ? "page" : undefined}
              className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 rounded-lg transition-colors cursor-pointer active:scale-95 ${
                isActive ? "text-emerald-400" : "text-zinc-400 hover:text-white"
              }`}
            >
              <Icon className="w-5 h-5 shrink-0" />
              <span className="text-[10px] font-mono font-bold tracking-tight leading-none">
                {label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};

export default MobileBottomNav;
