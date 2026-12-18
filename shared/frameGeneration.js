// Both the desktop preload and the settings page consume this list.
/** @type {ReadonlyArray<{ id: string, engine: "intel" | "lsfg" | "cuda", label: string }>} */
export const frameGenerators = [
  { id: "intel2", engine: "intel", label: "Intel XeFG 2×" },
  { id: "lsfg", engine: "lsfg", label: "Lossless Scaling · LSFG 3.1" },
  { id: "xe2", engine: "cuda", label: "CUDA XeMFG 2×" },
  { id: "xe4", engine: "cuda", label: "CUDA XeMFG 4×" },
  { id: "xe6", engine: "cuda", label: "CUDA XeMFG 6×" },
];

/** @param {string} mode */
export function frameGenerator(mode) {
  return frameGenerators.find(item => item.id === mode);
}
