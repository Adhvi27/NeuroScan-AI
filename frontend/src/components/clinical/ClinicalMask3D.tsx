import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Canvas } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import * as THREE from "three";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import { absoluteApiUrl, regionMeshUrl, type SegmentationResponse } from "@/lib/api";
import type { RegionLegendEntry } from "@/lib/segmentationRegions";

type Surface = {
  entry: RegionLegendEntry;
  volumeCm3?: number | null;
  geometry: THREE.BufferGeometry;
};

export function ClinicalMask3D({ analysis }: { analysis: SegmentationResponse }) {
  const [surfaces, setSurfaces] = useState<Surface[]>([]);
  const [visible, setVisible] = useState<Record<number, boolean>>({});
  const [colors, setColors] = useState<Record<number, string>>({});
  const [opacity, setOpacity] = useState(0.8);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const [resetToken, setResetToken] = useState(0);
  const controls = useRef<OrbitControlsImpl>(null);
  const legend = useMemo(() => analysis.region_legend ?? [], [analysis.region_legend]);
  const regions = useMemo(
    () => analysis.regions.filter((region) => (region.label_id ?? 0) > 0 && region.volume_voxels > 0),
    [analysis.regions],
  );

  useEffect(() => {
    if (!regions.length) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clear the prior analysis mesh when switching jobs.
      setSurfaces([]);
      return;
    }
    let cancelled = false;
    const loader = new STLLoader();
    setLoading(true);
    setError(undefined);
    Promise.all(
      regions.map(async (region) => {
        const labelId = region.label_id ?? 0;
        const response = await fetch(absoluteApiUrl(regionMeshUrl(analysis.job_id, labelId)));
        if (!response.ok) {
          const detail = await response.text();
          throw new Error(detail || `Surface extraction failed for ${region.region}.`);
        }
        const geometry = loader.parse(await response.arrayBuffer());
        const entry = legend.find((item) => item.label_id === labelId) ?? {
          label_id: labelId,
          name: region.region,
          short_name: region.region,
          kind: region.kind ?? "pathology",
          color_rgb: [200, 160, 80] as [number, number, number],
        };
        return { entry, volumeCm3: region.volume_cm3, geometry };
      }),
    )
      .then((loaded) => {
        if (cancelled) {
          loaded.forEach((surface) => surface.geometry.dispose());
          return;
        }
        setSurfaces(loaded);
        setVisible(Object.fromEntries(loaded.map(({ entry }) => [entry.label_id, true])));
        setColors(Object.fromEntries(loaded.map(({ entry }) => [entry.label_id, `#${new THREE.Color(...entry.color_rgb.map((value) => value / 255)).getHexString()}`])));
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : "3D surfaces could not be loaded.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [analysis.job_id, regions, legend]);

  useEffect(() => () => surfaces.forEach((surface) => surface.geometry.dispose()), [surfaces]);

  return (
    <div className="grid min-h-[500px] gap-3 xl:grid-cols-[minmax(0,1fr)_270px]">
      <section className="relative min-h-[420px] border border-white/10 bg-[#101820]">
        {surfaces.length > 0 && !error ? (
          <Canvas camera={{ position: [0, 0, 4], fov: 42 }} dpr={[1, 1.5]}>
            <color attach="background" args={["#101820"]} />
            <ambientLight intensity={1.2} />
            <directionalLight position={[3, 5, 7]} intensity={1.5} />
            <Suspense fallback={null}>
              <SurfaceGroup
                surfaces={surfaces}
                visible={visible}
                colors={colors}
                opacity={opacity}
                resetToken={resetToken}
                controls={controls}
              />
            </Suspense>
          </Canvas>
        ) : (
          <div className="absolute inset-0 flex items-center justify-center p-5 text-center text-xs text-[#94A3B8]" role={error ? "alert" : "status"}>
            {loading ? "Extracting and loading surfaces from the stored segmentation mask…" : error || "No non-zero segmentation regions are available for 3D rendering."}
          </div>
        )}
        {loading && surfaces.length > 0 && (
          <div className="absolute left-2 top-2 border border-white/10 bg-[#17232F]/90 px-2 py-1 text-[11px] text-[#94A3B8]" role="status">
            Loading mesh surfaces…
          </div>
        )}
      </section>
      <aside className="space-y-3 border border-white/10 bg-[#17232F] p-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-[0.12em] text-[#94A3B8]">Mask regions</h2>
          <button type="button" className="text-xs text-[#55A6D9] hover:underline" onClick={() => { controls.current?.reset(); setResetToken((value) => value + 1); }}>
            Reset view
          </button>
        </div>
        <label className="block text-[11px] text-[#94A3B8]" htmlFor="mesh-opacity">Surface opacity · {Math.round(opacity * 100)}%</label>
        <input id="mesh-opacity" type="range" min={0.1} max={1} step={0.05} value={opacity} onChange={(event) => setOpacity(Number(event.target.value))} className="w-full accent-[#22C7A9]" />
        <ul className="space-y-2">
          {surfaces.map(({ entry, volumeCm3 }) => (
            <li key={entry.label_id} className="border border-white/10 bg-[#1D2B38] p-2">
              <label className="flex items-center gap-2 text-xs text-[#F1F5F9]">
                <input type="checkbox" checked={visible[entry.label_id] !== false} onChange={(event) => setVisible((current) => ({ ...current, [entry.label_id]: event.target.checked }))} />
                <input type="color" aria-label={`${entry.name} surface color`} value={colors[entry.label_id] ?? "#c8a050"} onChange={(event) => setColors((current) => ({ ...current, [entry.label_id]: event.target.value }))} className="h-5 w-7 cursor-pointer border-0 bg-transparent p-0" />
                <span>{entry.name}</span>
              </label>
              <p className="mt-1 pl-7 font-mono text-[10px] text-[#94A3B8]">{volumeCm3 != null ? `${volumeCm3} cm³` : "Volume not returned"}</p>
            </li>
          ))}
        </ul>
        <p className="border-t border-white/10 pt-2 text-[10px] leading-relaxed text-[#64748B]">
          Geometry is extracted from the saved segmentation mask in image world coordinates. It represents model labels, not an anatomical brain surface.
        </p>
      </aside>
    </div>
  );
}

function SurfaceGroup({
  surfaces,
  visible,
  colors,
  opacity,
  resetToken,
  controls,
}: {
  surfaces: Surface[];
  visible: Record<number, boolean>;
  colors: Record<number, string>;
  opacity: number;
  resetToken: number;
  controls: React.RefObject<OrbitControlsImpl | null>;
}) {
  const bounds = new THREE.Box3();
  for (const surface of surfaces) {
    surface.geometry.computeBoundingBox();
    if (surface.geometry.boundingBox) bounds.union(surface.geometry.boundingBox);
  }
  const center = bounds.getCenter(new THREE.Vector3());
  const size = bounds.getSize(new THREE.Vector3());
  const scale = 2.8 / Math.max(size.x, size.y, size.z, 1);
  useEffect(() => {
    controls.current?.reset();
  }, [controls, resetToken]);
  return (
    <>
      <group position={[-center.x * scale, -center.y * scale, -center.z * scale]} scale={scale}>
        {surfaces.map(({ entry, geometry }) => (
          <mesh key={entry.label_id} geometry={geometry} visible={visible[entry.label_id] !== false}>
            <meshStandardMaterial color={colors[entry.label_id] ?? "#c8a050"} transparent={opacity < 1} opacity={opacity} roughness={0.55} metalness={0.05} side={THREE.DoubleSide} />
          </mesh>
        ))}
      </group>
      <OrbitControls ref={controls} enablePan enableZoom enableRotate />
    </>
  );
}
