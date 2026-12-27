import { Camera, Material, MeshRenderer, PBRMaterial, PrimitiveMesh, Shader } from "@galacean/engine-core";
import { Matrix } from "@galacean/engine-math";
import { WebGLEngine } from "@galacean/engine-rhi-webgl";
import { expect, it, vi } from "vitest";

it("reuses inverse transposes, invalidates after parent changes, and respects custom shader uniforms", async () => {
  const engine = await WebGLEngine.create({ canvas: document.createElement("canvas") });
  const root = engine.sceneManager.activeScene.createRootEntity();
  const camera = root.createChild().addComponent(Camera);
  camera.entity.transform.setPosition(0, 0, 8);
  const parent = root.createChild();
  const renderer = parent.createChild().addComponent(MeshRenderer);
  renderer.mesh = PrimitiveMesh.createCuboid(engine);
  renderer.setMaterial(new PBRMaterial(engine));
  const world = renderer.entity.transform.worldMatrix;
  const inverse = vi.spyOn(Matrix, "invert");
  try {
    const inversions = () => inverse.mock.calls.filter(([input]) => input === world).length;
    engine.update();
    expect(inversions()).toBe(1);
    camera.entity.transform.setPosition(1, 0, 8);
    engine.update();
    expect(inversions()).toBe(1);
    parent.transform.setScale(-2, 3, 4);
    engine.update();
    expect(inversions()).toBe(2);
    expect(renderer.shaderData.getMatrix("renderer_NormalMat").elements[0]).toBeCloseTo(-0.5);
    expect(renderer.shaderData.getMatrix("renderer_NormalMat").elements[5]).toBeCloseTo(1 / 3);
    expect(renderer.shaderData.getMatrix("renderer_MVInvMat")).toBeUndefined();

    const shader = Shader.create(
      "test-active-inverse",
      "attribute vec3 POSITION; uniform mat4 renderer_MVInvMat; void main(){gl_Position=renderer_MVInvMat*vec4(POSITION,1.0);}",
      "void main(){gl_FragColor=vec4(1.0);}"
    );
    renderer.setMaterial(new Material(engine, shader));
    engine.update();
    const expected = new Matrix();
    Matrix.multiply(camera.viewMatrix, world, expected);
    expected.invert();
    expect(renderer.shaderData.getMatrix("renderer_MVInvMat").elements).toEqual(expected.elements);
  } finally {
    inverse.mockRestore();
    engine.destroy();
  }
});
