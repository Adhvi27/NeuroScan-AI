import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { MULTIPLANAR_TYPE, Niivue, SHOW_RENDER, SLICE_TYPE } from "@niivue/niivue";
import type { RegionLegendEntry } from "@/lib/segmentationRegions";

const RED_TUMOR = [239, 68, 68] as const;
const SEG_COLORMAP = "neuroscan_clinical_regions";

function buildLabelMap(
  legend: RegionLegendEntry[],
  visibleLabels: Record<number, boolean>,
  redLabels?: number[],
) {
  const maxLabel = Math.max(3, ...legend.map((e) => e.label_id));
  const R: number[] = [];
  const G: number[] = [];
  const B: number[] = [];
  const A: number[] = [];
  const I: number[] = [];

  // The mask is a scalar NIfTI (0 = background, positive integers = labels).
  // Its display window is 0.5..maxLabel+0.5, so map each class to the matching
  // normalized intensity band. Keep LUT entry zero transparent for background.
  for (let index = 0; index < 256; index++) {
    const id = index === 0 ? 0 : Math.min(maxLabel, Math.max(1, Math.round(0.5 + (index / 255) * maxLabel)));
    const entry = legend.find((item) => item.label_id === id);
    const isRedHighlight = redLabels?.includes(id) ?? false;
    const rgb = isRedHighlight ? RED_TUMOR : entry?.color_rgb ?? [200, 160, 80];
    const show = id > 0 && visibleLabels[id] !== false && (!redLabels || isRedHighlight);
    R.push(rgb[0]);
    G.push(rgb[1]);
    B.push(rgb[2]);
    A.push(show ? 255 : 0);
    I.push(index);
  }

  return { R, G, B, A, I };
}

function applySegmentationColormaps(
  nv: Niivue,
  legend: RegionLegendEntry[],
  visibleLabels: Record<number, boolean>,
  redLabels: number[],
  showTumorHighlight: boolean,
) {
  nv.addColormap(SEG_COLORMAP, buildLabelMap(legend, visibleLabels, showTumorHighlight ? redLabels : undefined));
  if (nv.volumes[1]) nv.volumes[1].colormap = SEG_COLORMAP;
  if (nv.volumes.length > 1) nv.updateGLVolume();
}

export type MprLayout = "multiplanar" | "axial" | "coronal" | "sagittal";
export type MprInteraction = "crosshair" | "pan" | "window";

export type MprViewerHandle = {
  zoomBy: (factor: number) => void;
  setInteraction: (mode: MprInteraction) => void;
  nudgeSlice: (delta: number) => void;
  setWindow: (brightness: number, contrast: number) => void;
  resetView: () => void;
  getVoxel: () => number[] | null;
  getSliceInfo: () => { index: number; total: number };
  setSlice: (index: number) => void;
  setOverlayOpacity: (opacity: number) => void;
  setTumorHighlight: (enabled: boolean) => void;
};

function layoutToSliceType(layout: MprLayout): SLICE_TYPE {
  switch (layout) {
    case "axial":
      return SLICE_TYPE.AXIAL;
    case "coronal":
      return SLICE_TYPE.CORONAL;
    case "sagittal":
      return SLICE_TYPE.SAGITTAL;
    default:
      return SLICE_TYPE.MULTIPLANAR;
  }
}

type Props = {
  volumeUrl: string;
  maskUrl?: string;
  layout?: MprLayout;
  className?: string;
  height?: number | string;
  regionLegend?: RegionLegendEntry[];
  visibleLabels?: Record<number, boolean>;
  tumorHighlightLabels?: number[];
  showTumorHighlight?: boolean;
  overlayOpacity?: number;
  showMri?: boolean;
  tone?: "default" | "clinical";
  hideCaption?: boolean;
  show3DRender?: boolean;
  onReady?: () => void;
  onLocationChange?: (voxel: number[]) => void;
};

