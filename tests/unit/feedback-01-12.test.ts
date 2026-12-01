import { describe, expect, it } from "vitest";
import { maskDate, parseDisplayDate, toDisplayDate } from "../../src/components/DateField";
import { classKindsOf, examPartLabel } from "../../src/data/curriculum";
import { createCompletedSampleData, createSampleData } from "../../src/data/sample.demo";
import { allSemesters } from "../../src/domain/progress";
import { createDefaultData, loadData, validateImport } from "../../src/lib/storage/storage";
import { semesterDateRange, semesterName, studyYear } from "../../src/lib/time";

const NOW = new Date(2026, 10, 22, 10, 0);

describe("ô ngày dd/mm/yyyy và giới hạn năm theo năm học", () => {
  it("chuyển đổi dd/mm/yyyy ↔ yyyy-mm-dd, tự thêm dấu “/”, bỏ ngày không có thật", () => {
    expect(toDisplayDate("2026-09-07")).toBe("07/09/2026");
    expect(parseDisplayDate("07/09/2026")).toBe("2026-09-07");
    expect(parseDisplayDate("7/9/2026")).toBe("2026-09-07");
    expect(parseDisplayDate("31/02/2027")).toBeNull();
    expect(parseDisplayDate("09/07")).toBeNull();
    expect(maskDate("07092026")).toBe("07/09/2026");
    expect(maskDate("07a09")).toBe("07/09");
  });

  it("khoảng ngày theo khóa: K26 HK1, HK2 → 2026–2027; K25 HK3 → 2026–2027", () => {
    expect(semesterDateRange(1, "K26")).toEqual({ min: "2026-01-01", max: "2027-12-31" });
    expect(semesterDateRange(2, "K26")).toEqual({ min: "2026-01-01", max: "2027-12-31" });
    expect(semesterDateRange(3, "K25")).toEqual({ min: "2026-01-01", max: "2027-12-31" });
    expect(semesterDateRange(8, "K26")).toEqual({ min: "2029-01-01", max: "2030-12-31" });
  });
});

describe("Lý thuyết / Thực hành theo số tiết của CTĐT", () => {
  it("môn có cả LT và TH được chọn; môn chỉ một loại tiết hoặc đề tài thì không", () => {
    expect(classKindsOf("CSC10004")).toEqual(["theory", "lab"]); // 45 LT + 30 TH
    expect(classKindsOf("BAA00021")).toEqual(["theory", "lab"]); // Thể dục 1: 15 LT + 30 TH
    expect(classKindsOf("BAA00004")).toEqual(["theory"]); // Pháp luật đại cương: 45 LT
    expect(classKindsOf("CSC10009")).toEqual(["theory"]); // Hệ thống máy tính: 30 LT
    expect(classKindsOf("PHY00081")).toEqual(["lab"]); // Thực hành Vật lý: 60 TH
    expect(classKindsOf("CSC10251")).toEqual([]); // Khóa luận: 300 giờ đề tài
  });

  it("lịch đã lưu sai loại buổi được sửa theo CTĐT khi đọc dữ liệu", () => {
    const data = createSampleData(NOW);
    const raw = JSON.parse(JSON.stringify(data));
    raw.classes[0] = { ...raw.classes[0], courseId: "BAA00004", kind: "lab" };
    const result = validateImport("a.json", JSON.stringify(raw));
    expect(result.ok && result.data.classes[0].kind).toBe("theory");
    // các lịch của bộ mẫu đều khớp loại tiết
    for (const item of [...data.classes, ...createCompletedSampleData(NOW).classes]) {
      const kinds = classKindsOf(item.courseId);
      expect(kinds.length === 0 || kinds.includes(item.kind), item.id).toBe(true);
    }
  });
});

describe("lịch thi chia Lý thuyết / Thực hành như lịch học", () => {
  it("phần thi chỉ giữ khi học phần có cả hai loại tiết; nhãn ghi theo phần", () => {
    const data = createSampleData(NOW);
    const raw = JSON.parse(JSON.stringify(data));
    raw.exams[1] = { ...raw.exams[1], part: "lab" }; // Pháp luật đại cương: chỉ lý thuyết
    const result = validateImport("a.json", JSON.stringify(raw));
    expect(result.ok && result.data.exams[1].part).toBeUndefined();
    expect(result.ok && result.data.exams.find((item) => item.id === "e3")?.part).toBe("lab");
    expect(examPartLabel({ courseId: "CSC10004", part: "lab" })).toBe("Thực hành");
    expect(examPartLabel({ courseId: "BAA00004", part: "theory" })).toBeNull();
    expect(examPartLabel({ courseId: "CSC10004" })).toBeNull();
  });
});

describe("bỏ học kỳ hè (gỡ theo yêu cầu ngày 01/12/2026)", () => {
  it("chỉ còn HK1 … HKn; dữ liệu thử còn học kỳ x.5 được chuyển sang học kỳ kế tiếp khi đọc", () => {
    expect(allSemesters(createDefaultData().profile)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(semesterName(3)).toBe("HK3");
    expect(studyYear(3)).toBe(2);
    const raw = JSON.parse(JSON.stringify(createSampleData(NOW)));
    raw.profile.summers = [1];
    raw.profile.currentSemester = 2.5;
    raw.profile.semesters["2.5"] = { start: "2027-07-19", end: "2027-08-29" };
    raw.records.BAA00104 = { semester: 2.5, status: "todo", score: null };
    raw.records.CSC10006 = {
      semester: 4,
      status: "doing",
      score: null,
      attempts: [{ semester: 2.5, score: 4 }],
    };
    raw.classes[0].semester = 2.5;
    const store = {
      getItem: () => JSON.stringify(raw),
      setItem: () => undefined,
      removeItem: () => undefined,
    };
    const { data, status } = loadData(store);
    expect(status).toBe("ok");
    expect(data.profile.currentSemester).toBe(3);
    expect("summers" in data.profile).toBe(false);
    expect(Object.keys(data.profile.semesters)).toEqual(["1", "2"]);
    expect(data.records.BAA00104.semester).toBe(3);
    expect(data.records.CSC10006.attempts).toEqual([{ semester: 3, score: 4 }]);
    expect(data.classes[0].semester).toBe(3);
    // file khôi phục có học kỳ x.5 không hợp lệ
    expect(validateImport("a.json", JSON.stringify(raw)).ok).toBe(false);
  });
});
