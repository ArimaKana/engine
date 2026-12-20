import { AssetType, ResourceManager } from "@galacean/engine-core";
import "@galacean/engine-loader";
import { WebGLEngine } from "@galacean/engine-rhi-webgl";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

describe("ResourceLoader extension mapping", () => {
  let engine: WebGLEngine;

  beforeAll(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 64;
    engine = await WebGLEngine.create({ canvas });
  });

  afterAll(() => {
    engine.destroy();
  });

  it("maps .prefab, .mesh, and .json to their primary loaders without collisions", () => {
    const extTypeMapping = (ResourceManager as any)._extTypeMapping as Record<string, string>;

    expect(extTypeMapping["prefab"]).to.eq(AssetType.Prefab);
    expect(extTypeMapping["mesh"]).to.eq(AssetType.Mesh);
    expect(extTypeMapping["json"]).to.eq(AssetType.JSON);

    // Secondary loaders remain registered for explicit type-based loading
    expect(ResourceManager._loaders["EditorTexture2D"]).not.to.be.undefined;
    expect(ResourceManager._loaders[AssetType.PhysicsMaterial]).not.to.be.undefined;
    expect(ResourceManager._loaders[AssetType.PrimitiveMesh]).not.to.be.undefined;
    expect(ResourceManager._loaders[AssetType.Material]).not.to.be.undefined;
    expect(ResourceManager._loaders[AssetType.AnimatorController]).not.to.be.undefined;
  });

  it("dispatches extension-only load() calls to JSONLoader, PrefabLoader, and MeshLoader", async () => {
    const jsonSpy = vi.spyOn(ResourceManager._loaders[AssetType.JSON], "load");
    const materialSpy = vi.spyOn(ResourceManager._loaders[AssetType.Material], "load");
    const prefabSpy = vi.spyOn(ResourceManager._loaders[AssetType.Prefab], "load");
    const editorTexSpy = vi.spyOn(ResourceManager._loaders["EditorTexture2D"], "load");
    const meshSpy = vi.spyOn(ResourceManager._loaders[AssetType.Mesh], "load");
    const physMatSpy = vi.spyOn(ResourceManager._loaders[AssetType.PhysicsMaterial], "load");
    const requestSpy = vi
      .spyOn(engine.resourceManager as any, "_request")
      .mockImplementation((url: string) => Promise.resolve(url.endsWith(".json") ? { ok: true } : new ArrayBuffer(0)));

    try {
      const jsonData = await engine.resourceManager.load<{ ok: boolean }>("mock/config.json");
      expect(jsonData).to.deep.eq({ ok: true });
      expect(jsonSpy).toHaveBeenCalledTimes(1);
      expect(materialSpy).not.toHaveBeenCalled();

      await engine.resourceManager.load("mock/sample.prefab").catch(() => undefined);
      expect(prefabSpy).toHaveBeenCalledTimes(1);
      expect(editorTexSpy).not.toHaveBeenCalled();

      await engine.resourceManager.load("mock/sample.mesh").catch(() => undefined);
      expect(meshSpy).toHaveBeenCalledTimes(1);
      expect(physMatSpy).not.toHaveBeenCalled();
    } finally {
      jsonSpy.mockRestore();
      materialSpy.mockRestore();
      prefabSpy.mockRestore();
      editorTexSpy.mockRestore();
      meshSpy.mockRestore();
      physMatSpy.mockRestore();
      requestSpy.mockRestore();
    }
  });
});
