import { PrimitiveMesh, RenderTarget, Texture2D, TextureFormat } from "@galacean/engine-core";
import { Vector4 } from "@galacean/engine-math";
import { WebGLEngine } from "@galacean/engine-rhi-webgl";
import { describe, beforeAll, expect, it, vi } from "vitest";

describe("GLRenderTarget", () => {
  let engine: WebGLEngine;

  beforeAll(async () => {
    const canvas = document.createElement("canvas");
    engine = await WebGLEngine.create({ canvas });
  });

  describe("lifecycle", () => {
    it("should create and destroy non-MSAA render target", () => {
      const colorTexture = new Texture2D(engine, 512, 512);
      const renderTarget = new RenderTarget(engine, 512, 512, colorTexture, TextureFormat.Depth16, 1);

      // @ts-ignore
      const glRenderTarget = renderTarget._platformRenderTarget as any;

      expect(() => {
        glRenderTarget.activeRenderTarget(0);
        glRenderTarget.blitRenderTarget();
      }).not.toThrow();

      renderTarget.destroy();
    });

    it("should create and destroy MSAA render target", () => {
      const colorTexture = new Texture2D(engine, 512, 512);
      const renderTarget = new RenderTarget(engine, 512, 512, colorTexture, TextureFormat.Depth16, 4);

      // @ts-ignore
      const glRenderTarget = renderTarget._platformRenderTarget as any;

      expect(() => {
        glRenderTarget.activeRenderTarget(0);
        glRenderTarget.blitRenderTarget();
      }).not.toThrow();

      renderTarget.destroy();
    });

    it("should activate depth-less and MSAA render targets safely with omitted or changed mipLevel", () => {
      // @ts-ignore
      const rhi = engine._hardwareRenderer;
      const gl = rhi.gl as WebGL2RenderingContext;
      const viewport = new Vector4(0, 0, 1, 1);

      // 1. Depth-less RT with omitted mipLevel (undefined) and non-zero mipLevel
      const colorTexture = new Texture2D(engine, 64, 32, TextureFormat.R8G8B8A8, true);
      const depthlessRT = new RenderTarget(engine, 64, 32, colorTexture, null, 1);
      // Clear any previous GL error
      while (gl.getError() !== gl.NO_ERROR) {}

      expect(() => {
        rhi.activeRenderTarget(depthlessRT, viewport, false, undefined);
        rhi.activeRenderTarget(depthlessRT, viewport, false, 0);
        rhi.activeRenderTarget(depthlessRT, viewport, false, 1);
        rhi.activeRenderTarget(depthlessRT, viewport, false, 6);
      }).not.toThrow();
      expect(gl.getError()).to.eq(gl.NO_ERROR);

      depthlessRT.destroy(true);
      colorTexture.destroy(true);

      // 2. Non-MSAA depth RT should not reallocate renderbufferStorage when alternating undefined and 0
      const depthColorTex = new Texture2D(engine, 64, 64);
      const depthRT = new RenderTarget(engine, 64, 64, depthColorTex, TextureFormat.Depth16, 1);
      const rboSpy = vi.spyOn(gl, "renderbufferStorage");
      rhi.activeRenderTarget(depthRT, viewport, false, undefined);
      rhi.activeRenderTarget(depthRT, viewport, false, 0);
      expect(rboSpy).not.toHaveBeenCalled();
      rboSpy.mockRestore();

      depthRT.destroy(true);
      depthColorTex.destroy(true);

      // 3. MSAA RT with omitted mipLevel should not produce GL_INVALID_OPERATION
      const msaaColorTex = new Texture2D(engine, 64, 64);
      const msaaRT = new RenderTarget(engine, 64, 64, msaaColorTex, TextureFormat.Depth16, 4);
      while (gl.getError() !== gl.NO_ERROR) {}
      expect(() => {
        rhi.activeRenderTarget(msaaRT, viewport, false, undefined);
        rhi.activeRenderTarget(msaaRT, viewport, false, 0);
      }).not.toThrow();
      expect(gl.getError()).to.eq(gl.NO_ERROR);

      msaaRT.destroy(true);
      msaaColorTex.destroy(true);
    });

    it("should assign newly created platformPrimitive on Primitive._rebuild()", () => {
      const mesh = PrimitiveMesh.createCuboid(engine);
      // @ts-ignore
      const primitive = mesh._primitive;
      const oldPlatformPrimitive = primitive._platformPrimitive;
      primitive._rebuild();
      expect(primitive._platformPrimitive).not.to.eq(oldPlatformPrimitive);
      expect(primitive._platformPrimitive).not.to.be.undefined;
      mesh.destroy(true);
    });
  });

});
