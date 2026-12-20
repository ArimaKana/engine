import { WebGLEngine } from "@galacean/engine-rhi-webgl";
import { afterEach, describe, expect, it, vi } from "vitest";
// @ts-ignore
import { XRSessionMode, XRSessionState } from "../../../packages/xr/dist/module.js";
// @ts-ignore
import { WebXRDevice } from "../../../packages/xr-webxr/dist/module.js";

describe("XRSessionManager & WebXRDevice", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("cancels the previous RAF loop before switching state across run/stop/exit without duplicating loops", async () => {
    const activeWindowRafs = new Map<number, FrameRequestCallback>();
    let nextWindowId = 1;
    const origWindowRaf = window.requestAnimationFrame;
    const origWindowCaf = window.cancelAnimationFrame;

    window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      const id = nextWindowId++;
      activeWindowRafs.set(id, cb);
      return id;
    }) as typeof window.requestAnimationFrame;
    window.cancelAnimationFrame = ((id: number) => {
      activeWindowRafs.delete(id);
    }) as typeof window.cancelAnimationFrame;

    const activeXRRafs = new Map<number, FrameRequestCallback>();
    let nextXRId = 1000;
    let exitCallback: (() => void) | null = null;

    const createMockSession = () => ({
      frame: null as any,
      framebuffer: null as any,
      framebufferWidth: 0,
      framebufferHeight: 0,
      frameRate: 90,
      supportedFrameRates: new Float32Array([90]),
      events: [],
      requestAnimationFrame: (cb: FrameRequestCallback) => {
        const id = nextXRId++;
        activeXRRafs.set(id, cb);
        return id;
      },
      cancelAnimationFrame: (id: number) => {
        activeXRRafs.delete(id);
      },
      start: vi.fn(),
      stop: vi.fn(),
      end: vi.fn(() => {
        if (exitCallback) {
          const cb = exitCallback;
          exitCallback = null;
          cb();
        }
        return Promise.resolve();
      }),
      setSessionExitCallBack: (cb: () => void) => {
        exitCallback = cb;
      },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      resetEvents: vi.fn(),
      getFixedFoveation: () => 0,
      setFixedFoveation: vi.fn()
    });

    const mockDevice: any = {
      isSupportedSessionMode: vi.fn(() => Promise.resolve()),
      isSupportedFeature: vi.fn(() => false),
      createPlatformFeature: vi.fn(() => null),
      requestSession: vi.fn(() => Promise.resolve(createMockSession()))
    };

    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 64;
    const engine = await WebGLEngine.create({ canvas, xrDevice: mockDevice });

    try {
      const root = engine.sceneManager.activeScene.createRootEntity("xr-origin");
      engine.xrManager.origin = root;
      engine.run();

      expect(activeWindowRafs.size).to.eq(1);
      expect(activeXRRafs.size).to.eq(0);

      // Enter XR with autoRun=true: window RAF must be cancelled before switching to XR RAF
      await engine.xrManager.enterXR(XRSessionMode.VR, true);
      expect(engine.xrManager.sessionManager.state).to.eq(XRSessionState.Running);
      expect(activeWindowRafs.size).to.eq(0);
      expect(activeXRRafs.size).to.eq(1);

      // Calling run() again while already Running must be a no-op
      engine.xrManager.sessionManager.run();
      expect(activeWindowRafs.size).to.eq(0);
      expect(activeXRRafs.size).to.eq(1);

      // Repeated stop()/run() cycles must keep active RAF count strictly at 1
      for (let i = 0; i < 3; i++) {
        engine.xrManager.sessionManager.stop();
        expect(engine.xrManager.sessionManager.state).to.eq(XRSessionState.Paused);
        expect(activeXRRafs.size).to.eq(0);
        expect(activeWindowRafs.size).to.eq(1);

        engine.xrManager.sessionManager.run();
        expect(engine.xrManager.sessionManager.state).to.eq(XRSessionState.Running);
        expect(activeWindowRafs.size).to.eq(0);
        expect(activeXRRafs.size).to.eq(1);
      }

      // Exiting XR while Running must cancel XR RAF before clearing _platformSession and resume window RAF
      await engine.xrManager.exitXR();
      expect(engine.xrManager.sessionManager.state).to.eq(XRSessionState.None);
      expect(activeXRRafs.size).to.eq(0);
      expect(activeWindowRafs.size).to.eq(1);
    } finally {
      engine.destroy();
      window.requestAnimationFrame = origWindowRaf;
      window.cancelAnimationFrame = origWindowCaf;
    }
  });

  it("WebXRDevice uses baseLayer on WebGL2 browsers with layers API and ends session on failure", async () => {
    const origXRDescriptor = Object.getOwnPropertyDescriptor(navigator, "xr");
    const origXRWebGLLayer = (globalThis as any).XRWebGLLayer;

    class MockXRWebGLLayer {
      static getNativeFramebufferScaleFactor = vi.fn(() => 1.0);
      framebuffer = null;
      framebufferWidth = 1024;
      framebufferHeight = 1024;
      fixedFoveation = 0;
      constructor(
        public session: any,
        public context: any,
        public init?: any
      ) {}
    }

    (globalThis as any).XRWebGLLayer = MockXRWebGLLayer;

    const createNativeSession = (refSpaceReject = false) => {
      const endSpy = vi.fn(() => Promise.resolve());
      const updateRenderStateSpy = vi.fn((state: any) => {
        if ("layers" in state) {
          throw new DOMException("Layers feature not enabled", "NotSupportedError");
        }
      });
      return {
        // Simulate modern WebGL2 WebXR Layers browser where renderState.layers is defined (empty array)
        renderState: { layers: [] as any[] },
        frameRate: 90,
        supportedFrameRates: new Float32Array([90]),
        updateRenderState: updateRenderStateSpy,
        requestReferenceSpace: vi.fn(() =>
          refSpaceReject ? Promise.reject(new Error("Reference space unsupported")) : Promise.resolve({} as any)
        ),
        requestAnimationFrame: vi.fn(() => 1),
        cancelAnimationFrame: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        end: endSpy
      };
    };

    try {
      // 1. WebGL2 with session.renderState.layers defined must use baseLayer instead of throwing NotSupportedError
      const successSession = createNativeSession(false);
      Object.defineProperty(navigator, "xr", {
        configurable: true,
        value: {
          isSessionSupported: vi.fn(() => Promise.resolve(true)),
          requestSession: vi.fn(() => Promise.resolve(successSession))
        }
      });

      const device = new WebXRDevice();
      const makeXRCompatible = vi.fn(() => Promise.resolve());
      const mockRhi: any = {
        isWebGL2: true,
        gl: {
          getContextAttributes: () => ({ antialias: true, depth: true, stencil: false }),
          makeXRCompatible
        }
      };

      const webXRSession = await device.requestSession(mockRhi, XRSessionMode.VR, []);
      expect(webXRSession).not.to.be.undefined;
      expect(successSession.updateRenderState).toHaveBeenCalledTimes(1);
      const renderStateArg = successSession.updateRenderState.mock.calls[0][0];
      expect(renderStateArg.baseLayer).to.be.an.instanceOf(MockXRWebGLLayer);
      expect("layers" in renderStateArg).to.be.false;
      expect(successSession.end).not.toHaveBeenCalled();

      // 2. Null context attributes must reject cleanly, end the native session, and skip makeXRCompatible
      const nullAttrSession = createNativeSession(false);
      Object.defineProperty(navigator, "xr", {
        configurable: true,
        value: {
          isSessionSupported: vi.fn(() => Promise.resolve(true)),
          requestSession: vi.fn(() => Promise.resolve(nullAttrSession))
        }
      });
      const makeXRCompatibleNullAttr = vi.fn(() => Promise.resolve());
      await expect(
        device.requestSession(
          {
            isWebGL2: true,
            gl: {
              getContextAttributes: () => null,
              makeXRCompatible: makeXRCompatibleNullAttr
            }
          } as any,
          XRSessionMode.VR,
          []
        )
      ).rejects.toThrow("GetContextAttributes Error!");
      expect(makeXRCompatibleNullAttr).not.toHaveBeenCalled();
      expect(nullAttrSession.end).toHaveBeenCalledTimes(1);

      // 3. Failure in requestReferenceSpace must end the native session and reset XRSessionManager state to None
      const failingSession = createNativeSession(true);
      Object.defineProperty(navigator, "xr", {
        configurable: true,
        value: {
          isSessionSupported: vi.fn(() => Promise.resolve(true)),
          requestSession: vi.fn(() => Promise.resolve(failingSession))
        }
      });

      const canvas = document.createElement("canvas");
      canvas.width = 64;
      canvas.height = 64;
      const engine = await WebGLEngine.create({ canvas, xrDevice: device });
      try {
        const gl = (engine as any)._hardwareRenderer.gl;
        gl.makeXRCompatible = vi.fn(() => Promise.resolve());
        engine.xrManager.origin = engine.sceneManager.activeScene.createRootEntity("xr-origin");

        await expect(engine.xrManager.enterXR(XRSessionMode.VR, true)).rejects.toThrow("Reference space unsupported");
        expect(failingSession.end).toHaveBeenCalledTimes(1);
        expect(engine.xrManager.sessionManager.state).to.eq(XRSessionState.None);
      } finally {
        engine.destroy();
      }
    } finally {
      if (origXRDescriptor) {
        Object.defineProperty(navigator, "xr", origXRDescriptor);
      } else {
        delete (navigator as any).xr;
      }
      if (origXRWebGLLayer === undefined) {
        delete (globalThis as any).XRWebGLLayer;
      } else {
        (globalThis as any).XRWebGLLayer = origXRWebGLLayer;
      }
    }
  });
});
