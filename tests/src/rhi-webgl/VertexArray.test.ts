import { Buffer, BufferBindFlag, Camera, MeshRenderer, PBRMaterial, PrimitiveMesh } from "@galacean/engine-core";
import { WebGLEngine } from "@galacean/engine-rhi-webgl";
import { expect, it, vi } from "vitest";

it("shares a VAO within a queue and returns the default VAO on success and failure", async () => {
  const canvas = document.createElement("canvas");
  const engine = await WebGLEngine.create({ canvas });
  const gl = canvas.getContext("webgl2");
  const binds = vi.spyOn(gl, "bindVertexArray");
  const draws = vi.spyOn(gl, "drawElements");
  try {
    const root = engine.sceneManager.activeScene.createRootEntity();
    root.createChild().addComponent(Camera).entity.transform.setPosition(0, 0, 8);
    const material = new PBRMaterial(engine);
    const mesh = PrimitiveMesh.createCuboid(engine, 0.5, 0.5, 0.5);
    for (let i = 0; i < 8; i++) {
      const renderer = root.createChild().addComponent(MeshRenderer);
      renderer.entity.transform.setPosition(i - 3.5, 0, 0);
      renderer.mesh = mesh;
      renderer.setMaterial(material);
    }
    engine.update();
    binds.mockClear();
    draws.mockClear();
    engine.update();
    expect(draws.mock.calls.length).toBeGreaterThanOrEqual(8);
    expect(binds.mock.calls.length).toBeLessThan(draws.mock.calls.length);
    expect(gl.getParameter(gl.VERTEX_ARRAY_BINDING)).toBeNull();
    expect(gl.getError()).toBe(gl.NO_ERROR);
    draws.mockImplementationOnce(() => {
      throw new Error("test draw");
    });
    expect(() => engine.update()).toThrow("test draw");
    expect(gl.getParameter(gl.VERTEX_ARRAY_BINDING)).toBeNull();
    expect(engine._hardwareRenderer._renderQueueDepth).toBe(0);
  } finally {
    draws.mockRestore();
    binds.mockRestore();
    engine.destroy();
  }
});

it("isolates index buffer uploads from the active VAO, including in nested queues", async () => {
  const canvas = document.createElement("canvas");
  const engine = await WebGLEngine.create({ canvas });
  const gl = canvas.getContext("webgl2");
  const rhi = engine._hardwareRenderer;
  const vao = gl.createVertexArray();
  const index = gl.createBuffer();
  try {
    rhi._beginRenderQueue();
    rhi._beginRenderQueue();
    rhi._bindVertexArray(vao);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index);
    rhi._endRenderQueue();
    expect(gl.getParameter(gl.VERTEX_ARRAY_BINDING)).toBe(vao);
    const buffer = new Buffer(engine, BufferBindFlag.IndexBuffer, 6);
    rhi._bindVertexArray(vao);
    buffer.setData(new Uint16Array([0, 1, 2]));
    expect(gl.getParameter(gl.VERTEX_ARRAY_BINDING)).toBeNull();
    rhi._bindVertexArray(vao);
    expect(gl.getParameter(gl.ELEMENT_ARRAY_BUFFER_BINDING)).toBe(index);
    rhi._endRenderQueue();
    expect(gl.getParameter(gl.VERTEX_ARRAY_BINDING)).toBeNull();
    expect(gl.getError()).toBe(gl.NO_ERROR);
  } finally {
    gl.deleteVertexArray(vao);
    gl.deleteBuffer(index);
    engine.destroy();
  }
});
