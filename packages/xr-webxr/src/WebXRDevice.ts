import { IHardwareRenderer, IXRDevice } from "@galacean/engine-design";
import { XRFeatureType, XRSessionMode } from "@galacean/engine-xr";
import { parseXRMode } from "./Util";
import { WebXRSession } from "./WebXRSession";
import { WebXRFeature } from "./feature/WebXRFeature";

export class WebXRDevice implements IXRDevice {
  /** @internal */
  static _platformFeatureMap: PlatformFeatureConstructor[] = [];

  isSupportedSessionMode(mode: XRSessionMode): Promise<void> {
    return new Promise((resolve, reject: (reason: Error) => void) => {
      if (!window.isSecureContext) {
        reject(new Error("WebXR is available only in secure contexts (HTTPS)."));
        return;
      }
      if (!navigator.xr) {
        reject(new Error("WebXR isn't available"));
        return;
      }
      navigator.xr.isSessionSupported(parseXRMode(mode)).then((isSupported: boolean) => {
        isSupported ? resolve() : reject(new Error("The current context doesn't support WebXR."));
      }, reject);
    });
  }

  isSupportedFeature(type: XRFeatureType): boolean {
    switch (type) {
      case XRFeatureType.HitTest:
      case XRFeatureType.PlaneTracking:
        return typeof XRPlane !== "undefined";
      case XRFeatureType.AnchorTracking:
        return typeof XRAnchor !== "undefined";
      case XRFeatureType.ImageTracking:
        // @ts-ignore
        return typeof XRImageTrackingResult !== "undefined";
    }
  }

  createPlatformFeature(type: XRFeatureType, ...args: any[]): WebXRFeature {
    const platformFeatureConstructor = WebXRDevice._platformFeatureMap[type];
    return platformFeatureConstructor ? new platformFeatureConstructor(...args) : null;
  }

  async requestSession(
    rhi: IHardwareRenderer,
    mode: XRSessionMode,
    platformFeatures: WebXRFeature[]
  ): Promise<WebXRSession> {
    const sessionMode = parseXRMode(mode);
    const options: XRSessionInit = { requiredFeatures: ["local"], optionalFeatures: [] };
    const promiseArr = [];
    for (let i = 0, n = platformFeatures.length; i < n; i++) {
      const promise = platformFeatures[i]._assembleOptions(options);
      promise && promiseArr.push(promise);
    }
    await Promise.all(promiseArr);

    const session = await navigator.xr.requestSession(sessionMode, options);
    try {
      const { gl } = rhi;
      const attributes = gl.getContextAttributes();
      if (!attributes) {
        throw new Error("GetContextAttributes Error!");
      }
      await gl.makeXRCompatible();
      const scaleFactor = XRWebGLLayer.getNativeFramebufferScaleFactor(session);
      const layerInit = {
        antialias: attributes.antialias,
        alpha: true,
        depth: attributes.depth,
        stencil: attributes.stencil,
        framebufferScaleFactor: scaleFactor
      };
      const layer = new XRWebGLLayer(session, gl, layerInit);
      session.updateRenderState({
        baseLayer: layer
      });
      const referenceSpace = await session.requestReferenceSpace("local");
      return new WebXRSession(session, layer, referenceSpace);
    } catch (error) {
      try {
        await session.end();
      } catch {
        // Ignore cleanup errors when ending a failed session
      }
      throw error;
    }
  }
}

type PlatformFeatureConstructor = new (...args: any[]) => WebXRFeature;
export function registerXRPlatformFeature(type: XRFeatureType) {
  return (platformFeatureConstructor: PlatformFeatureConstructor) => {
    WebXRDevice._platformFeatureMap[type] = platformFeatureConstructor;
  };
}
