import { Camera, ModelMesh, ParticleRenderer, ParticleRenderMode, Scene } from "@galacean/engine-core";
import { WebGLEngine } from "@galacean/engine-rhi-webgl";
import { beforeAll, describe, expect, it, vi } from "vitest";

describe("ParticleRenderer", () => {
  let engine: WebGLEngine;
  let scene: Scene;

  beforeAll(async function () {
    engine = await WebGLEngine.create({
      canvas: document.createElement("canvas")
    });

    scene = engine.sceneManager.activeScene;
    const rootEntity = scene.createRootEntity("root");

    const cameraEntity = rootEntity.createChild("Camera");
    cameraEntity.addComponent(Camera);
    cameraEntity.transform.setPosition(0, 0, 10);

    engine.run();
  });

  it("ParticleRenderer lengthScale", () => {
    const renderer = scene.createRootEntity("Renderer").addComponent(ParticleRenderer);
    renderer.lengthScale = 1;
    expect(renderer.lengthScale).to.eq(1);
    renderer.lengthScale = -0.333333;
    expect(renderer.lengthScale).to.eq(-0.333333);
    renderer.lengthScale = 0;
    expect(renderer.lengthScale).to.eq(0);
  });

  it("ParticleRenderer velocityScale", () => {
    const renderer = scene.createRootEntity("Renderer").addComponent(ParticleRenderer);
    renderer.velocityScale = 1.333393;
    expect(renderer.velocityScale).to.eq(1.333393);
    renderer.velocityScale = -0.333333;
    expect(renderer.velocityScale).to.eq(-0.333333);
    renderer.velocityScale = 0;
    expect(renderer.velocityScale).to.eq(0);
  });

  it("ParticleRenderer renderMode", () => {
    const renderer = scene.createRootEntity("Renderer").addComponent(ParticleRenderer);
    renderer.renderMode = ParticleRenderMode.None;
    expect(renderer.renderMode).to.eq(ParticleRenderMode.None);
    renderer.renderMode = ParticleRenderMode.Billboard;
    expect(renderer.renderMode).to.eq(ParticleRenderMode.Billboard);
    renderer.renderMode = ParticleRenderMode.StretchBillboard;
    expect(renderer.renderMode).to.eq(ParticleRenderMode.StretchBillboard);
    expect(() => {
      renderer.renderMode = ParticleRenderMode.HorizontalBillboard;
    }).to.throw("Not implemented");
    renderer.renderMode = ParticleRenderMode.Mesh;
    expect(renderer.renderMode).to.eq(ParticleRenderMode.Mesh);
    expect(() => {
      renderer.renderMode = ParticleRenderMode.VerticalBillboard;
    }).to.throw("Not implemented");
  });

  it("refCount", () => {
    const renderer1 = scene.createRootEntity("Renderer").addComponent(ParticleRenderer);
    const mesh = new ModelMesh(engine, "mesh");
    renderer1.mesh = mesh;
    expect(mesh.refCount).to.eq(1);
    renderer1.mesh = null;
    expect(mesh.refCount).to.eq(0);
    renderer1.mesh = mesh;
    expect(mesh.refCount).to.eq(1);
    renderer1.mesh = undefined;
    expect(mesh.refCount).to.eq(0);
    renderer1.mesh = mesh;
    expect(mesh.refCount).to.eq(1);
    renderer1.destroy();
    expect(mesh.refCount).to.eq(0);

    const entity2 = scene.createRootEntity("entity2");
    entity2.addComponent(ParticleRenderer).mesh = mesh;
    entity2.destroy();
    expect(mesh.refCount).to.eq(0);

    const renderer2 = scene.createRootEntity("Renderer").addComponent(ParticleRenderer);
    renderer2.mesh = mesh;

    mesh.destroy();
    expect(mesh.refCount).to.eq(1);

    mesh.destroy(true);
    expect(mesh.refCount).to.eq(0);
  });

  it("linearizes wrapped ring buffer cleanly when shrinking maxParticles", () => {
    const entity = scene.createRootEntity("ShrinkParticles");
    const renderer = entity.addComponent(ParticleRenderer);
    const generator = renderer.generator;
    generator.main.maxParticles = 255; // _maxParticleBuffer = 256
    generator.emission.rateOverTime.constant = 0;

    // Expand buffer to capacity 256
    // @ts-ignore
    generator._resizeInstanceBuffer(true, 256 - generator._currentParticleCount);
    // @ts-ignore
    expect(generator._currentParticleCount).to.eq(256);

    // Populate wrapped ring: [240..255] (16 particles) + [0..9] (10 particles) = 26 particles
    // Set large startLifetime (offset 3) and time 0 (offset 7) so particles remain active during _update
    // @ts-ignore
    const vertices: Float32Array = generator._instanceVertices;
    const stride = vertices.length / 256;
    for (let slot = 240; slot < 256; slot++) {
      vertices[slot * stride] = slot;
      vertices[slot * stride + 3] = 100;
      vertices[slot * stride + 7] = 0;
    }
    for (let slot = 0; slot < 10; slot++) {
      vertices[slot * stride] = slot;
      vertices[slot * stride + 3] = 100;
      vertices[slot * stride + 7] = 0;
    }
    // @ts-ignore
    generator._firstRetiredElement = 240;
    // @ts-ignore
    generator._firstActiveElement = 245;
    // @ts-ignore
    generator._firstNewElement = 5;
    // @ts-ignore
    generator._firstFreeElement = 10;

    // Reduce maxParticles so buffer shrinks from 256 -> 129
    generator.main.maxParticles = 128;
    expect(() => {
      // @ts-ignore
      generator._update(0.016);
    }).not.toThrow();

    // @ts-ignore
    expect(generator._currentParticleCount).to.eq(129);
    // @ts-ignore
    expect(generator._firstRetiredElement).to.eq(0);
    // @ts-ignore
    expect(generator._firstActiveElement).to.eq(5);
    // @ts-ignore
    expect(generator._firstNewElement).to.eq(26);
    // @ts-ignore
    expect(generator._firstFreeElement).to.eq(26);

    // Verify both tail [240..255] and head [0..9] particle data were preserved in order
    // @ts-ignore
    const shrunkVertices: Float32Array = generator._instanceVertices;
    expect(shrunkVertices[0 * stride]).to.eq(240);
    expect(shrunkVertices[15 * stride]).to.eq(255);
    expect(shrunkVertices[16 * stride]).to.eq(0);
    expect(shrunkVertices[25 * stride]).to.eq(9);

    entity.destroy();
  });

  it("restores shared billboard indexBuffer content on WebGL context restore", () => {
    // Ensure ParticleBufferUtils has been instantiated
    const entity = scene.createRootEntity("RestorerParticles");
    entity.addComponent(ParticleRenderer);
    // @ts-ignore
    const bufferUtils = engine._particleBufferUtils;
    const indexBuffer = bufferUtils.billboardIndexBufferBinding.buffer;
    const setDataSpy = vi.spyOn(indexBuffer, "setData");

    // @ts-ignore
    const restorer = engine.resourceManager._contentRestorerPool[indexBuffer.instanceId];
    expect(restorer).not.to.be.undefined;
    restorer.restoreContent();
    expect(setDataSpy).toHaveBeenCalledOnce();
    setDataSpy.mockRestore();

    entity.destroy();
  });
});
