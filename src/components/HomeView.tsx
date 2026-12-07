/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useMemo, useEffect } from "react";
import {
  Search,
  ArrowRight,
  LayoutGrid,
  List,
  X,
  ShieldCheck,
} from "lucide-react";
import { RetroView } from "../types";
import ModuleIconBadge from "./ModuleIconBadge";

interface HomeViewProps {
  searchQuery: string;
  onSearchChange: (query: string) => void;
  onSelectView: (view: RetroView, preserveRoutedFiles?: boolean, preset?: string, customPath?: string) => void;
  onSelectPresetPath?: (path: string) => void;
  selectedCategory?: CategoryFilter;
  onSelectCategory?: (category: CategoryFilter) => void;
}

type CategoryFilter = "ALL" | "PDF" | "IMAGE" | "WORD" | "AUDIO" | "VIDEO" | "SIGN";

interface QuickActionItem {
  id: string;
  title: string;
  desc: string;
  view: RetroView;
  path: string;
  category: CategoryFilter;
  tag: string;
  keywords: string;
  preset?: string;
}

const QUICK_ACTIONS: QuickActionItem[] = [
  {
    id: "action-compress-img",
    title: "Compress Image",
    desc: "Shrink JPG, PNG, WebP, and AVIF images to your exact target KB size (20KB, 50KB, 100KB).",
    view: "compress_img",
    path: "/compress-image",
    category: "IMAGE",
    tag: "IMAGE OPTIMIZER",
    keywords: "image compressor reduce image size in kb 10kb 20kb 50kb 100kb 200kb photo resizer shrink jpg png",
  },
  {
    id: "action-rotate-flip-img",
    title: "Rotate & Flip Image",
    desc: "Rotate single or bulk images (90°/180°/270° + fine straighten), flip horizontal/vertical, and crop—with direct download without ZIP.",
    view: "rotate_flip_img",
    path: "/rotate-flip-image",
    category: "IMAGE",
    tag: "GEOMETRY STUDIO",
    keywords: "rotate image flip image mirror photo straighten image bulk rotate photos crop image",
  },
  {
    id: "action-convert-img",
    title: "Convert Image Format",
    desc: "Convert single or bulk images between PNG, JPG, WebP, and AVIF formats instantly.",
    view: "convert_img",
    path: "/convert-image",
    category: "IMAGE",
    tag: "FORMAT ENCODER",
    keywords: "image converter png to jpg jpg to png webp to jpg avif to jpg format changer",
  },
  {
    id: "action-image-watermark-remover",
    title: "Image Watermark Remover",
    desc: "Remove logos, stamps, and text watermarks from single or bulk images locally with zero-trace inpainting.",
    view: "image_watermark_remover",
    path: "/remove-image-watermark",
    category: "IMAGE",
    tag: "PHOTO ERASER",
    keywords: "remove watermark from image photo watermark remover bulk image watermark eraser",
  },
  {
    id: "action-video-editor",
    title: "Video Editor Studio",
    desc: "Edit video in your browser on your computer: cut, split, crop, rotate, flip, resize, speed, reverse, watermark, and fix videos.",
    view: "video_editor",
    path: "/video-editor",
    category: "VIDEO",
    tag: "VIDEO STUDIO",
    keywords: "edit video in browser video editor trim video crop video rotate video flip video color grade video speed caption",
  },
  {
    id: "action-cut-video",
    title: "Cut Out Part of a Video",
    desc: "Trim video start/end OR cut out an unwanted middle section and seamlessly stitch the remaining clip.",
    view: "video_editor",
    path: "/cut-video",
    category: "VIDEO",
    tag: "VIDEO CUTTER",
    preset: "cut_middle",
    keywords: "cut out part of a video remove middle section of video trim video clip cutter",
  },
  {
    id: "action-split-video",
    title: "Split Video",
    desc: "Split any video into 2, 3, or 4 equal clips locally—with direct download without ZIP or as a ZIP bundle.",
    view: "video_editor",
    path: "/split-video",
    category: "VIDEO",
    tag: "VIDEO SPLITTER",
    preset: "split",
    keywords: "split video divide video into parts multi clip video splitter",
  },
  {
    id: "action-crop-aspect-video",
    title: "Crop & Change Aspect Ratio",
    desc: "Crop video framing and convert aspect ratio between 16:9 Landscape, 9:16 Reels/Shorts, 1:1 Square, 4:5, and 4:3.",
    view: "video_editor",
    path: "/crop-video",
    category: "VIDEO",
    tag: "ASPECT & CROP",
    preset: "crop",
    keywords: "crop video change aspect ratio 16:9 9:16 1:1 4:5 zoom video",
  },
  {
    id: "action-rotate-flip-video",
    title: "Rotate & Flip Video",
    desc: "Rotate sideways videos by 90°, 180°, or 270° and mirror horizontally or vertically in your browser.",
    view: "video_editor",
    path: "/rotate-video",
    category: "VIDEO",
    tag: "ORIENTATION",
    preset: "rotate",
    keywords: "rotate video flip video mirror video horizontal vertical 90 degrees",
  },
  {
    id: "action-resize-fps-video",
    title: "Resize Video & Frame Rate",
    desc: "Resize video resolution (1080p, 720p, 480p, 360p) and change frame rate (12, 15, 24, 30, 60 FPS) locally.",
    view: "video_editor",
    path: "/resize-video",
    category: "VIDEO",
    tag: "RESIZE & FPS",
    preset: "resize",
    keywords: "resize video change frame rate 60fps 30fps 24fps 1080p 720p 480p downscale video",
  },
  {
    id: "action-speed-reverse-video",
    title: "Change Speed & Reverse Video",
    desc: "Slow down (0.25x–0.5x), speed up (1.5x–4x), or play your video clip backwards (Reverse Video) locally.",
    view: "video_editor",
    path: "/reverse-video",
    category: "VIDEO",
    tag: "TIME & REVERSE",
    preset: "reverse",
    keywords: "reverse video change video speed slow motion fast forward backwards video",
  },
  {
    id: "action-volume-mute-video",
    title: "Change Volume & Remove Audio",
    desc: "Boost video volume up to 400%, lower quiet audio, or completely remove/mute the audio track from any video.",
    view: "video_editor",
    path: "/change-video-volume",
    category: "VIDEO",
    tag: "VIDEO AUDIO",
    preset: "volume",
    keywords: "change video volume boost video audio remove audio from video mute video strip audio",
  },
  {
    id: "action-text-watermark-video",
    title: "Add Text & Watermark to Video",
    desc: "Burn custom text captions or overlay a text/PNG logo watermark in any corner of your video with opacity control.",
    view: "video_editor",
    path: "/add-watermark-to-video",
    category: "VIDEO",
    tag: "TEXT & WATERMARK",
    preset: "watermark",
    keywords: "add text to video add watermark to video logo overlay subtitle caption burn in",
  },
  {
    id: "action-fix-video",
    title: "Fix a Video That Won’t Play",
    desc: "Repair broken containers, missing index headers, and unplayable MOV/MKV/WebM streams into standard MP4/WebM.",
    view: "video_editor",
    path: "/fix-video",
    category: "VIDEO",
    tag: "STREAM REPAIR",
    preset: "fix",
    keywords: "fix a video that wont play repair broken video corrupt mp4 remux video stream",
  },
  {
    id: "action-image-to-video",
    title: "Image to Video",
    desc: "Combine multiple photos into an MP4, WebM, or GIF video slideshow with Ken Burns zoom, crossfades, and background audio.",
    view: "image_to_video",
    path: "/image-to-video",
    category: "VIDEO",
    tag: "SLIDESHOW MAKER",
    keywords: "image to video photo to mp4 slideshow maker combine pictures into video with music",
  },
  {
    id: "action-video-converter",
    title: "Video Converter",
    desc: "Convert and compress single or bulk MP4, WebM, MOV, or turn video clips into looping Animated GIFs locally.",
    view: "video_converter",
    path: "/video-converter",
    category: "VIDEO",
    tag: "VIDEO TRANSCODER",
    keywords: "video converter mp4 to webm webm to mp4 video to gif compress video resize video bulk video",
  },
  {
    id: "action-video-extractor",
    title: "Extract a Frame (Video to Image)",
    desc: "Extract high-res JPG, PNG, or WebP frame sequences, intervals, or single snapshots from videos—with direct download without ZIP.",
    view: "video_extractor",
    path: "/video-extractor",
    category: "VIDEO",
    tag: "FRAME EXTRACTOR",
    keywords: "extract a frame video frame extractor video to jpg extract frames from video thumbnail extractor",
  },
  {
    id: "action-audio-editor",
    title: "Audio Editor Studio",
    desc: "Edit audio in your browser: 400% volume booster, bass booster, 5-band equalizer, speed changer, pitch shifter, and reverse audio.",
    view: "audio_editor",
    path: "/audio-editor",
    category: "AUDIO",
    tag: "AUDIO STUDIO",
    keywords: "audio editor trim audio equalizer bass boost speed up audio reverse audio normalize pitch shift",
  },
  {
    id: "action-audio-volume-booster",
    title: "Audio Volume Booster",
    desc: "Boost quiet MP3, WAV, and M4A audio files up to 400% with soft-clipping limiter and peak normalization.",
    view: "audio_editor",
    path: "/audio-volume-booster",
    category: "AUDIO",
    tag: "GAIN BOOSTER",
    preset: "volume_booster",
    keywords: "audio volume booster make mp3 louder increase audio volume 400% normalize audio",
  },
  {
    id: "action-bass-booster",
    title: "Bass Booster & Equalizer",
    desc: "Apply +6dB Warm, +12dB Deep, or +18dB Sub-Bass boost and sculpt frequencies with a 5-band studio graphic equalizer.",
    view: "audio_editor",
    path: "/bass-booster",
    category: "AUDIO",
    tag: "BASS & 5-BAND EQ",
    preset: "bass_booster",
    keywords: "bass booster audio equalizer 5 band eq sub bass enhancer treble boost",
  },
  {
    id: "action-audio-pitch-speed",
    title: "Change Pitch & Audio Speed",
    desc: "Shift musical pitch up or down (-12 to +12 semitones), change playback speed (0.5x–2.0x), or reverse audio locally.",
    view: "audio_editor",
    path: "/change-audio-pitch",
    category: "AUDIO",
    tag: "PITCH & TEMPO",
    preset: "pitch",
    keywords: "change pitch audio speed changer transpose song semitones reverse audio",
  },
  {
    id: "action-compress-audio",
    title: "Compress Audio (MP3 & WAV)",
    desc: "Shrink single or bulk MP3, WAV, M4A, OGG, and FLAC files by up to 85%—with dedicated MP3 Compressor & WAV Compressor modes.",
    view: "compress_audio",
    path: "/compress-audio",
    category: "AUDIO",
    tag: "MP3 & WAV COMPRESSOR",
    keywords: "compress audio mp3 compressor compress wav reduce audio file size shrink mp3 bulk audio compressor",
  },
  {
    id: "action-audio-converter",
    title: "Audio Converter",
    desc: "Transcode single or bulk MP3, WAV (16/24/8-bit), WebM Opus, OGG, and M4A audio files with custom sample rate and channels.",
    view: "audio_converter",
    path: "/audio-converter",
    category: "AUDIO",
    tag: "AUDIO TRANSCODER",
    keywords: "audio converter mp3 to wav wav to mp3 m4a ogg flac bulk audio converter",
  },
  {
    id: "action-audio-extractor",
    title: "Audio Extractor",
    desc: "Extract lossless WAV, WebM Opus, OGG, or M4A audio tracks from single or bulk MP4, WebM, MOV, and MKV videos.",
    view: "audio_extractor",
    path: "/audio-extractor",
    category: "AUDIO",
    tag: "AUDIO DEMUXER",
    keywords: "extract audio from video video to mp3 video to wav mp4 to wav audio ripper",
  },
  {
    id: "action-compress-pdf",
    title: "Compress PDF",
    desc: "Reduce PDF file size with stream compression and image downsampling.",
    view: "compress_pdf",
    path: "/compress-pdf",
    category: "PDF",
    tag: "PDF ENGINE",
    keywords: "pdf compressor reduce pdf size in kb 100kb 200kb 300kb 500kb shrink pdf file size",
  },
  {
    id: "action-merge-pdf",
    title: "Merge PDF",
    desc: "Join multiple PDF files together with drag-and-drop sorting.",
    view: "merge_pdf",
    path: "/merge-pdf",
    category: "PDF",
    tag: "DOCUMENT JOINER",
    keywords: "combine pdf join pdf binder merge pdf files",
  },
  {
    id: "action-image-to-pdf",
    title: "PDF Maker",
    desc: "Scan documents with your mobile camera or combine photos into a crisp A4, Letter, or auto-fit PDF.",
    view: "image_to_pdf",
    path: "/image-to-pdf",
    category: "PDF",
    tag: "SCANNER & PDF MAKER",
    keywords: "pdf maker document scanner mobile scanner scan to pdf camscanner image to pdf jpg to pdf png to pdf photo to pdf combine images into pdf",
  },
  {
    id: "action-sign-pdf",
    title: "Sign PDF",
    desc: "Draw, type, or stamp visual signatures onto any PDF page locally.",
    view: "sign_pdf",
    path: "/sign-pdf",
    category: "SIGN",
    tag: "SIGNATURE STUDIO",
    keywords: "esign pdf electronic signature stamp sign document visual signature",
  },
  {
    id: "action-pdf-to-word",
    title: "PDF to Word",
    desc: "Extract PDF text and layouts into an editable Word (.docx) file.",
    view: "pdf_to_word",
    path: "/pdf-to-word",
    category: "WORD",
    tag: "DOCX EXTRACTOR",
    keywords: "pdf to docx editable word document pdf to word",
  },
  {
    id: "action-word-to-pdf",
    title: "Word to PDF",
    desc: "Basic local conversion of Word (.docx, .rtf, .txt) files into paginated PDFs.",
    view: "word_to_pdf",
    path: "/word-to-pdf",
    category: "WORD",
    tag: "DOCX TYPESETTER",
    keywords: "docx to pdf doc to pdf microsoft word converter",
  },
  {
    id: "action-passport-photo",
    title: "Passport Photo Maker",
    desc: "Remove backgrounds, set backdrop color, and export 300 DPI biometric photos.",
    view: "passport_photo",
    path: "/passport-photo",
    category: "SIGN",
    tag: "BIOMETRIC STUDIO",
    keywords: "passport size photo maker id photo background remover",
  },
  {
    id: "action-organize-pdf",
    title: "Organize PDF Pages",
    desc: "Reorder, rotate, duplicate, or delete PDF pages visually.",
    view: "organize_pdf",
    path: "/organize-pdf",
    category: "PDF",
    tag: "PAGE ORGANIZER",
    keywords: "rearrange pdf sort pdf rotate pdf pages organize",
  },
  {
    id: "action-remove-pdf-pages",
    title: "Remove PDF Pages",
    desc: "Preview thumbnails and delete unwanted PDF pages losslessly.",
    view: "remove_pdf_pages",
    path: "/remove-pdf-pages",
    category: "PDF",
    tag: "PAGE EXTRACTOR",
    keywords: "delete pdf pages split pdf cut pages remove pages",
  },
  {
    id: "action-pdf-to-images",
    title: "PDF to Images",
    desc: "Export PDF pages as high-quality images or batch download as ZIP.",
    view: "pdf_to_images",
    path: "/pdf-to-images",
    category: "PDF",
    tag: "RASTER EXTRACTOR",
    keywords: "pdf to jpg pdf to png extract images from pdf pages",
  },
  {
    id: "action-lock-pdf",
    title: "Lock PDF",
    desc: "Add basic standard PDF RC4-128 password protection and permission flags.",
    view: "lock_pdf",
    path: "/lock-pdf",
    category: "SIGN",
    tag: "PDF ENCRYPTOR",
    keywords: "protect pdf password encrypt security",
  },
  {
    id: "action-unlock-pdf",
    title: "Unlock PDF",
    desc: "Remove password prompts and printing/copying restrictions from PDFs.",
    view: "unlock_pdf",
    path: "/unlock-pdf",
    category: "SIGN",
    tag: "PDF DECRYPTOR",
    keywords: "remove pdf password decrypt pdf unlock",
  },
  {
    id: "action-watermark-pdf",
    title: "Watermark PDF",
    desc: "Stamp custom text or logo watermarks with rotation and opacity.",
    view: "watermark_pdf",
    path: "/watermark-pdf",
    category: "PDF",
    tag: "WATERMARK STUDIO",
    keywords: "add watermark stamp text logo confidential draft",
  },
  {
    id: "action-pdf-watermark-remover",
    title: "PDF Watermark Remover",
    desc: "Erase diagonal stamps, faded text, and watermarks from PDF pages locally while keeping text sharp.",
    view: "pdf_watermark_remover",
    path: "/remove-pdf-watermark",
    category: "PDF",
    tag: "PDF ERASER",
    keywords: "remove watermark from pdf pdf watermark remover erase stamp clean document",
  },
  {
    id: "action-excel-to-pdf",
    title: "Excel to PDF",
    desc: "Basic local conversion of Excel (.xlsx) and CSV spreadsheets into PDF tables.",
    view: "excel_to_pdf",
    path: "/excel-to-pdf",
    category: "WORD",
    tag: "XLSX TYPESETTER",
    keywords: "xlsx to pdf csv to pdf spreadsheet to pdf",
  },
  {
    id: "action-pdf-to-excel",
    title: "PDF to Excel",
    desc: "Extract tables from PDF pages into editable Excel (.xlsx) or CSV.",
    view: "pdf_to_excel",
    path: "/pdf-to-excel",
    category: "WORD",
    tag: "GRID EXTRACTOR",
    keywords: "pdf to xlsx pdf to csv table extractor",
  },
  {
    id: "action-ppt-to-pdf",
    title: "PowerPoint to PDF",
    desc: "Basic local conversion of PowerPoint (.pptx) slide decks into PDFs.",
    view: "ppt_to_pdf",
    path: "/powerpoint-to-pdf",
    category: "WORD",
    tag: "SLIDE COMPILER",
    keywords: "pptx to pdf ppt to pdf slides to pdf presentation",
  },
  {
    id: "action-pdf-to-ppt",
    title: "PDF to PowerPoint",
    desc: "Transform PDF pages into widescreen PowerPoint (.pptx) presentations.",
    view: "pdf_to_ppt",
    path: "/pdf-to-powerpoint",
    category: "WORD",
    tag: "PPTX BUILDER",
    keywords: "pdf to pptx pdf to slides presentation converter",
  },
  {
    id: "action-word-to-jpg",
    title: "Word to Image",
    desc: "Render Word (.docx, .rtf, .txt) pages into high-res JPG images.",
    view: "word_to_jpg",
    path: "/word-to-jpg",
    category: "WORD",
    tag: "CANVAS RENDERER",
    keywords: "docx to jpg word to image doc to png",
  },
];

