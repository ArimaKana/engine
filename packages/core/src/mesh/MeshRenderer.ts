import { BoundingBox } from "@galacean/engine-math";
import type { Camera } from "../Camera";
import { Entity } from "../Entity";
import { RenderContext } from "../RenderPipeline/RenderContext";
import { Renderer, RendererUpdateFlags } from "../Renderer";
import { Logger } from "../base/Logger";
import { ignoreClone } from "../clone/CloneManager";
import { Mesh, MeshModifyFlags } from "../graphic/Mesh";
import { ShaderMacro } from "../shader/ShaderMacro";

/**
 * MeshRenderer Component.
 */
export class MeshRenderer extends Renderer {
  /** @internal */
  static _enableVertexColorMacro = ShaderMacro.getByName("RENDERER_ENABLE_VERTEXCOLOR");

  private static _uvMacro = ShaderMacro.getByName("RENDERER_HAS_UV");
  private static _uv1Macro = ShaderMacro.getByName("RENDERER_HAS_UV1");
  private static _normalMacro = ShaderMacro.getByName("RENDERER_HAS_NORMAL");
  private static _tangentMacro = ShaderMacro.getByName("RENDERER_HAS_TANGENT");

  private _enableVertexColor: boolean = false;

  /** @internal */
  @ignoreClone
  _mesh: Mesh;

  @ignoreClone
  private _shadowMesh: Mesh = null;
  @ignoreClone
  private _shadowLod: WeakMap<Camera, boolean>;

  /** Maximum approximate fraction of viewport height for using shadowMesh. */
  shadowMeshMaxHeight = 1;

  /**
   * Optional shadow-only proxy for static meshes. Use the same vertex layout,
   * submesh order and local space, and keep it within the original bounds.
   */
  get shadowMesh(): Mesh {
    return this._shadowMesh;
  }

  set shadowMesh(value: Mesh) {
    const previous = this._shadowMesh;
    if (value === previous) return;
    if (value) this._addResourceReferCount(value, 1);
    if (previous && !previous.destroyed) this._addResourceReferCount(previous, -1);
    this._shadowMesh = value;
    this._shadowLod = value ? new WeakMap() : null;
  }

  private _selectShadowMesh(camera: Camera): Mesh {
    const proxy = this._shadowMesh;
    const mesh = this._mesh;
    if (
      !proxy ||
      proxy.destroyed ||
      proxy.subMeshes.length !== mesh.subMeshes.length ||
      Object.getPrototypeOf(this) !== MeshRenderer.prototype
    )
      return mesh;

    // Estimate projected height using the viewing camera, not the light's cascade.
    const { min, max } = this.bounds;
    const view = camera.viewMatrix.elements;
    const depth = camera.isOrthographic
      ? 1
      : -((min.x + max.x) * view[2] + (min.y + max.y) * view[6] + (min.z + max.z) * view[10] + 2 * view[14]) * 0.5;
    const height = (max.y - min.y) * Math.abs(camera.projectionMatrix.elements[5]) * 0.5;
    // Separate enter/exit thresholds to avoid flicker near the transition.
    const wasProxy = this._shadowLod.get(camera);
    const useProxy = depth > 0 && height < depth * this.shadowMeshMaxHeight * (wasProxy ? 1.1 : 1);
    if (wasProxy !== useProxy) this._shadowLod.set(camera, useProxy);
    return useProxy ? proxy : mesh;
  }

  /**
   * Mesh assigned to the renderer.
   */
  get mesh(): Mesh {
    return this._mesh;
  }

  set mesh(value: Mesh) {
    if (this._mesh !== value) {
      this._setMesh(value);
    }
  }

  /**
   * Whether enable vertex color.
   */
  get enableVertexColor(): boolean {
    return this._enableVertexColor;
  }

  set enableVertexColor(value: boolean) {
    if (value !== this._enableVertexColor) {
      this._dirtyUpdateFlag |= MeshRendererUpdateFlags.VertexElementMacro;
      this._enableVertexColor = value;
    }
  }

  /**
   * @internal
   */
  constructor(entity: Entity) {
    super(entity);
    this._onMeshChanged = this._onMeshChanged.bind(this);
  }

  /**
   * @internal
   */
  protected override _onDestroy(): void {
    this.shadowMesh = null;
    const mesh = this._mesh;
    if (mesh) {
      mesh.destroyed || this._addResourceReferCount(mesh, -1);
      mesh._updateFlagManager.removeListener(this._onMeshChanged);
      this._mesh = null;
    }

    super._onDestroy();
  }

