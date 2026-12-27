import { Matrix } from "@galacean/engine-math";
import { SpriteMaskInteraction } from "../2d/enums/SpriteMaskInteraction";
import { SubMesh } from "../graphic/SubMesh";
import { MeshRenderer } from "../mesh/MeshRenderer";
import { SkinnedMeshRenderer } from "../mesh/SkinnedMeshRenderer";
import { Shader } from "../shader/Shader";
import { ShaderData } from "../shader/ShaderData";
import { ShaderMacro } from "../shader/ShaderMacro";
import { ShaderProperty } from "../shader/ShaderProperty";
import { CompareFunction } from "../shader/enums/CompareFunction";
import { ShaderDataGroup } from "../shader/enums/ShaderDataGroup";
import { RenderState } from "../shader/state/RenderState";
import { RenderContext } from "./RenderContext";
import { SubRenderElement } from "./SubRenderElement";

/** @internal WebGL 2 batches for the built-in opaque PBR passes. */
export class MeshInstanceBatcher {
  // Keep in sync with the two uniform arrays in common_vert.glsl.
  private static readonly _capacity = 12;
  private static readonly _barrier = -3;
  private readonly _shadowMacro = ShaderMacro.getByName("RENDERER_SHADOW_INSTANCES");
  private readonly _forwardMacro = ShaderMacro.getByName("RENDERER_FORWARD_INSTANCES");
  private readonly _property = ShaderProperty.getByName("element_InstanceMatrices");
  private readonly _heads = new Map<SubMesh, number>();
  private readonly _next: number[] = [];
  private readonly _shadowOrder: number[] = [];
  private readonly _scratch = new Matrix();
  private readonly _data = new Float32Array(MeshInstanceBatcher._capacity * 64);
  private readonly _views: Float32Array[] = [];
  private _shadow: boolean;
  readonly shaderData = new ShaderData(ShaderDataGroup.RenderElement);

  get macro(): ShaderMacro {
    return this._shadow ? this._shadowMacro : this._forwardMacro;
  }

  // Index chains avoid retaining per-frame renderers or allocating a list per mesh.
  prepare(elements: SubRenderElement[], shadow: boolean): number[] | undefined {
    this._shadow = shadow;
    const { _heads: heads, _next: next } = this;
    const pbr = Shader.find("pbr");
    for (let i = elements.length - 1; i >= 0; --i) {
      const item = elements[i];
      const { component, primitive, material, subPrimitive } = item;
      const prototype = Object.getPrototypeOf(component);
      const skinned = shadow && prototype === SkinnedMeshRenderer.prototype;
      next[i] = -1;
      if (
        (!skinned && prototype !== MeshRenderer.prototype) ||
        item.batched ||
        item.shaderData ||
        primitive.instanceCount ||
        component._maskInteraction !== SpriteMaskInteraction.None ||
        material.shader !== pbr ||
        item.shaderPasses !== pbr.subShaders[0].passes ||
        material.renderStates.some(MeshInstanceBatcher._hasSideEffects)
      ) {
        next[i] = MeshInstanceBatcher._barrier;
        if (shadow && heads.size) heads.clear();
        continue;
      }
      // Depth-only skinned meshes keep their own joint data and draw calls,
      // but do not break up an otherwise compatible static shadow batch.
      if (skinned) continue;
      let j: number;
      if (shadow) {
        j = heads.get(subPrimitive);
        heads.set(subPrimitive, i);
        if (j === undefined) continue;
      } else {
        // Forward draws must stay adjacent to preserve equal-depth colors.
        j = i + 1;
        if (
          j === elements.length ||
          next[j] === MeshInstanceBatcher._barrier ||
          elements[j].subPrimitive !== subPrimitive
        )
          continue;
      }
      const other = elements[j];
      const b = other.component;
      if (
        other.primitive !== primitive ||
        other.material !== material ||
        component.priority !== b.priority ||
        component.entity.layer !== b.entity.layer ||
        component._isFrontFaceInvert() !== b._isFrontFaceInvert()
      )
        continue;
      const aMacros = component._globalShaderMacro;
      const bMacros = b._globalShaderMacro;
      let n = aMacros._length;
      if (n !== bMacros._length) continue;
      while (n > 0 && aMacros._mask[n - 1] === bMacros._mask[n - 1]) --n;
      if (n === 0) next[i] = j;
    }
    if (shadow) {
      heads.clear();
      return this._orderShadowDraws(elements);
    }
  }

  // Group the instanced and single shader variants in each depth-only run.
  // Keep chain heads before their followers, even when a batch exceeds capacity
  // or the driver falls back to the single-mesh shader.
  private _orderShadowDraws(elements: SubRenderElement[]): number[] {
    const { _next: next, _shadowOrder: order } = this;
    const length = elements.length;
    let start = 0;
    while (start < length) {
      if (next[start] === MeshInstanceBatcher._barrier) {
        order[start] = start;
        ++start;
        continue;
      }
      const priority = elements[start].component.priority;
      let end = start;
      let out = start;
      do {
        if (next[end] >= 0) order[out++] = end;
        ++end;
      } while (
        end < length &&
        next[end] !== MeshInstanceBatcher._barrier &&
        elements[end].component.priority === priority
      );
      for (let i = start; i < end; ++i) {
        if (next[i] < 0) order[out++] = i;
      }
      start = end;
    }
    return order;
  }

  private static _hasSideEffects(state: RenderState): boolean {
    const depth = state.depthState;
    return (
      state.stencilState.enabled ||
      state.blendState.targetBlendState.enabled ||
      !depth.enabled ||
      !depth.writeEnabled ||
      (depth.compareFunction !== CompareFunction.Less && depth.compareFunction !== CompareFunction.LessEqual)
    );
  }

  consumed(i: number): boolean {
    return this._next[i] === -2;
  }

  canDraw(i: number): boolean {
    const j = this._next[i];
    return j >= 0 && (this._shadow || this._next[j] >= 0);
  }

  pack(elements: SubRenderElement[], i: number, context: RenderContext): number {
    const { _next: next, _data: data, _scratch: tmp, _shadow: shadow } = this;
    const stride = shadow ? 32 : 64;
    let count = 0;
    while (i >= 0 && count < MeshInstanceBatcher._capacity) {
      const world = elements[i].component.entity.transform.worldMatrix;
      const offset = count * stride;
      data.set(world.elements, offset);
      data.set(elements[i].component._getNormalMatrix(world).elements, offset + 16);
      if (!shadow) {
        Matrix.multiply(context.viewMatrix, world, tmp);
        data.set(tmp.elements, offset + 32);
        Matrix.multiply(context.viewProjectionMatrix, world, tmp);
        data.set(tmp.elements, offset + 48);
      }
      const following = next[i];
      next[i] = -2;
      i = following;
      count++;
    }
    const size = stride * count;
    this.shaderData.setFloatArray(this._property, (this._views[size] ||= data.subarray(0, size)));
    return count;
  }
}
