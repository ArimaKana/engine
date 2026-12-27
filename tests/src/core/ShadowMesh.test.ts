import { Camera, DirectLight, MeshRenderer, PBRMaterial, PrimitiveMesh, ShadowType } from "@galacean/engine-core";
import { WebGLEngine } from "@galacean/engine-rhi-webgl";
import { expect, it, vi } from "vitest";

it("uses a shared proxy only for distant shadows and releases its references", async () => {
  const engine = await WebGLEngine.create({ canvas: document.createElement("canvas") });
  try {
    const scene = engine.sceneManager.activeScene;
    const root = scene.createRootEntity();
    const camera = root.createChild().addComponent(Camera);
    root.createChild().addComponent(DirectLight).shadowType = ShadowType.Hard;
    scene.castShadows = true;
    scene.shadowDistance = 40;
    const renderer = root.createChild().addComponent(MeshRenderer);
    const mesh = PrimitiveMesh.createSphere(engine);
    const proxy = PrimitiveMesh.createCuboid(engine, 0.4, 0.4, 0.4);
    const before = proxy.refCount;
    renderer.mesh = mesh;
    renderer.setMaterial(new PBRMaterial(engine));
    renderer.shadowMesh = proxy;
    renderer.shadowMeshMaxHeight = 0.3;
    expect(proxy.refCount).toBe(before + 1);
    const draws = vi.spyOn(engine._hardwareRenderer, "drawPrimitive");
    function frame(z: number) {
      draws.mockClear();
      camera.entity.transform.setPosition(0, 0, z);
      engine.update();
      expect(draws.mock.calls.some(([primitive]) => primitive === mesh._primitive)).toBe(true);
      return draws.mock.calls.filter(([primitive]) => primitive === proxy._primitive).length;
    }
    expect(frame(2)).toBe(0);
    expect(frame(12)).toBe(1);
    expect(frame(2)).toBe(0);
    camera.isOrthographic = true;
    camera.orthographicSize = 10;
    expect(frame(12)).toBe(1);
    camera.orthographicSize = 1;
    expect(frame(12)).toBe(0);
    scene.castShadows = false;
    expect(frame(12)).toBe(0);
    renderer.shadowMesh = null;
    expect(proxy.refCount).toBe(before);
    renderer.shadowMesh = proxy;
    renderer.destroy();
    expect(proxy.refCount).toBe(before);
    draws.mockRestore();
  } finally {
    engine.destroy();
  }
});
