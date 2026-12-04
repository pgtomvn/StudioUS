import { describe, expect, it } from "vitest";
import { CURRICULUM_SOURCE } from "../../src/data/curriculum";
import { createCompletedSampleData, createSampleData } from "../../src/data/sample.demo";
import { computeStats } from "../../src/domain/progress";
import type { AppData, CourseRecord } from "../../src/types";

const NOW = new Date(2026, 11, 4, 10, 0);
const warningOf = (data: AppData, id: string) =>
  computeStats(data).warnings.find((item) => item.key === id)?.message ?? null;
const withRecord = (data: AppData, id: string, record: CourseRecord): AppData => ({
  ...data,
  records: { ...data.records, [id]: record },
});

describe("Nhiệm vụ: chỉ cảnh báo BB chưa xong/học lại/chưa đạt và TC chưa đạt", () => {
  const data = createSampleData(NOW);

  it("BB: chưa hoàn thành, đang học lại, chưa đạt thì cảnh báo; đang học thì không", () => {
    expect(warningOf(data, "BAA00103")).toBe("Chưa hoàn thành."); // BB chưa học
    expect(warningOf(data, "BAA00003")).toBe("Đang học lại."); // BB học lại
    expect(warningOf(data, "MTH00045")).toBe("Chưa đạt – cần học lại."); // BB D 3.5
    expect(warningOf(data, "MTH00022")).toBeNull(); // BB đang học
    expect(warningOf(data, "BAA00022")).toBeNull(); // Thể dục 2 đang học
  });

  it("TC: chỉ cảnh báo khi chưa đạt; đang học, chưa học, đang học lại thì không", () => {
    expect(warningOf(data, "BAA00006")).toBe("Chưa đạt – Học lại/Chọn HP khác."); // TC D+ 4.2
    expect(warningOf(data, "PHY00001")).toBeNull(); // TC đang học
    expect(warningOf(data, "MTH00052")).toBeNull(); // TC chưa học
    const retake = withRecord(data, "BAA00006", {
      semester: 2,
      status: "retake",
      score: null,
      attempts: [{ semester: 1, score: 4.2 }],
    });
    expect(warningOf(retake, "BAA00006")).toBeNull();
  });

  it("bộ mẫu đã tốt nghiệp: đổi một môn BB về Chưa học thì có nhiệm vụ, môn TC thì không", () => {
    const done = createCompletedSampleData(NOW);
    const bb = withRecord(done, "BAA00101", { semester: 4, status: "todo", score: null });
    expect(warningOf(bb, "BAA00101")).toBe("Chưa hoàn thành.");
    const tc = withRecord(done, "BAA00005", { semester: 1, status: "todo", score: null });
    expect(computeStats(tc).warnings).toEqual([]);
    expect(computeStats(tc).graduationReady).toBe(false);
  });
});

it("nguồn CTĐT ghi Quyết định 2848/QĐ-KHTN", () => {
  expect(CURRICULUM_SOURCE).toContain("QĐ 2848/QĐ-KHTN");
});