  /**
   * @internal
   */
  override _cloneTo(target: MeshRenderer, srcRoot: Entity, targetRoot: Entity): void {
    super._cloneTo(target, srcRoot, targetRoot);
    target.mesh = this._mesh;
    target.shadowMesh = this._shadowMesh;
  }

  /**
   * @internal
   */
  override _prepareRender(context: RenderContext): void {
    if (!this._mesh) {
      Logger.error("mesh is null.");
      return;
    }
    if (this._mesh.destroyed) {
      Logger.error("mesh is destroyed.");
      return;
    }
    super._prepareRender(context);
  }

  /**
   * @internal
   */
  protected override _updateBounds(worldBounds: BoundingBox): void {
    const mesh = this._mesh;
    if (mesh) {
      const localBounds = mesh.bounds;
      BoundingBox.transform(localBounds, this._transformEntity.transform.worldMatrix, worldBounds);
    } else {
      const { worldPosition } = this._transformEntity.transform;
      worldBounds.min.copyFrom(worldPosition);
      worldBounds.max.copyFrom(worldPosition);
    }
  }

  /**
   * @internal
   */
  protected override _render(context: RenderContext): void {
    const mesh = this._mesh;
    if (this._dirtyUpdateFlag & MeshRendererUpdateFlags.VertexElementMacro) {
      const shaderData = this.shaderData;
      const vertexElements = mesh._primitive.vertexElements;

      shaderData.disableMacro(MeshRenderer._uvMacro);
      shaderData.disableMacro(MeshRenderer._uv1Macro);
      shaderData.disableMacro(MeshRenderer._normalMacro);
      shaderData.disableMacro(MeshRenderer._tangentMacro);
      shaderData.disableMacro(MeshRenderer._enableVertexColorMacro);

      for (let i = 0, n = vertexElements.length; i < n; i++) {
        switch (vertexElements[i].attribute) {
          case "TEXCOORD_0":
            shaderData.enableMacro(MeshRenderer._uvMacro);
            break;
          case "TEXCOORD_1":
            shaderData.enableMacro(MeshRenderer._uv1Macro);
            break;
          case "NORMAL":
            shaderData.enableMacro(MeshRenderer._normalMacro);
            break;
          case "TANGENT":
            shaderData.enableMacro(MeshRenderer._tangentMacro);
            break;
          case "COLOR_0":
            this._enableVertexColor && shaderData.enableMacro(MeshRenderer._enableVertexColorMacro);
            break;
        }
      }
      this._dirtyUpdateFlag &= ~MeshRendererUpdateFlags.VertexElementMacro;
    }

    const { _materials: materials, _engine: engine } = this;
    const drawMesh =
      context.collectingShadowCasters && this._shadowMesh ? this._selectShadowMesh(context.camera) : mesh;
    const subMeshes = drawMesh.subMeshes;
    const renderElement = engine._renderElementPool.get();
    renderElement.set(this.priority, this._distanceForSort);
    const subRenderElementPool = engine._subRenderElementPool;
    for (let i = 0, n = subMeshes.length; i < n; i++) {
      let material = materials[i];
      if (!material) {
        continue;
      }
      if (material.destroyed || material.shader.destroyed) {
        material = this.engine._basicResources.meshMagentaMaterial;
      }

      const subRenderElement = subRenderElementPool.get();
      subRenderElement.set(this, material, drawMesh._primitive, subMeshes[i]);
      renderElement.addSubRenderElement(subRenderElement);
    }
    context.camera._renderPipeline.pushRenderElement(context, renderElement);
  }

  private _setMesh(mesh: Mesh): void {
    const lastMesh = this._mesh;
    if (lastMesh) {
      this._addResourceReferCount(lastMesh, -1);
      lastMesh._updateFlagManager.removeListener(this._onMeshChanged);
    }
    if (mesh) {
      this._addResourceReferCount(mesh, 1);
      mesh._updateFlagManager.addListener(this._onMeshChanged);
      this._dirtyUpdateFlag |= MeshRendererUpdateFlags.All;
    }
    this._mesh = mesh;
  }

  @ignoreClone
  private _onMeshChanged(type: MeshModifyFlags): void {
    type & MeshModifyFlags.Bounds && (this._dirtyUpdateFlag |= RendererUpdateFlags.WorldVolume);
    type & MeshModifyFlags.VertexElements && (this._dirtyUpdateFlag |= MeshRendererUpdateFlags.VertexElementMacro);
  }
}

/**
 * @remarks Extends `RendererUpdateFlags`.
 */
enum MeshRendererUpdateFlags {
  /** VertexElementMacro. */
  VertexElementMacro = 0x2,
  /** All. */
  All = 0x3
}
