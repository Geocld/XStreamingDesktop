import { Preload } from '../main/preload'
import type { startFrameGeneration, stopFrameGeneration, setSharpness } from '../../main/videoEffects'

/* eslint-disable */
declare global {
    interface Window {
        XStreaming: typeof Preload;
        videoEffects?: { start: typeof startFrameGeneration, stop: typeof stopFrameGeneration, setSharpness: typeof setSharpness };
        _xboxTitleId: any;
        gpState?: any;
    }
}
/* eslint-enable */