const CATEGORY_TABS: { key: CategoryFilter; label: string }[] = [
  { key: "ALL", label: "ALL TOOLS" },
  { key: "VIDEO", label: "VIDEO TOOLS" },
  { key: "AUDIO", label: "AUDIO TOOLS" },
  { key: "IMAGE", label: "IMAGE TOOLS" },
  { key: "PDF", label: "PDF TOOLS" },
  { key: "WORD", label: "WORD & OFFICE" },
  { key: "SIGN", label: "SIGN & SECURITY" },
];

export default function HomeView({
  searchQuery,
  onSearchChange,
  onSelectView,
  selectedCategory: controlledCategory,
  onSelectCategory,
}: HomeViewProps) {
  const [internalCategory, setInternalCategory] = useState<CategoryFilter>("ALL");
  const selectedCategory = controlledCategory ?? internalCategory;
  const setSelectedCategory = (cat: CategoryFilter) => {
    setInternalCategory(cat);
    onSelectCategory?.(cat);
  };
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.matchMedia("(max-width: 767px)").matches : false
  );

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(max-width: 767px)");
    const update = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    setIsMobile(mq.matches);
    mq.addEventListener?.("change", update);
    return () => mq.removeEventListener?.("change", update);
  }, []);

  const availableActions = useMemo(
    () =>
      isMobile
        ? QUICK_ACTIONS.filter((act) => act.id !== "action-video-editor")
        : QUICK_ACTIONS,
    [isMobile]
  );

  const filteredActions = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return availableActions.filter((act) => {
      const matchesCategory = selectedCategory === "ALL" || act.category === selectedCategory;
      if (!matchesCategory) return false;
      if (!q) return true;
      return (
        act.title.toLowerCase().includes(q) ||
        act.desc.toLowerCase().includes(q) ||
        act.tag.toLowerCase().includes(q) ||
        act.view.toLowerCase().includes(q) ||
        act.keywords.toLowerCase().includes(q)
      );
    });
  }, [availableActions, searchQuery, selectedCategory]);

  const handleCardClick = (e: React.MouseEvent<HTMLAnchorElement>, action: QuickActionItem) => {
    e.preventDefault();
    onSelectView(action.view, false, action.preset, action.path);
  };

  return (
    <section
      className="space-y-4 sm:space-y-5 animate-fade-in select-none"
      id="home-view"
      aria-label="System Deck"
      onCopy={(e) => e.preventDefault()}
      onCut={(e) => e.preventDefault()}
    >
      {/* Row 1: Unified Command Deck (Search + View Switcher + Category Tabs) */}
      <div className="bg-black border-2 border-zinc-800 rounded-2xl sm:rounded-xl p-3 sm:p-4 space-y-3 select-none">
        <div className="flex flex-col-reverse lg:flex-row lg:items-center justify-between gap-3">
          {/* Category Filter Tabs */}
          <div
            className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto pb-0.5 lg:pb-0 sm:flex-wrap scrollbar-none -mx-1 px-1 snap-x snap-mandatory touch-pan-x select-none"
            role="tablist"
            aria-label="Tool Categories"
          >
            {CATEGORY_TABS.map((tab) => {
              const isActive = selectedCategory === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setSelectedCategory(tab.key)}
                  className={`snap-start whitespace-nowrap shrink-0 min-h-[40px] sm:min-h-0 px-3.5 sm:px-3 py-2 sm:py-1.5 text-xs font-mono font-bold uppercase rounded-xl sm:rounded-lg border-2 transition-all duration-200 cursor-pointer active:scale-95 select-none ${
                    isActive
                      ? "bg-white text-black border-white shadow-[2px_2px_0_0_#ffffff]"
                      : "bg-black text-zinc-400 border-zinc-800 hover:border-zinc-600 hover:text-white"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Search Input + Grid/List Toggle */}
          <div className="flex items-center gap-2 w-full lg:w-auto lg:min-w-[380px] xl:min-w-[440px]">
            <div className="relative flex-1">
              <input
                type="search"
                placeholder="Search tools (PDF, video, MP3, KB...)"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                onCopy={(e) => e.preventDefault()}
                className="w-full h-11 sm:h-10 pl-10 pr-9 bg-zinc-950 border border-zinc-800 hover:border-zinc-700 text-white rounded-xl sm:rounded-lg text-sm sm:text-xs leading-normal font-mono placeholder:text-zinc-500 focus:outline-none focus:border-white transition-colors"
                aria-label="Search available tools and file types"
              />
              <Search
                className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => onSearchChange("")}
                  aria-label="Clear search"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center rounded-lg text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Grid / List View Mode Toggle */}
            <div
              className="flex items-center bg-zinc-950 border-2 border-zinc-800 rounded-xl sm:rounded-lg p-0.5 shrink-0"
              role="group"
              aria-label="Layout View"
            >
              <button
                type="button"
                onClick={() => setViewMode("grid")}
                aria-label="Grid view"
                aria-pressed={viewMode === "grid"}
                title="Grid View"
                className={`w-10 h-10 sm:w-8 sm:h-8 rounded-lg sm:rounded-md flex items-center justify-center cursor-pointer transition-colors ${
                  viewMode === "grid"
                    ? "bg-white text-black"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode("list")}
                aria-label="List view"
                aria-pressed={viewMode === "list"}
                title="List View"
                className={`w-10 h-10 sm:w-8 sm:h-8 rounded-lg sm:rounded-md flex items-center justify-center cursor-pointer transition-colors ${
                  viewMode === "list"
                    ? "bg-white text-black"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                <List className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Row 2 inside Command Bar: Privacy Guarantee + Count */}
        <div className="pt-2.5 border-t border-zinc-800/80 flex items-center justify-between gap-2 text-[11px] font-mono select-none">
          <span className="font-semibold text-emerald-400 flex items-center gap-1.5 truncate">
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">100% Local · Zero Uploads</span>
          </span>
          <span className="text-zinc-400 text-[11px] shrink-0 tabular-nums">
            <strong className="text-white">{filteredActions.length}</strong> / {availableActions.length} tools
          </span>
        </div>
      </div>

      {/* Row 3: Quick Actions (Grid or List Mode) */}
      {viewMode === "grid" ? (
        <div
          key={`grid_${selectedCategory}`}
          className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-3 sm:gap-4 select-none"
        >
          {filteredActions.map((action, idx) => {
            return (
              <a
                key={action.id}
                href={action.path}
                draggable={false}
                onDragStart={(e) => e.preventDefault()}
                onClick={(e) => handleCardClick(e, action)}
                style={{
                  animationDelay: `${Math.min(idx * 8, 80)}ms`,
                }}
                aria-label={`Open ${action.title}`}
                className="module-card-interactive animate-card-enter bg-black border-2 border-zinc-800 rounded-2xl sm:rounded-xl p-3.5 sm:p-4 md:p-5 hover:border-white flex flex-col justify-between group cursor-pointer hover:bg-zinc-950 no-underline text-inherit shadow-[2px_2px_0_0_#27272a] hover:shadow-[3px_3px_0_0_#ffffff] active:scale-[0.98] select-none"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-2.5 sm:mb-3.5">
                    <ModuleIconBadge view={action.view} size="md" />
                  </div>
                  <h3 className="font-sans font-bold text-[13px] sm:text-base tracking-tight text-white mb-3 sm:mb-1.5 leading-snug transition-colors duration-150 line-clamp-2 min-h-[2.25rem] sm:min-h-0 select-none">
                    {action.title}
                  </h3>
                  <p className="hidden sm:block text-xs text-zinc-400 font-mono leading-snug mb-4 sm:line-clamp-3 select-none">
                    {action.desc}
                  </p>
                </div>

                {/* Action Button */}
                <div className="w-full min-h-[38px] sm:min-h-0 text-center py-2 sm:py-2.5 px-2 bg-white text-black group-hover:bg-zinc-200 text-[11px] sm:text-xs font-mono font-bold uppercase border-2 border-white transition-all duration-150 flex items-center justify-center gap-1.5 rounded-xl sm:rounded-lg shadow-[1px_1px_0_0_#ffffff] sm:shadow-[2px_2px_0_0_#ffffff] select-none">
                  <span>OPEN</span>
                  <span className="hidden sm:inline">TOOL</span>
                  <ArrowRight
                    className="w-3.5 h-3.5 transition-transform duration-150 group-hover:translate-x-1 shrink-0"
                    aria-hidden="true"
                  />
                </div>
              </a>
            );
          })}
        </div>
      ) : (
        <div key={`list_${selectedCategory}`} className="flex flex-col gap-2.5 select-none">
          {filteredActions.map((action, idx) => {
            return (
              <a
                key={action.id}
                href={action.path}
                draggable={false}
                onDragStart={(e) => e.preventDefault()}
                onClick={(e) => handleCardClick(e, action)}
                style={{
                  animationDelay: `${Math.min(idx * 6, 60)}ms`,
                }}
                aria-label={`Open ${action.title}`}
                className="module-card-interactive animate-card-enter min-h-[58px] sm:min-h-[64px] bg-black border-2 border-zinc-800 rounded-2xl sm:rounded-xl p-3 sm:p-3.5 hover:border-white flex items-center justify-between gap-3 group cursor-pointer hover:bg-zinc-950 no-underline text-inherit shadow-[2px_2px_0_0_#27272a] hover:shadow-[3px_3px_0_0_#ffffff] active:scale-[0.99] select-none"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <ModuleIconBadge view={action.view} size="md" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <h3 className="font-sans font-bold text-sm md:text-base tracking-tight text-white truncate select-none">
                        {action.title}
                      </h3>
                      <span className="hidden sm:inline-block text-[10px] font-mono text-zinc-500 shrink-0 select-none">
                        · {action.tag}
                      </span>
                    </div>
                    <p className="hidden sm:block text-xs text-zinc-400 font-mono truncate mt-0.5 select-none">
                      {action.desc}
                    </p>
                  </div>
                </div>

                <div className="shrink-0 min-h-[38px] flex items-center gap-1.5 px-3 py-2 bg-white text-black text-[11px] sm:text-xs font-mono font-bold uppercase rounded-xl sm:rounded-lg border-2 border-white shadow-[1px_1px_0_0_#ffffff] select-none">
                  <span className="hidden sm:inline">OPEN TOOL</span>
                  <ArrowRight className="w-4 h-4 sm:w-3.5 sm:h-3.5 group-hover:translate-x-0.5 transition-transform" />
                </div>
              </a>
            );
          })}
        </div>
      )}

      {filteredActions.length === 0 && (
        <div className="p-8 text-center border-2 border-dashed border-zinc-800 rounded-2xl font-mono text-xs text-zinc-400 space-y-3 select-none">
          <p>NO TOOLS MATCH "{searchQuery.toUpperCase()}"</p>
          <button
            type="button"
            onClick={() => {
              onSearchChange("");
              setSelectedCategory("ALL");
            }}
            className="px-4 py-2 bg-white text-black rounded-lg font-bold uppercase text-xs cursor-pointer"
          >
            Reset Filters
          </button>
        </div>
      )}
    </section>
  );
}
