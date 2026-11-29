import { describe, expect, it } from "vitest";
import { createSampleData } from "../../src/data/sample.demo";
import { computeStats, semesterGpa } from "../../src/domain/progress";
import { LANGUAGE_CERTS, languageResult, parseLanguageScore } from "../../src/domain/rules";
import { buildCsv } from "../../src/lib/export";
import { actions, getState } from "../../src/lib/store";

const cert = (id: string) => LANGUAGE_CERTS.find((item) => item.id === id)!;
const ok = (id: string, text: string, second = false) =>
  parseLanguageScore(text, cert(id), second) !== null;

describe("thang điểm chứng chỉ ngoại ngữ (quy ước 29/11/2026)", () => {
  it("VSTEP: 0–6, số nguyên", () => {
    expect(["0", "3", "6"].every((text) => ok("VSTEP", text))).toBe(true);
    expect(["3.5", "7", "-1", "abc"].some((text) => ok("VSTEP", text))).toBe(false);
  });

  it("IELTS: 0–9, bội số của 0.5 (6.3 là lỗi, dấu phẩy được)", () => {
    expect(["0", "6", "6.5", "6,5", "9", "9.0"].every((text) => ok("IELTS", text))).toBe(true);
    expect(["6.3", "6.25", "9.5"].some((text) => ok("IELTS", text))).toBe(false);
  });

  it("TOEIC: Nghe–Đọc 10–990, Nói–Viết 0–400, bội số của 5", () => {
    expect(["10", "450", "455", "990"].every((text) => ok("TOEIC", text))).toBe(true);
    expect(["5", "9", "451", "991", "450.5"].some((text) => ok("TOEIC", text))).toBe(false);
    expect(["0", "180", "185", "400"].every((text) => ok("TOEIC", text, true))).toBe(true);
    expect(["181", "401", "182.5"].some((text) => ok("TOEIC", text, true))).toBe(false);
  });

  it("TOEFL: iBT 0–120, ITP 310–677, CBT 0–300, số nguyên", () => {
    expect(ok("TOEFL_IBT", "45") && ok("TOEFL_IBT", "120")).toBe(true);
    expect(ok("TOEFL_IBT", "45.5") || ok("TOEFL_IBT", "121")).toBe(false);
    expect(ok("TOEFL_ITP", "310") && ok("TOEFL_ITP", "677")).toBe(true);
    expect(ok("TOEFL_ITP", "300") || ok("TOEFL_ITP", "678") || ok("TOEFL_ITP", "450.5")).toBe(
      false,
    );
    expect(ok("TOEFL_CBT", "0") && ok("TOEFL_CBT", "300")).toBe(true);
    expect(ok("TOEFL_CBT", "301") || ok("TOEFL_CBT", "133.3")).toBe(false);
  });

  it("mức tối thiểu đạt chuẩn nằm trong thang nhập; điểm của hai bộ mẫu hợp lệ", () => {
    for (const item of LANGUAGE_CERTS)
      expect(parseLanguageScore(String(item.min), item), item.id).toBe(item.min);
    // TOEIC Nói–Viết: tối thiểu 181 (Bảng 5) không là bội số của 5 → điểm nhập được thấp nhất đạt là 185
    const toeic = cert("TOEIC");
    expect(languageResult("TOEIC", 450, parseLanguageScore("180", toeic, true)).state).toBe("fail");
    expect(languageResult("TOEIC", 450, parseLanguageScore("185", toeic, true)).state).toBe("pass");
    const data = createSampleData();
    expect(parseLanguageScore("520", cert("TOEIC"))).toBe(data.conditions.langScore);
  });
});

describe("LS-12: ghi LocalStorage thất bại không đóng dấu “Lưu lần cuối”", () => {
  it("môi trường kiểm thử không có LocalStorage: thay đổi vẫn có trong phiên, mốc lưu giữ nguyên", () => {
    actions.replaceData(createSampleData());
    expect(getState().saveOk).toBe(false);
    expect(getState().data.meta.lastSavedAt).toBeNull();
    actions.setConditions({ defense: "none" });
    expect(getState().data.conditions.defense).toBe("none");
    expect(getState().data.meta.lastSavedAt).toBeNull();
  });
});

