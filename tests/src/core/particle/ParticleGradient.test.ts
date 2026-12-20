import { ParticleGradient, GradientColorKey, GradientAlphaKey, TrailRenderer } from "@galacean/engine-core";
import { Color } from "@galacean/engine-math";
import { WebGLEngine } from "@galacean/engine-rhi-webgl";
import { describe, expect, it } from "vitest";

describe("ParticleGradient tests", () => {
  it("Constructor initializes empty keys when no arguments are provided", () => {
    const gradient = new ParticleGradient();
    expect(gradient.colorKeys).to.be.an("array").that.is.empty;
    expect(gradient.alphaKeys).to.be.an("array").that.is.empty;
  });

  it("Constructor initializes with provided color and alpha keys", () => {
    const colorKeys = [new GradientColorKey(0, new Color(1, 0, 0, 1)), new GradientColorKey(1, new Color(0, 1, 0, 1))];
    const alphaKeys = [new GradientAlphaKey(0, 0.5), new GradientAlphaKey(1, 1)];

    const gradient = new ParticleGradient(colorKeys, alphaKeys);
    expect(gradient.colorKeys).to.deep.equal(colorKeys);
    expect(gradient.alphaKeys).to.deep.equal(alphaKeys);
  });

  it("Adding color keys increases keys array size", () => {
    const gradient = new ParticleGradient();
    gradient.addColorKey(0.5, new Color(1, 0, 0, 1));
    expect(gradient.colorKeys).to.have.lengthOf(1);
  });

  it("Adding alpha keys increases keys array size", () => {
    const gradient = new ParticleGradient();
    gradient.addAlphaKey(0.5, 1);
    expect(gradient.alphaKeys).to.have.lengthOf(1);
  });

  it("Removing color keys decreases keys array size", () => {
    const gradient = new ParticleGradient();
    gradient.addColorKey(0.5, new Color(1, 0, 0, 1));
    gradient.removeColorKey(0);
    expect(gradient.colorKeys).to.be.empty;
  });

  it("Removing alpha keys decreases keys array size", () => {
    const gradient = new ParticleGradient();
    gradient.addAlphaKey(0.5, 1);
    gradient.removeAlphaKey(0);
    expect(gradient.alphaKeys).to.be.empty;
  });

  it("Setting keys replaces existing keys", () => {
    const initialColorKeys = [new GradientColorKey(0, new Color(1, 0, 0, 1))];
    const initialAlphaKeys = [new GradientAlphaKey(0, 0.5)];
    const newColorKeys = [
      new GradientColorKey(0.5, new Color(0, 1, 0, 1)),
      new GradientColorKey(1, new Color(0, 0, 1, 1))
    ];
    const newAlphaKeys = [new GradientAlphaKey(0.5, 1), new GradientAlphaKey(1, 0.5)];

    const gradient = new ParticleGradient(initialColorKeys, initialAlphaKeys);
    gradient.setKeys(newColorKeys, newAlphaKeys);
    expect(gradient.colorKeys).to.deep.equal(newColorKeys);
    expect(gradient.alphaKeys).to.deep.equal(newAlphaKeys);
  });

  it("Throws error when adding more than the maximum allowed color keys", () => {
    const gradient = new ParticleGradient();
    const maxColorKeys = 4;

    for (let i = 0; i < maxColorKeys; i++) {
      gradient.addColorKey(i / maxColorKeys, new Color(1, 0, 0, 1));
    }
    expect(() => gradient.addColorKey(1, new Color(0, 1, 0, 1))).to.throw("Gradient can only have 4 color keys");
  });

  it("Throws error when adding more than the maximum allowed alpha keys", () => {
    const gradient = new ParticleGradient();
    const maxAlphaKeys = 4;

    for (let i = 0; i < maxAlphaKeys; i++) {
      gradient.addAlphaKey(i / maxAlphaKeys, 1);
    }

    expect(() => gradient.addAlphaKey(1, 0.5)).to.throw("Gradient can only have 4 alpha keys");
  });

  it("cloned ParticleGradient populates color/alpha typed arrays and isolates key mutation callbacks", async () => {
    const engine = await WebGLEngine.create({ canvas: document.createElement("canvas") });
    const root = engine.sceneManager.activeScene.createRootEntity("gradient_clone_root");
    const entity = root.createChild("trail");
    const trail = entity.addComponent(TrailRenderer);
    trail.colorGradient = new ParticleGradient(
      [new GradientColorKey(0, new Color(1, 0.5, 0.25, 1)), new GradientColorKey(1, new Color(0.2, 0.4, 0.8, 1))],
      [new GradientAlphaKey(0, 1.0), new GradientAlphaKey(1, 0.2)]
    );

    // Evaluate source so dirty flags become false
    // @ts-ignore
    const srcColorArr = trail.colorGradient._getColorTypeArray();
    // @ts-ignore
    const srcAlphaArr = trail.colorGradient._getAlphaTypeArray();
    expect(srcColorArr[1]).to.be.closeTo(1, 1e-5);
    expect(srcAlphaArr[3]).to.be.closeTo(0.2, 1e-5);

    // Clone after evaluation
    const clonedEntity = entity.clone();
    const clonedTrail = clonedEntity.getComponent(TrailRenderer);
    // @ts-ignore
    const clonedColorArr = clonedTrail.colorGradient._getColorTypeArray();
    // @ts-ignore
    const clonedAlphaArr = clonedTrail.colorGradient._getAlphaTypeArray();
    expect(clonedColorArr[1]).to.be.closeTo(1, 1e-5);
    expect(clonedColorArr[2]).to.be.closeTo(0.5, 1e-5);
    expect(clonedColorArr[7]).to.be.closeTo(0.8, 1e-5);
    expect(clonedAlphaArr[1]).to.be.closeTo(1.0, 1e-5);
    expect(clonedAlphaArr[3]).to.be.closeTo(0.2, 1e-5);

    // Mutating cloned key color/alpha updates clone's GPU array independently of source
    clonedTrail.colorGradient.colorKeys[0].color.set(0.1, 0.9, 0.3, 1);
    clonedTrail.colorGradient.alphaKeys[1].alpha = 0.6;
    // @ts-ignore
    expect(clonedTrail.colorGradient._getColorTypeArray()[1]).to.be.closeTo(0.1, 1e-5);
    // @ts-ignore
    expect(clonedTrail.colorGradient._getAlphaTypeArray()[3]).to.be.closeTo(0.6, 1e-5);
    // @ts-ignore
    expect(trail.colorGradient._getColorTypeArray()[1]).to.be.closeTo(1, 1e-5);
    // @ts-ignore
    expect(trail.colorGradient._getAlphaTypeArray()[3]).to.be.closeTo(0.2, 1e-5);

    engine.destroy();
  });
});
