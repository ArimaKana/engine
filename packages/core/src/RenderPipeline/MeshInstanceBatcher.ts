import { Matrix } from "@galacean/engine-math";
import { SpriteMaskInteraction } from "../2d/enums/SpriteMaskInteraction";
import { SubMesh } from "../graphic/SubMesh";
import { MeshRenderer } from "../mesh/MeshRenderer";
import { Shader } from "../shader/Shader";
import { ShaderData } from "../shader/ShaderData";
import { ShaderMacro } from "../shader/ShaderMacro";
import { ShaderProperty } from "../shader/ShaderProperty";
import { ShaderDataGroup } from "../shader/enums/ShaderDataGroup";
import { RenderState } from "../shader/state/RenderState";
import { RenderContext } from "./RenderContext";
import { SubRenderElement } from "./SubRenderElement";

/** @internal WebGL 2 batches for the built-in opaque PBR passes. */
export class MeshInstanceBatcher {
  // Keep in sync with the two uniform arrays in common_vert.glsl.
  private static readonly _capacity = 12;
  private readonly _shadowMacro = ShaderMacro.getByName("RENDERER_SHADOW_INSTANCES");
  private readonly _forwardMacro = ShaderMacro.getByName("RENDERER_FORWARD_INSTANCES");
  private readonly _property = ShaderProperty.getByName("element_InstanceMatrices");
  private readonly _heads = new Map<SubMesh, number>();
  private readonly _next: number[] = [];
  private readonly _scratch = new Matrix();
  private readonly _data = new Float32Array(MeshInstanceBatcher._capacity * 64);
  private readonly _views: Float32Array[] = [];
  private _shadow: boolean;
  readonly shaderData = new ShaderData(ShaderDataGroup.RenderElement);

  get macro(): ShaderMacro {
    return this._shadow ? this._shadowMacro : this._forwardMacro;
  }

  // Index chains avoid retaining per-frame renderers or allocating a list per mesh.
  prepare(elements: SubRenderElement[], shadow: boolean): void {
    this._shadow = shadow;
    const { _heads: heads, _next: next } = this;
    const pbr = Shader.find("pbr");
    for (let i = elements.length - 1; i >= 0; --i) {
      const item = elements[i];
      const { component, primitive, material, subPrimitive } = item;
      next[i] = -1;
      if (
        Object.getPrototypeOf(component) !== MeshRenderer.prototype ||
        item.batched ||
        item.shaderData ||
        primitive.instanceCount ||
        component._maskInteraction !== SpriteMaskInteraction.None ||
        material.shader !== pbr ||
        item.shaderPasses !== pbr.subShaders[0].passes ||
        material.renderStates.some(MeshInstanceBatcher._hasSideEffects)
      ) {
        continue;
      }
      const j = heads.get(subPrimitive);
      heads.set(subPrimitive, i);
      // Crossing a forward draw can change equal-depth pixels. Only depth-only
      // shadows may group non-adjacent meshes.
      if (j === undefined || (!shadow && j !== i + 1)) continue;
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
    heads.clear();
  }

  private static _hasSideEffects(state: RenderState): boolean {
    return state.stencilState.enabled || state.blendState.targetBlendState.enabled;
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
      Matrix.invert(world, tmp);
      data.set(tmp.transpose().elements, offset + 16);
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