describe("ô điểm chứng chỉ chỉ nhận số", () => {
  it("bỏ chữ cái, dấu trừ, ký tự lạ; giữ một dấu thập phân", async () => {
    const { onlyNumber } = await import("../../src/features/curriculum/CoursesScreen");
    expect(onlyNumber("7.8")).toBe("7.8");
    expect(onlyNumber("6,5")).toBe("6,5");
    expect(onlyNumber("abc")).toBe("");
    expect(onlyNumber("-5")).toBe("5");
    expect(onlyNumber("4.5.5")).toBe("4.55");
    expect(onlyNumber("4 5 0 đ")).toBe("450");
    expect(onlyNumber("1e3")).toBe("13");
  });

  it("IELTS 7.8 không phải bội số của 0.5 nên không được tính (không còn ĐẠT CHUẨN)", () => {
    expect(parseLanguageScore("7.8", cert("IELTS"))).toBeNull();
    expect(parseLanguageScore("7.5", cert("IELTS"))).toBe(7.5);
  });
});

describe("bỏ chọn môn tự chọn đã học vẫn giữ lịch sử học", () => {
  it("bỏ tick môn có điểm: giữ kết quả, không tính TC/GPA tích lũy, vẫn tính GPA học kỳ; tick lại dùng lại", () => {
    actions.replaceData(createSampleData());
    const before = computeStats(getState().data);
    const hk1 = semesterGpa(getState().data, 1);
    actions.toggleSelection("ge-social", "BAA00006", false); // D+ 4.2, tự chọn rớt
    const data = getState().data;
    expect(data.records.BAA00006).toEqual({ semester: 1, status: "done", score: 4.2 });
    expect(data.selections["ge-social"]).toEqual(["BAA00005"]);
    const after = computeStats(data);
    expect(after.warnings.some((warning) => warning.key === "BAA00006")).toBe(false);
    expect(after.earned).toBe(before.earned);
    expect(semesterGpa(data, 1)).toEqual(hk1);
    actions.toggleSelection("ge-social", "BAA00006", true);
    expect(getState().data.records.BAA00006.score).toBe(4.2);
  });

  it("bỏ tick môn đạt cũng giữ; môn chưa có điểm (chỉ học kỳ/trạng thái) thì xóa", () => {
    actions.replaceData(createSampleData());
    actions.toggleSelection("ge-social", "BAA00005", false); // B 6.5 đạt
    expect(getState().data.records.BAA00005?.score).toBe(6.5);
    actions.toggleSelection("ge-science", "PHY00001", false); // đang học, chưa có điểm
    expect(getState().data.records.PHY00001).toBeUndefined();
  });

  it("bộ mẫu: Hóa đại cương 1 đã bỏ chọn vẫn có trong GPA HK1 và file xuất", () => {
    const data = createSampleData();
    expect(Object.values(data.selections).flat()).not.toContain("CHE00001");
    const without = { ...data, records: { ...data.records } };
    delete without.records.CHE00001;
    expect(semesterGpa(data, 1).credits).toBe(semesterGpa(without, 1).credits + 3);
    expect(buildCsv(data)).toMatch(/CHE00001,.*Đã bỏ chọn \(Đã hoàn thành\),3.8/);
  });

  it("đổi phương án tốt nghiệp: học phần đã có điểm vẫn giữ", () => {
    actions.replaceData(createSampleData());
    actions.setRecord("CSC13116", { semester: 2, status: "done", score: 7 });
    actions.setGradOption("thesis");
    expect(getState().data.records.CSC13116?.score).toBe(7);
    expect(getState().data.selections["grad-project-pick"]).toBeUndefined();
  });
});
