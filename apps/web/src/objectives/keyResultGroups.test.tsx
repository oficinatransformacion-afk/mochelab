import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ObjectiveKeyResults } from "./ObjectiveKeyResults";
import { displayKeyResults, type KeyResult } from "./keyResultGroups";

vi.mock("../../src/components/TransactionDeletion", () => ({ DeleteTransaction: () => null }));

const catalog = (code: string) => ({ id: code, code, name: code });

function result(cycle: string, fields: Partial<KeyResult> = {}): KeyResult {
  return {
    id: cycle, sourceId: cycle, keyResult: "Margen nominal", cycle: catalog(cycle), direction: catalog("DIRECTO"),
    unit: catalog("PORCENTAJE"), recordStatus: catalog("ACTIVO"), resultStatus: null,
    baseline: null, baselineDate: null, cutoffDate: null, actual: null, target: null, achievement: null,
    ...fields,
  };
}

describe("presentación de los resultados clave", () => {
  it("ordena los trimestres y conserva el registro anual por separado", () => {
    const annual = result("ANUAL", { keyResult: "KR #1: Margen nominal", actual: 80, target: 100, achievement: 80 });
    const q2 = result("Q2", { actual: 68, target: 80 });
    const rows = [q2, result("Q1", { actual: 55 }), annual, result("Q4", { keyResult: "Q4: Margen nominal" }), result("Q3")];
    const html = renderToStaticMarkup(<ObjectiveKeyResults results={rows} cycleFilter="" canEdit edit={()=>{}}/>);
    const order = ["Último valor al Q2", "KR #Q4", "KR #Q3", "KR #Q2", "KR #Q1", "KR #ANUAL"].map(label => html.indexOf(label));
    expect(order.every((position, index) => position > (order[index - 1] ?? -1))).toBe(true);
    expect(html).toContain("68%");
    expect(displayKeyResults(rows, "Q4")).toMatchObject([
      { quarters: [rows[3]], accumulated: { actual: 68, target: 80, through: "Q2", method: "latest" } },
    ]);
    expect(displayKeyResults(rows, "ANUAL")).toEqual([{ key: annual.id, individual: annual }]);
  });

  it("conserva resultados ambiguos o con unidades diferentes", () => {
    const first = result("Q1", { id: "first" });
    const second = result("Q1", { id: "second" });
    const differentUnit = result("Q2", { unit: catalog("USD") });
    expect(displayKeyResults([first, second, differentUnit], "")).toMatchObject([
      { individual: first }, { individual: second },
      { quarters: [differentUnit], accumulated: null },
    ]);
  });

  it("suma las cantidades y metas de los trimestres informados aunque haya períodos pendientes", () => {
    const flow = { keyResult: "Volumen de exportación", unit: catalog("TONELADA"), target: 50 };
    const q1 = result("Q1", { ...flow, actual: 30 });
    const q2 = result("Q2", { ...flow, actual: 40 });
    const q3 = result("Q3", flow);
    const q4 = result("Q4", { ...flow, actual: 0 });
    expect(displayKeyResults([q1, q2, q3, q4], "Q3")).toMatchObject([
      { quarters: [q3], accumulated: { actual: 70, target: 150, achievement: 46.67, through: "Q4", method: "sum" } },
    ]);
    expect(displayKeyResults([q1, q2, q3, { ...q4, target: null }], "")).toMatchObject([
      { accumulated: { actual: 70, target: null, achievement: null, through: "Q4", method: "sum" } },
    ]);
  });

  it("toma el último ejecutado cuando el indicador ya se reporta como acumulado", () => {
    const measure = { keyResult: "#KR1: Venta acumulada", unit: catalog("USD") };
    const q1 = result("Q1", { ...measure, actual: 30, target: 50 });
    const q2 = result("Q2", { ...measure, actual: 70, target: 100 });
    const q3 = result("Q3", { ...measure, target: 150 });
    expect(displayKeyResults([q1, q2, q3], "")).toMatchObject([
      { title: "Venta acumulada", accumulated: { actual: 70, target: 100, achievement: 70, through: "Q2", method: "latest" } },
    ]);
  });
});
