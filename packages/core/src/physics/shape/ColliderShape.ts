import { IColliderShape, IPhysics, IPhysicsMaterial } from "@galacean/engine-design";
import { PhysicsMaterial } from "../PhysicsMaterial";
import { Vector3 } from "@galacean/engine-math";
import { Collider } from "../Collider";
import { deepClone, ignoreClone } from "../../clone/CloneManager";
import { ICustomClone } from "../../clone/ComponentCloner";
import { Engine } from "../../Engine";
import { ColliderShapeChangeFlag } from "../enums/ColliderShapeChangeFlag";
import { PhysicsMaterialCombineMode } from "../enums/PhysicsMaterialCombineMode";

/**
 * Abstract class for collider shapes.
 */
export abstract class ColliderShape implements ICustomClone {
  private static _idGenerator: number = 0;
  private static _defaultNativeMaterials: WeakMap<IPhysics, IPhysicsMaterial> = new WeakMap();

  private static _getDefaultNativeMaterial(): IPhysicsMaterial {
    const nativePhysics = Engine._nativePhysics;
    let defaultMaterial = ColliderShape._defaultNativeMaterials.get(nativePhysics);
    if (!defaultMaterial) {
      defaultMaterial = nativePhysics.createPhysicsMaterial(
        0.6,
        0.6,
        0,
        PhysicsMaterialCombineMode.Average,
        PhysicsMaterialCombineMode.Average
      );
      ColliderShape._defaultNativeMaterials.set(nativePhysics, defaultMaterial);
    }
    return defaultMaterial;
  }

  /** @internal */
  @ignoreClone
  _collider: Collider;
  /** @internal */
  @ignoreClone
  _nativeShape: IColliderShape;

  @ignoreClone
  protected _id: number;
  @ignoreClone
  protected _material: PhysicsMaterial = null;
  private _isTrigger: boolean = false;
  @deepClone
  private _rotation: Vector3 = new Vector3();
  @deepClone
  private _position: Vector3 = new Vector3();
  private _contactOffset: number = 0.02;

  /**
   * @internal
   * @beta
   * Whether raycast can select it.
   */
  isSceneQuery: boolean = true;

  /**
   * Collider owner of this shape.
   */
  get collider(): Collider {
    return this._collider;
  }

  /**
   * Unique id for this shape.
   */
  get id(): number {
    return this._id;
  }

  /**
   * Contact offset for this shape, the value must be greater than or equal to 0.
   * @defaultValue 0.02
   */
  get contactOffset(): number {
    return this._contactOffset;
  }

  set contactOffset(value: number) {
    value = Math.max(0, value);
    if (this._contactOffset !== value) {
      this._contactOffset = value;
      this._nativeShape.setContactOffset(value);
    }
  }

  /**
   * Physical material, material can't be null.
   */
  get material(): PhysicsMaterial {
    let material = this._material;
    if (!material) {
      material = new PhysicsMaterial();
      material._isDefaultOwned = true;
      material._ownerCount = 1;
      this._material = material;
      this._nativeShape?.setMaterial(material._nativeMaterial);
    }
    return material;
  }

  set material(value: PhysicsMaterial) {
    if (!value) {
      throw new Error("The physics material of the shape can't be null.");
    }
    const oldMaterial = this._material;
    if (oldMaterial !== value) {
      this._material = value;
      if (value._isDefaultOwned) {
        value._ownerCount++;
      }
      this._nativeShape.setMaterial(value._nativeMaterial);
      if (oldMaterial && oldMaterial._isDefaultOwned && --oldMaterial._ownerCount === 0) {
        oldMaterial.destroy();
      }
    }
  }

  /**
   * The local rotation of this ColliderShape, in degrees.
   */
  get rotation(): Vector3 {
    return this._rotation;
  }

  set rotation(value: Vector3) {
    if (this._rotation != value) {
      this._rotation.copyFrom(value);
    }
  }

  /**
   * The local position of this ColliderShape.
   */
  get position(): Vector3 {
    return this._position;
  }

  set position(value: Vector3) {
    if (this._position !== value) {
      this._position.copyFrom(value);
    }
  }

  /**
   * True for TriggerShape, false for SimulationShape.
   */
  get isTrigger(): boolean {
    return this._isTrigger;
  }

  set isTrigger(value: boolean) {
    if (this._isTrigger !== value) {
      this._isTrigger = value;
      this._nativeShape.setIsTrigger(value);
    }
  }

  protected constructor() {
    this._id = ColliderShape._idGenerator++;

    this._setRotation = this._setRotation.bind(this);
    this._setPosition = this._setPosition.bind(this);
    //@ts-ignore
    this._rotation._onValueChanged = this._setRotation;
    //@ts-ignore
    this._position._onValueChanged = this._setPosition;

    Engine._physicalObjectsMap[this._id] = this;
  }

  /**
   * Get the distance and the closest point on the shape from a point.
   * @param point - Location in world space you want to find the closest point to
   * @param outClosestPoint - The closest point on the shape in world space
   * @returns The distance between the point and the shape
   */
  getClosestPoint(point: Vector3, outClosestPoint: Vector3): number {
    const collider = this._collider;
    if (collider.enabled === false || collider.entity._isActiveInHierarchy === false) {
      console.warn("The collider is not active in scene.");
      return -1;
    }

    const res = this._nativeShape.pointDistance(point);
    const distance = res.w;
    if (distance > 0) {
      outClosestPoint.set(res.x, res.y, res.z);
    } else {
      outClosestPoint.copyFrom(point);
    }

    return Math.sqrt(distance);
  }

  /**
   * @internal
   */
  _cloneTo(target: ColliderShape) {
    if (this._material) {
      target.material = this._material;
    }
    target._syncNative();
  }

  /**
   * @internal
   */
  _destroy() {
    if (this._nativeShape) {
      this._nativeShape.destroy();
      this._nativeShape = null;
    }
    const material = this._material;
    if (material) {
      this._material = null;
      if (material._isDefaultOwned && --material._ownerCount === 0) {
        material.destroy();
      }
    }
    delete Engine._physicalObjectsMap[this._id];
  }

  protected _getNativeMaterial(): IPhysicsMaterial {
    return this._material ? this._material._nativeMaterial : ColliderShape._getDefaultNativeMaterial();
  }

  protected _syncNative(): void {
    this._nativeShape.setPosition(this._position);
    this._nativeShape.setRotation(this._rotation);
    this._nativeShape.setContactOffset(this._contactOffset);
    this._nativeShape.setIsTrigger(this._isTrigger);
    this._nativeShape.setMaterial(this._getNativeMaterial());

    this._collider?._handleShapesChanged(ColliderShapeChangeFlag.Property);
  }

  @ignoreClone
  private _setPosition(): void {
    this._nativeShape.setPosition(this._position);
    this._collider?._handleShapesChanged(ColliderShapeChangeFlag.Property);
  }

  @ignoreClone
  private _setRotation(): void {
    this._nativeShape.setRotation(this._rotation);
    this._collider?._handleShapesChanged(ColliderShapeChangeFlag.Property);
  }
}
