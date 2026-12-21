import { Preload } from '../main/preload'
import type { startFrameGeneration, stopFrameGeneration, setSharpness, videoRuntime } from '../../main/videoEffects'

/* eslint-disable */
declare global {
    interface Window {
        XStreaming: typeof Preload;
        videoEffects?: { metal: boolean, vulkan: boolean, windowsVulkan: boolean, start: typeof startFrameGeneration, stop: typeof stopFrameGeneration, setSharpness: typeof setSharpness, runtime: typeof videoRuntime,
            prepareVideo?: () => void, compressedVideo?: (data: Uint8Array, timestamp: number, key: boolean) => boolean | null };
        _xboxTitleId: any;
        gpState?: any;
    }
}
/* eslint-enable */