export const NiiVueMprViewer = forwardRef<MprViewerHandle, Props>(function NiiVueMprViewer(
  {
    volumeUrl,
    maskUrl,
    layout = "multiplanar",
    className,
    height = 420,
    regionLegend = [],
    visibleLabels = {},
    tumorHighlightLabels = [],
    showTumorHighlight = false,
    overlayOpacity = 0.65,
    showMri = true,
    tone = "default",
    hideCaption = false,
    show3DRender = false,
    onReady,
    onLocationChange,
  },
  ref,
) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const nvRef = useRef<Niivue | null>(null);
  const layoutRef = useRef(layout);
  const baseWindow = useRef<{ min: number; max: number } | null>(null);
  const onReadyRef = useRef(onReady);
  const onLocationChangeRef = useRef(onLocationChange);
  const viewerConfigRef = useRef({ regionLegend, visibleLabels, showMri, tumorHighlightLabels, showTumorHighlight, overlayOpacity });
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);

  layoutRef.current = layout;
  onReadyRef.current = onReady;
  onLocationChangeRef.current = onLocationChange;
  viewerConfigRef.current = { regionLegend, visibleLabels, showMri, tumorHighlightLabels, showTumorHighlight, overlayOpacity };

  useImperativeHandle(ref, () => ({
    zoomBy(factor) {
      const nv = nvRef.current;
      if (!nv) return;
      const next = Math.min(8, Math.max(0.35, nv.volScaleMultiplier * factor));
      nv.volScaleMultiplier = next;
      nv.drawScene();
    },
    setInteraction(mode) {
      const nv = nvRef.current;
      if (!nv) return;
      nv.setDragMode(mode === "pan" ? "pan" : mode === "window" ? "contrast" : "crosshair");
    },
    nudgeSlice(delta) {
      const nv = nvRef.current;
      const image = nv?.volumes[0];
      if (!nv || !image?.dims) return;
      const current = layoutRef.current;
      const axis = current === "sagittal" ? 0 : current === "coronal" ? 1 : 2;
      const total = image.dims[axis + 1] ?? 1;
      const vox = nv.frac2vox(nv.scene.crosshairPos);
      const target = Math.max(0, Math.min(total - 1, Math.round(vox[axis] ?? 0) + delta));
      nv.scene.crosshairPos[axis] = target / Math.max(1, total - 1);
      nv.createOnLocationChange(2 - axis);
      nv.drawScene();
    },
    setWindow(brightness, contrast) {
      const nv = nvRef.current;
      const base = baseWindow.current;
      const vol = nv?.volumes[0];
      if (!nv || !base || !vol) return;
      const center = (base.min + base.max) / 2;
      const half = Math.max((base.max - base.min) / 2, 1e-6);
      const width = half / Math.max(0.2, contrast);
      const shift = brightness * half;
      vol.cal_min = center + shift - width;
      vol.cal_max = center + shift + width;
      nv.updateGLVolume();
    },
    resetView() {
      const nv = nvRef.current;
      if (!nv) return;
      nv.volScaleMultiplier = 1;
      nv.setDragMode("crosshair");
      const vol = nv.volumes[0];
      const base = baseWindow.current;
      if (vol && base) {
        vol.cal_min = base.min;
        vol.cal_max = base.max;
        nv.updateGLVolume();
      }
      nv.scene.crosshairPos = [0.5, 0.5, 0.5];
      nv.drawScene();
    },
    getVoxel() {
      const vox = nvRef.current?.vox;
      return vox ? [...vox] : null;
    },
    getSliceInfo() {
      const nv = nvRef.current;
      const image = nv?.volumes[0];
      if (!nv || !image?.dims) return { index: 0, total: 1 };
      const axis = layoutRef.current === "sagittal" ? 0 : layoutRef.current === "coronal" ? 1 : 2;
      const dimensions = image.dims;
      const voxel = nv.vox ?? [0, 0, 0];
      return { index: Math.round(voxel[axis] ?? 0), total: dimensions[axis + 1] ?? 1 };
    },
    setSlice(index) {
      const nv = nvRef.current;
      if (!nv?.volumes[0]?.dims) return;
      const axis = layoutRef.current === "sagittal" ? 0 : layoutRef.current === "coronal" ? 1 : 2;
      const dimensions = nv.volumes[0].dims;
      const target = Math.max(0, Math.min((dimensions[axis + 1] ?? 1) - 1, Math.round(index)));
      const span = Math.max(1, (dimensions[axis + 1] ?? 1) - 1);
      nv.scene.crosshairPos[axis] = target / span;
      nv.createOnLocationChange(2 - axis);
      nv.drawScene();
    },
    setOverlayOpacity(opacity) {
      const nv = nvRef.current;
      if (!nv || nv.volumes.length < 2) return;
      const value = Math.max(0, Math.min(1, opacity));
      nv.setOpacity(1, value);
      nv.drawScene();
    },
    setTumorHighlight(enabled) {
      const nv = nvRef.current;
      if (!nv || !nv.volumes[1]) return;
      applySegmentationColormaps(
        nv,
        viewerConfigRef.current.regionLegend,
        viewerConfigRef.current.visibleLabels,
        viewerConfigRef.current.tumorHighlightLabels,
        enabled,
      );
      nv.drawScene();
    },
  }));

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let cancelled = false;
    const nv = new Niivue({
      backColor: tone === "clinical" ? [0.063, 0.094, 0.125, 1] : [0.05, 0.05, 0.08, 1],
      crosshairColor: tone === "clinical" ? [0.13, 0.78, 0.66, 0.9] : [0.2, 0.85, 0.55, 0.85],
      show3Dcrosshair: true,
      isResizeCanvas: true,
      multiplanarForceRender: true,
      multiplanarLayout: show3DRender ? MULTIPLANAR_TYPE.ROW : MULTIPLANAR_TYPE.AUTO,
      multiplanarEqualSize: show3DRender,
      multiplanarShowRender: show3DRender ? SHOW_RENDER.ALWAYS : SHOW_RENDER.NEVER,
    });
    nvRef.current = nv;
    const viewerConfig = viewerConfigRef.current;
    nv.onLocationChange = (location: unknown) => {
      if (!location || typeof location !== "object") return;
      const vox = (location as { vox?: unknown }).vox;
      if (Array.isArray(vox)) onLocationChangeRef.current?.(vox.map(Number));
    };
    applySegmentationColormaps(nv, viewerConfig.regionLegend, viewerConfig.visibleLabels, viewerConfig.tumorHighlightLabels, viewerConfig.showTumorHighlight);

    (async () => {
      try {
        setLoading(true);
        setError(undefined);
        await nv.attachToCanvas(canvas);
        if (cancelled) return;
        const volumes: Parameters<Niivue["loadVolumes"]>[0] = [
          { url: volumeUrl, colormap: "gray", opacity: viewerConfig.showMri ? 1 : 0 },
        ];
        if (maskUrl) {
          volumes.push({
            url: maskUrl,
            colormap: "gray",
            opacity: viewerConfig.overlayOpacity,
            cal_min: 0.5,
            cal_max: Math.max(3, ...viewerConfig.regionLegend.map((e) => e.label_id)) + 0.5,
          });
        }
        await nv.loadVolumes(volumes);
        if (cancelled) return;
        applySegmentationColormaps(nv, viewerConfig.regionLegend, viewerConfig.visibleLabels, viewerConfig.tumorHighlightLabels, viewerConfig.showTumorHighlight);
        const vol = nv.volumes[0];
        if (vol) {
          baseWindow.current = {
            min: vol.cal_min ?? 0,
            max: vol.cal_max ?? 1,
          };
        }
        nv.setSliceType(layoutToSliceType(layoutRef.current));
        nv.setDragMode("crosshair");
        nv.drawScene();
        onReadyRef.current?.();
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : "Failed to load NIfTI in viewer");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      nvRef.current = null;
      baseWindow.current = null;
    };
  }, [volumeUrl, maskUrl, tone, show3DRender]);

  useEffect(() => {
    const nv = nvRef.current;
    if (!nv || loading) return;
    applySegmentationColormaps(nv, regionLegend, visibleLabels, tumorHighlightLabels, showTumorHighlight);
    if (nv.volumes.length > 0) {
      nv.volumes[0].opacity = showMri ? 1 : 0;
    }
    if (nv.volumes[1]) nv.volumes[1].opacity = overlayOpacity;
    if (nv.volumes.length > 1) nv.updateGLVolume();
    nv.drawScene();
  }, [layout, loading, regionLegend, visibleLabels, showMri, tumorHighlightLabels, showTumorHighlight, overlayOpacity]);

  useEffect(() => {
    const nv = nvRef.current;
    if (!nv || loading) return;
    nv.setSliceType(layoutToSliceType(layout));
    nv.drawScene();
  }, [layout, loading]);

  const frameHeight = typeof height === "number" ? height : undefined;

  return (
    <div className={className}>
      <div
        className={tone === "clinical" ? "relative overflow-hidden bg-black" : "relative overflow-hidden rounded-xl bg-black"}
        style={{ height: frameHeight ?? height }}
      >
        <canvas ref={canvasRef} className="h-full w-full" />
        {show3DRender && layout === "multiplanar" && !loading && !error && (
          <div className="pointer-events-none absolute inset-0 grid grid-cols-2 grid-rows-2" aria-hidden="true">
            <ViewLabel label="AXIAL" />
            <ViewLabel label="CORONAL" align="right" />
            <ViewLabel label="SAGITTAL" align="bottom" />
            <ViewLabel label="3D VOLUME · SEGMENTATION" align="bottom-right" />
          </div>
        )}
        {loading && (
          <div
            className={`absolute inset-0 flex items-center justify-center bg-black/70 text-sm ${
              tone === "clinical" ? "text-[#22C7A9]" : "text-emerald-200"
            }`}
          >
            Loading NIfTI…
          </div>
        )}
        {error && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/80 p-4 text-center text-sm text-red-300">
            {error}
          </div>
        )}
      </div>
      {!hideCaption && (
        <p className="mt-2 text-xs text-slate-500">
          Grayscale = non-tumor MRI. Colored voxels = segmented abnormal regions (toggle in the region panel). Red /
          green / blue = necrosis, edema, enhancing when using BraTS-style labels.
        </p>
      )}
    </div>
  );
});

function ViewLabel({ label, align = "left" }: { label: string; align?: "left" | "right" | "bottom" | "bottom-right" }) {
  const position = {
    left: "items-start justify-start",
    right: "items-start justify-end",
    bottom: "items-end justify-start",
    "bottom-right": "items-end justify-end",
  }[align];
  return (
    <div className={`flex p-2 ${position}`}>
      <span className="border border-white/10 bg-[#101820]/85 px-1.5 py-1 text-[9px] font-semibold tracking-[0.12em] text-[#CBD5E1]">
        {label}
      </span>
    </div>
  );
}
