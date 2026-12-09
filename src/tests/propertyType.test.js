import { resolvePropertyType } from "../modules/properties/properties.propertyType.utils.js";

describe("resolvePropertyType", () => {
  test("an explicit valid type wins over plot-like specs", () => {
    expect(resolvePropertyType({ type: "villa", specs: { plotArea: 2400, bhk: 3 } })).toBe("villa");
    expect(resolvePropertyType({ type: "Farmhouse", specs: { plotArea: 43560 } })).toBe("farmhouse");
  });

  test("plot signals decide only when the type is missing or unknown", () => {
    expect(resolvePropertyType({ specs: { plotArea: 1200 } })).toBe("plot");
    expect(resolvePropertyType({ type: "unknown-kind", specs: { roadWidth: 30 } })).toBe("plot");
    expect(resolvePropertyType({ type: "unknown-kind", specs: {} })).toBe("unknown-kind");
  });
});
