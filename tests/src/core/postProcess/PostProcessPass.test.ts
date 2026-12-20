import {
  AntiAliasing,
  Camera,
  Engine,
  PostProcessPass,
  PostProcessPassEvent,
  PostProcessUberPass,
  RenderTarget,
  Scene,
  Texture2D,
  TextureFormat
} from "@galacean/engine-core";
import { WebGLEngine } from "@galacean/engine-rhi-webgl";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

class CustomPass extends PostProcessPass {
  onRender(camera: Camera, srcTexture: Texture2D, destTarget: RenderTarget): void {}
}

describe("PostProcessPass", () => {
  let engine: Engine;
  let engine2: Engine;
  let scene1: Scene;
  let scene2: Scene;

  beforeAll(async function () {
    engine = await WebGLEngine.create({ canvas: document.createElement("canvas") });
    engine2 = await WebGLEngine.create({ canvas: document.createElement("canvas") });
    scene1 = engine.sceneManager.scenes[0];
    scene2 = new Scene(engine);
    engine.sceneManager.addScene(scene2);
    engine.run();
  });

  afterAll(() => {
    engine.destroy();
    engine2.destroy();
  });

  it("internal uber pass", () => {
    const passes1 = engine.postProcessPasses;
    const passes2 = engine2.postProcessPasses;
    const uberPass1 = passes1[0];
    const uberPass2 = passes2[0];

    expect(passes1.length).to.eq(1);
    expect(uberPass1).to.instanceOf(PostProcessUberPass);
    expect(passes2.length).to.eq(1);
    expect(uberPass2).to.instanceOf(PostProcessUberPass);
  });

  it("can't cross engine", () => {
    const passes = engine.postProcessPasses;
    const uberPass = passes[0];

    expect(() => {
      engine2.addPostProcessPass(uberPass);
    }).toThrowError();
  });

  it("add pass", () => {
    const passes = engine.postProcessPasses;
    const customPass = new CustomPass(engine);
    const uberPass = passes[0];

    // Add same pass should not work
    engine.addPostProcessPass(uberPass);
    expect(passes.length).to.eq(1);

    // Add custom pass
    engine.addPostProcessPass(customPass);
    expect(passes.length).to.eq(2);

    // Set isActive
    customPass.isActive = false;
    expect(passes.length).to.eq(2);

    // Destroy
    customPass.destroy();
    expect(passes.length).to.eq(1);
  });

  it("active pass", () => {
    const customPass = new CustomPass(engine);

    // @ts-ignore
    expect(engine._getActivePostProcessPasses().length).to.eq(1);
    engine.addPostProcessPass(customPass);
    // @ts-ignore
    expect(engine._getActivePostProcessPasses().length).to.eq(2);

    customPass.isActive = false;
    // @ts-ignore
    expect(engine._getActivePostProcessPasses().length).to.eq(1);

    customPass.isActive = true;
    // @ts-ignore
    expect(engine._getActivePostProcessPasses().length).to.eq(2);

    customPass.isActive = false;
    // @ts-ignore
    expect(engine._getActivePostProcessPasses().length).to.eq(1);
  });

  it("pass event", () => {
    const uberPass = engine.postProcessPasses[0];
    const customPass = new CustomPass(engine);
    engine.addPostProcessPass(customPass);

    expect(customPass.event).to.eq(PostProcessPassEvent.AfterUber);
    // @ts-ignore
    expect(engine._getActivePostProcessPasses()[0] === uberPass).to.be.true;

    customPass.event = PostProcessPassEvent.BeforeUber;
    // @ts-ignore
    expect(engine._getActivePostProcessPasses()[0] === customPass).to.be.true;

    customPass.destroy();
    // @ts-ignore
    expect(engine._getActivePostProcessPasses()[0] === uberPass).to.be.true;
  });

  it("skips invalid passes, resolves MSAA on >=3 passes, avoids swap depth RBO, and destroys RTs on scene destroy", () => {
    const tempScene = new Scene(engine);
    engine.sceneManager.addScene(tempScene);
    const root = tempScene.createRootEntity("pp_root");
    const cam = root.createChild("cam").addComponent(Camera);
    cam.enablePostProcess = true;
    cam.msaaSamples = 4;

    let invalidPassCalled = 0;
    let validPassCalls = 0;

    class InvalidPass extends PostProcessPass {
      override isValid(): boolean {
        return false;
      }
      onRender(): void {
        invalidPassCalled++;
      }
    }

    class ValidPass extends PostProcessPass {
      override isValid(): boolean {
        return true;
      }
      onRender(): void {
        validPassCalls++;
      }
    }

    const invalidPass = new InvalidPass(engine);
    const pass1 = new ValidPass(engine);
    const pass2 = new ValidPass(engine);
    const pass3 = new ValidPass(engine);
    engine.addPostProcessPass(invalidPass);
    engine.addPostProcessPass(pass1);
    engine.addPostProcessPass(pass2);
    engine.addPostProcessPass(pass3);

    // Trigger one frame to create internal MSAA RT, then spy on _blitRenderTarget
    cam.render();
    expect(invalidPassCalled).to.eq(0);
    expect(validPassCalls).to.eq(3);

    // @ts-ignore
    const ppManager = tempScene.postProcessManager;
    // @ts-ignore
    const swapRT: RenderTarget = ppManager._swapRenderTarget;
    // @ts-ignore
    const outputRT: RenderTarget = ppManager._outputRenderTarget;
    expect(swapRT).not.to.be.null;
    // @ts-ignore
    expect(swapRT._depthFormat).to.eq(null);
    expect(outputRT).not.to.be.null;

    // @ts-ignore
    const internalRT: RenderTarget = cam._renderPipeline._internalColorTarget;
    const blitSpy = vi.spyOn(internalRT, "_blitRenderTarget");
    cam.render();
    // With MSAA and 3 valid passes: initial resolve + resolve after pass 1 writes back into MSAA internalRT
    expect(blitSpy).toHaveBeenCalledTimes(2);

    // Dropping back to 1 valid pass releases swapRT
    pass2.isActive = false;
    pass3.isActive = false;
    cam.render();
    expect(swapRT.destroyed).to.eq(true);

    // Re-enable 2 passes so swapRT is recreated, then destroy scene and verify cleanup
    pass2.isActive = true;
    cam.render();
    // @ts-ignore
    const swapRT2: RenderTarget = ppManager._swapRenderTarget;
    expect(swapRT2.destroyed).to.eq(false);
    tempScene.destroy();
    expect(swapRT2.destroyed).to.eq(true);
    expect(outputRT.destroyed).to.eq(true);

    invalidPass.destroy();
    pass1.destroy();
    pass2.destroy();
    pass3.destroy();
  });

  it("FinalSRGB and FinalAntiAliasing do not produce NaN on zero-alpha transparent outputs", () => {
    const tempScene = new Scene(engine);
    tempScene.background.solidColor.set(0, 0, 0, 0);
    engine.sceneManager.addScene(tempScene);
    const root = tempScene.createRootEntity("nan_root");
    const cam = root.createChild("cam").addComponent(Camera);
    cam.antiAliasing = AntiAliasing.FXAA;

    // 1. Render transparent background to an offscreen R8G8B8A8 RenderTarget with FXAA (exercises both FinalSRGB & FinalAntiAliasing)
    const colorTex = new Texture2D(engine, 16, 16, TextureFormat.R8G8B8A8, false, false);
    const rt = new RenderTarget(engine, 16, 16, colorTex, null, 1);
    cam.renderTarget = rt;
    cam.render();

    const pixels = new Uint8Array(16 * 16 * 4);
    colorTex.getPixelBuffer(0, 0, 16, 16, 0, pixels);
    for (let i = 0; i < pixels.length; i++) {
      expect(pixels[i]).to.eq(0);
    }

    // 2. Render to a float RenderTarget (if supported) to verify no IEEE NaN survives FinalSRGB + FinalAntiAliasing
    // @ts-ignore
    const gl = engine._hardwareRenderer.gl as WebGL2RenderingContext;
    if (engine._hardwareRenderer.isWebGL2 && gl.getExtension("EXT_color_buffer_float")) {
      const floatTex = new Texture2D(engine, 8, 8, TextureFormat.R32G32B32A32, false, false);
      const floatRT = new RenderTarget(engine, 8, 8, floatTex, null, 1);
      cam.renderTarget = floatRT;
      cam.render();

      const floatPixels = new Float32Array(8 * 8 * 4);
      // @ts-ignore
      gl.bindFramebuffer(gl.FRAMEBUFFER, floatRT._platformRenderTarget._frameBuffer);
      gl.readPixels(0, 0, 8, 8, gl.RGBA, gl.FLOAT, floatPixels);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      for (let i = 0; i < floatPixels.length; i++) {
        expect(Number.isFinite(floatPixels[i])).to.eq(true);
        expect(floatPixels[i]).to.eq(0);
      }

      cam.renderTarget = null;
      floatRT.destroy(true);
      floatTex.destroy(true);
    }

    cam.renderTarget = null;
    rt.destroy(true);
    colorTex.destroy(true);
    tempScene.destroy();
  });
});
