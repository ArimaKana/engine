import { SpriteMaskInteraction } from "../2d/enums/SpriteMaskInteraction";
import { BasicResources, RenderStateElementMap } from "../BasicResources";
import { Utils } from "../Utils";
import { RenderQueueType, Shader } from "../shader";
import { ShaderMacroCollection } from "../shader/ShaderMacroCollection";
import { BatcherManager } from "./BatcherManager";
import { MeshInstanceBatcher } from "./MeshInstanceBatcher";
import { MeshRenderer } from "../mesh/MeshRenderer";
import { PipelineStage } from "./enums/PipelineStage";
import { ContextRendererUpdateFlag, RenderContext } from "./RenderContext";
import { RenderElement } from "./RenderElement";
import { SubRenderElement } from "./SubRenderElement";
import { RenderQueueMaskType } from "./enums/RenderQueueMaskType";

/**
 * @internal
 */
export class RenderQueue {
  private _instances: MeshInstanceBatcher;
  static compareForOpaque(a: RenderElement, b: RenderElement): number {
    return a.priority - b.priority || a.distanceForSort - b.distanceForSort;
  }

  static compareForTransparent(a: RenderElement, b: RenderElement): number {
    return a.priority - b.priority || b.distanceForSort - a.distanceForSort;
  }

  readonly elements = new Array<RenderElement>();
  readonly batchedSubElements = new Array<SubRenderElement>();
  rendererUpdateFlag = ContextRendererUpdateFlag.None;

  constructor(public renderQueueType: RenderQueueType) {}

  pushRenderElement(element: RenderElement): void {
    this.elements.push(element);
  }

  sortBatch(compareFunc: Function, batcherManager: BatcherManager): void {
    Utils._quickSort(this.elements, 0, this.elements.length, compareFunc);
    this.batch(batcherManager);
  }

  batch(batcherManager: BatcherManager): void {
    batcherManager.batch(this);
  }

  render(
    context: RenderContext,
    pipelineStageTagValue: string,
    maskType: RenderQueueMaskType = RenderQueueMaskType.No
  ): void {
    if (!this.batchedSubElements.length) return;
    const device = context.camera.engine._hardwareRenderer;
    device._beginRenderQueue?.();
    try {
      this._draw(context, pipelineStageTagValue, maskType);
    } finally {
      device._endRenderQueue?.();
    }
  }

