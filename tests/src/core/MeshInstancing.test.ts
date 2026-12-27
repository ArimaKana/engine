import { Camera, DirectLight, MeshRenderer, PBRMaterial, PrimitiveMesh, ShadowType } from "@galacean/engine-core";
import { WebGLEngine } from "@galacean/engine-rhi-webgl";
import { expect, it, vi } from "vitest";

it("instances opaque PBR draws, respects batch boundaries and returns to individual draws", async () => {
  const canvas = document.createElement("canvas");
  const engine = await WebGLEngine.create({ canvas });
  const gl = canvas.getContext("webgl2");
  const draws = vi.spyOn(gl, "drawElementsInstanced");
  try {
    const scene = engine.sceneManager.activeScene;
    const root = scene.createRootEntity();
    const camera = root.createChild().addComponent(Camera);
    camera.entity.transform.setPosition(0, 0, 10);
    const material = new PBRMaterial(engine);
    const mesh = PrimitiveMesh.createCuboid(engine, 0.15, 0.3, 0.1);
    for (let i = 0; i < 15; i++) {
      const renderer = root.createChild().addComponent(MeshRenderer);
      renderer.mesh = mesh;
      renderer.setMaterial(material);
      renderer.entity.transform.setPosition((i - 7) / 3, 0, 0);
    }
    function pixels(): Uint8Array {
      engine.update();
      const data = new Uint8Array(canvas.width * canvas.height * 4);
      gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, data);
      return data;
    }
    const original = pixels();
    expect(draws).not.toHaveBeenCalled();
    camera.enableMeshInstancing = true;
    expect(pixels().every((v, i) => Math.abs(v - original[i]) <= 1)).toBe(true);
    expect(draws.mock.calls.map((args) => args[4])).toEqual([12, 3]);
    draws.mockClear();
    scene.castShadows = true;
    const light = root.createChild().addComponent(DirectLight);
    light.shadowType = ShadowType.Hard;
    engine.update();
    expect(draws.mock.calls.length).toBeGreaterThan(2);
    light.shadowType = ShadowType.None;
    draws.mockClear();
    material.isTransparent = true;
    engine.update();
    expect(draws).not.toHaveBeenCalled();
    material.isTransparent = false;
    material.renderState.stencilState.enabled = true;
    engine.update();
    expect(draws).not.toHaveBeenCalled();
    material.renderState.stencilState.enabled = false;
    camera.enableMeshInstancing = false;
    engine.update();
    expect(draws).not.toHaveBeenCalled();
    expect(gl.getError()).toBe(gl.NO_ERROR);
  } finally {
    draws.mockRestore();
    engine.destroy();
  }
});
