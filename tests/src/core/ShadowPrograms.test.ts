import {
  Camera,
  DirectLight,
  MeshRenderer,
  PBRMaterial,
  PrimitiveMesh,
  ShadowType,
  SkinnedMeshRenderer
} from "@galacean/engine-core";
import { WebGLEngine } from "@galacean/engine-rhi-webgl";
import { expect, it, vi } from "vitest";

it("groups depth-only shadow variants while preserving priority and all forward draws", async () => {
  const canvas = document.createElement("canvas");
  const engine = await WebGLEngine.create({ canvas });
  const gl = canvas.getContext("webgl2");
  const rhi = engine._hardwareRenderer;
  const mode: number[] = [];
  const draw = rhi.drawPrimitive.bind(rhi);
  const draws = vi.spyOn(rhi, "drawPrimitive").mockImplementation((primitive, sub, program) => {
    if (rhi._enableGlobalDepthBias) mode.push(primitive.instanceCount || 1);
    draw(primitive, sub, program);
  });
  try {
    const scene = engine.sceneManager.activeScene;
    scene.castShadows = true;
    const root = scene.createRootEntity();
    const camera = root.createChild().addComponent(Camera);
    camera.enableMeshInstancing = true;
    camera.entity.transform.setPosition(0, 0, 10);
    root.createChild().addComponent(DirectLight).shadowType = ShadowType.Hard;
    const material = new PBRMaterial(engine);
    const box = () => PrimitiveMesh.createCuboid(engine, 0.1, 0.1, 0.1);
    const pairs = [box(), box(), box(), box()];
    const renderers: MeshRenderer[] = [];
    for (let i = 0; i < 12; ++i) {
      const entity = root.createChild();
      const renderer = i === 7 ? entity.addComponent(SkinnedMeshRenderer) : entity.addComponent(MeshRenderer);
      renderer.entity.transform.setPosition(0.15 * i, 0, -i * 0.2);
      renderer.priority = i < 6 ? 0 : 1;
      renderer.mesh = i % 3 === 1 && i !== 7 ? box() : pairs[Math.floor(i / 3)];
      renderer.setMaterial(material);
      renderers.push(renderer);
    }
    engine.update();
    expect(mode).toEqual([2, 2, 1, 1, 2, 2, 1, 1]);
    expect(draws.mock.calls.length).toBeGreaterThanOrEqual(12 + 8);
    // A stencil writer between otherwise compatible casters cannot be crossed.
    mode.length = 0;
    const stencil = new PBRMaterial(engine);
    stencil.renderState.stencilState.enabled = true;
    renderers[1].setMaterial(stencil);
    engine.update();
    expect(mode).toEqual([1, 1, 2, 1, 1, 2, 2, 1, 1]);
    expect(gl.getError()).toBe(gl.NO_ERROR);
  } finally {
    draws.mockRestore();
    engine.destroy();
  }
});