  private _draw(context: RenderContext, pipelineStageTagValue: string, maskType: RenderQueueMaskType): void {
    const batchedSubElements = this.batchedSubElements;
    const length = batchedSubElements.length;
    const { engine, scene, instanceId: cameraId, shaderData: cameraData } = context.camera;
    const { instanceId: sceneId, shaderData: sceneData, _maskManager: maskManager } = scene;
    const renderCount = engine._renderCount;
    const rhi = engine._hardwareRenderer;
    const pipelineStageKey = RenderContext.pipelineStageKey;
    const renderQueueType = this.renderQueueType;
    let instances: MeshInstanceBatcher;
    let order: number[];
    if (
      context.camera.enableMeshInstancing &&
      rhi.isWebGL2 &&
      !context.replacementShader &&
      renderQueueType === RenderQueueType.Opaque &&
      maskType === RenderQueueMaskType.No &&
      (pipelineStageTagValue === PipelineStage.ShadowCaster || pipelineStageTagValue === PipelineStage.Forward)
    ) {
      instances = this._instances ||= new MeshInstanceBatcher();
      order = instances.prepare(batchedSubElements, pipelineStageTagValue === PipelineStage.ShadowCaster);
    }

    for (let draw = 0; draw < length; draw++) {
      const i = order ? order[draw] : draw;
      if (instances?.consumed(i)) continue;
      const subElement = batchedSubElements[i];
      const { component: renderer, batched, material } = subElement;

      // Built-in meshes can defer matrix work until we know the active uniforms.
      // Other renderers may override the transform hook or use batched coordinates.
      const deferMatrices = !batched && Object.getPrototypeOf(renderer) === MeshRenderer.prototype;
      if (deferMatrices) {
        renderer._batchedTransformShaderData = false;
      } else if (
        this.rendererUpdateFlag & ContextRendererUpdateFlag.WorldViewMatrix ||
        renderer._batchedTransformShaderData != batched
      ) {
        // Update world matrix and view matrix and model matrix
        renderer._updateTransformShaderData(context, false, batched);
        renderer._batchedTransformShaderData = batched;
      } else if (this.rendererUpdateFlag & ContextRendererUpdateFlag.ProjectionMatrix) {
        // Only projection matrix need updated
        renderer._updateTransformShaderData(context, true, batched);
      }

      const maskInteraction = renderer._maskInteraction;
      const needMaskInteraction = maskInteraction !== SpriteMaskInteraction.None;
      const needMaskType = maskType !== RenderQueueMaskType.No;
      let customStates: RenderStateElementMap = null;

      if (needMaskType) {
        customStates = BasicResources.getMaskTypeRenderStates(maskType);
      } else {
        if (needMaskInteraction) {
          maskManager.drawMask(context, pipelineStageTagValue, subElement.component._maskLayer);
          customStates = BasicResources.getMaskInteractionRenderStates(maskInteraction);
        } else {
          maskManager.isReadStencil(material) && maskManager.clearMask(context, pipelineStageTagValue);
        }
        maskManager.isStencilWritten(material) && (maskManager.hasStencilWritten = true);
      }

      const compileMacros = Shader._compileMacros;
      const { primitive, shaderPasses } = subElement;
      let renderElementShaderData = subElement.shaderData;
      const { shaderData: rendererData, instanceId: rendererId } = renderer;
      const { shaderData: materialData, instanceId: materialId, renderStates } = material;

      // Union render global macro and material self macro
      ShaderMacroCollection.unionCollection(renderer._globalShaderMacro, materialData._macroCollection, compileMacros);
      ShaderMacroCollection.unionCollection(compileMacros, engine._macroCollection, compileMacros);

      for (let j = 0, m = shaderPasses.length; j < m; j++) {
        const shaderPass = shaderPasses[j];
        if (shaderPass.getTagValue(pipelineStageKey) !== pipelineStageTagValue) {
          continue;
        }

        let renderState = shaderPass._renderState;
        if (needMaskType) {
          // Mask don't care render queue type
          if (!renderState) {
            renderState = renderStates[j];
          }
        } else {
          let passQueueType: RenderQueueType;
          if (renderState) {
            passQueueType = renderState._getRenderQueueByShaderData(shaderPass._renderStateDataMap, materialData);
          } else {
            renderState = renderStates[j];
            passQueueType = renderState.renderQueueType;
          }
          if (passQueueType !== renderQueueType) {
            continue;
          }
        }

        let instanced = instances?.canDraw(i);
        if (instanced) compileMacros.enable(instances.macro);
        let program = shaderPass._getShaderProgram(engine, compileMacros);
        // A device that cannot link the uniform array still draws every original mesh.
        if (instanced && !program.isValid) {
          compileMacros.disable(instances.macro);
          program = shaderPass._getShaderProgram(engine, compileMacros);
          instanced = false;
        }
        if (!program.isValid) {
          continue;
        }
        let instanceCount = 0;
        if (instanced) {
          instanceCount = instances.pack(batchedSubElements, i, context);
          renderElementShaderData = instances.shaderData;
        } else if (deferMatrices) {
          renderer._updateMeshMatrices(context, program._transformUniforms);
        }

        const switchProgram = program.bind();
        const switchRenderCount = renderCount !== program._uploadRenderCount;

        if (switchRenderCount) {
          program.groupingOtherUniformBlock();
          program.uploadAll(program.sceneUniformBlock, sceneData);
          program.uploadAll(program.cameraUniformBlock, cameraData);
          program.uploadAll(program.rendererUniformBlock, rendererData);
          program.uploadAll(program.materialUniformBlock, materialData);
          renderElementShaderData && program.uploadAll(program.renderElementUniformBlock, renderElementShaderData);
          // UnGroup textures should upload default value, texture uint maybe change by logic of texture bind.
          program.uploadUnGroupTextures();
          program._uploadSceneId = sceneId;
          program._uploadCameraId = cameraId;
          program._uploadRendererId = rendererId;
          program._uploadMaterialId = materialId;
          program._uploadRenderCount = renderCount;
        } else {
          if (program._uploadSceneId !== sceneId) {
            program.uploadAll(program.sceneUniformBlock, sceneData);
            program._uploadSceneId = sceneId;
          } else if (switchProgram) {
            program.uploadTextures(program.sceneUniformBlock, sceneData);
          }

          if (program._uploadCameraId !== cameraId) {
            program.uploadAll(program.cameraUniformBlock, cameraData);
            program._uploadCameraId = cameraId;
          } else if (switchProgram) {
            program.uploadTextures(program.cameraUniformBlock, cameraData);
          }

          if (program._uploadRendererId !== rendererId) {
            program.uploadAll(program.rendererUniformBlock, rendererData);
            program._uploadRendererId = rendererId;
          } else if (switchProgram) {
            program.uploadTextures(program.rendererUniformBlock, rendererData);
          }

          if (program._uploadMaterialId !== materialId) {
            program.uploadAll(program.materialUniformBlock, materialData);
            program._uploadMaterialId = materialId;
          } else if (switchProgram) {
            program.uploadTextures(program.materialUniformBlock, materialData);
          }

          renderElementShaderData && program.uploadAll(program.renderElementUniformBlock, renderElementShaderData);

          // We only consider switchProgram case, because UnGroup texture's value is always default.
          if (switchProgram) {
            program.uploadUnGroupTextures();
          }
        }

        renderState._applyStates(
          engine,
          renderer._isFrontFaceInvert(),
          shaderPass._renderStateDataMap,
          material.shaderData,
          customStates
        );
        if (instanceCount) {
          primitive.instanceCount = instanceCount;
          try {
            rhi.drawPrimitive(primitive, subElement.subPrimitive, program);
          } finally {
            primitive.instanceCount = 0;
          }
        } else {
          rhi.drawPrimitive(primitive, subElement.subPrimitive, program);
        }
      }
    }

    this.rendererUpdateFlag = ContextRendererUpdateFlag.None;
  }

  clear(): void {
    this.elements.length = 0;
    this.batchedSubElements.length = 0;
  }

  destroy(): void {}
}
