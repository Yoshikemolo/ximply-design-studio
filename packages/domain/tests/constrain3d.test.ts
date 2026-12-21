import { describe, expect, it } from "vitest";
import { constrainMove, constrainScale } from "../src/constrain3d";

/** Shift on the 3D handles behaves as on the page (SC-0176). */
describe("constraining a drag of the handles", () => {
  it("leaves a single axis as it is", () => {
    expect(constrainMove([0.3, 0, 0], "X")).toEqual([0.3, 0, 0]);
    expect(constrainScale([2, 1, 1], "X")).toEqual([2, 1, 1]);
  });
  it("keeps a move on a plane to an axis or to the exact diagonal, like 0°, 45° and 90°", () => {
    expect(constrainMove([1, 0.3, 0], "XY")).toEqual([1, 0, 0]);
    expect(constrainMove([0.1, 0, -1], "XZ")).toEqual([0, 0, -1]);
    const diagonal = constrainMove([1, -0.8, 0], "XY");
    expect(diagonal[0]).toBeCloseTo(0.9, 12);
    expect(diagonal[1]).toBeCloseTo(-0.9, 12);
    expect(diagonal[2]).toBe(0);
    // The limit is 67.5°, half way between an axis and the diagonal.
    const limit = Math.tan((67.5 * Math.PI) / 180);
    expect(constrainMove([limit + 1e-9, 1, 0], "XY")).toEqual([limit + 1e-9, 0, 0]);
    expect(constrainMove([limit - 1e-6, 1, 0], "XY")[1]).not.toBe(0);
  });
  it("keeps a free move to the axis it went furthest along", () => {
    expect(constrainMove([0.2, -0.5, 0.4], "XYZ")).toEqual([0, -0.5, 0]);
  });
  it("scales the axes of a plane or of the centre alike, by the one that changed most", () => {
    expect(constrainScale([1.5, 0.9, 1], "XY")).toEqual([1.5, 1.5, 1]);
    expect(constrainScale([1.1, 0.4, 1.2], "XYZ")).toEqual([0.4, 0.4, 0.4]);
  });
});
