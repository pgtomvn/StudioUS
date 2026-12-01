import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { navigate, takeFocus } from "../../app/nav";
import { Bar, Hud, Icon, Mascot, Modal, Panel, undoToast } from "../../components/ui";
import {
  BLOCKS,
  CONDITION_COURSES,
  COURSE_BY_ID,
  GRADUATION_OPTIONS,
  GROUPS,
  PE_GROUP,
  SECTIONS,
} from "../../data/curriculum";
import {
  activeGroups,
  computeStats,
  fold,
  hasHistory,
  isAheadOf,
  isStudying,
  peCourses,
  peState,
  recordOf,
  allSemesters,
  type GroupProgress,
} from "../../domain/progress";
import {
  LANGUAGE_CERTS,
  TOTAL_CREDITS_REQUIRED,
  convertScore,
  isPass,
  languageResult,
  parseLanguageScore,
  parseScore,
  type LanguageCert,
} from "../../domain/rules";
import { actions, getState, useAppState } from "../../lib/store";
import { keepWords } from "../../lib/text";
import { semesterName } from "../../lib/time";
import { RetakeHistory, ScoreCalculator } from "./ScoreTools";
import type {
  AppData,
  BlockId,
  ConditionState,
  Course,
  CourseGroup,
  CourseRecord,
  CourseStatus,
  GradOptionId,
} from "../../types";

const STATUS_LABEL: Record<CourseStatus, string> = {
  todo: "Chưa học",
  doing: "Đang học",
  retake: "Học lại",
  done: "Đã hoàn thành",
};
/** Bộ lọc trạng thái: Đạt / Chưa đạt thay cho “Đã hoàn thành” (theo điểm). */
const STATUS_FILTERS: { value: string; label: string }[] = [
  { value: "todo", label: "Chưa học" },
  { value: "doing", label: "Đang học" },
  { value: "retake", label: "Học lại" },
  { value: "pass", label: "Đạt" },
  { value: "fail", label: "Chưa đạt" },
];
/** HK1 … HKn (kể cả học kỳ thêm cho người học chậm). */
const semesterList = (data: AppData) => allSemesters(data.profile);

interface Filters {
  query: string;
  semester: string;
  block: string;
  status: string;
  kind: string;
}
const NO_FILTERS: Filters = { query: "", semester: "", block: "", status: "", kind: "" };

const isChosen = (data: AppData, group: CourseGroup, id: string) =>
  group.mode === "required" || (data.selections[group.id] ?? []).includes(id);

/** Nhóm tự chọn khác đã tick học phần này (VD học phần tốt nghiệp trùng danh sách tự chọn tự do). */
function takenElsewhere(data: AppData, group: CourseGroup, id: string): CourseGroup | undefined {
  return GROUPS.find(
    (other) =>
      other.id !== group.id &&
      other.mode === "elective" &&
      (data.selections[other.id] ?? []).includes(id),
  );
}

function hasData(data: AppData, id: string) {
  const record = data.records[id];
  return (
    !!record && (record.semester !== null || record.status !== "todo" || record.score !== null)
  );
}

/* ------------------------------------------------------------------ một dòng học phần */
function ScoreInput(props: { courseId: string; score: number | null; disabled: boolean }) {
  const { courseId, score, disabled } = props;
  const [text, setText] = useState(score === null ? "" : String(score));
  const [error, setError] = useState(false);
  useEffect(() => {
    setText(score === null ? "" : String(score));
    setError(false);
  }, [score, disabled]);

  const commit = () => {
    if (text.trim() === "") {
      setError(false);
      if (score !== null) actions.setRecord(courseId, { score: null });
      return;
    }
    const value = parseScore(text);
    if (value === null) return setError(true);
    setError(false);
    if (value !== score) actions.setRecord(courseId, { score: value });
  };

  return (
    <span className="c-field c-score">
      <span className="c-cap">Điểm hệ 10</span>
      <input
        className={`input${error ? " is-error" : ""}`}
        inputMode="decimal"
        placeholder={disabled ? "—" : "0–10"}
        aria-label="Điểm hệ 10"
        aria-invalid={error}
        disabled={disabled}
        title={disabled ? "Chọn trạng thái “Đã hoàn thành” để nhập điểm" : undefined}
        value={disabled ? "" : text}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
      />
      {error && <span className="field-error">Điểm 0–10, tối đa 1 chữ số thập phân</span>}
    </span>
  );
}

function CourseRow(props: { course: Course; group: CourseGroup; data: AppData; focus: boolean }) {
  const { course, group, data } = props;
  const record = recordOf(data, course.id);
  const chosen = isChosen(data, group, course.id);
  const other = chosen ? undefined : takenElsewhere(data, group, course.id);
  const hasScore = record.status === "done" && record.score !== null;
  const converted = hasScore ? convertScore(record.score!) : null;
  const passed = hasScore && isPass(record.score);
  const current = data.profile.currentSemester;
  const ahead = chosen && isAheadOf(record, current);
  const attempts = record.attempts?.length ?? 0;
  /** Đã học rồi bỏ chọn (VD rớt rồi chọn học phần khác): kết quả giữ làm lịch sử, không tính TC/GPA. */
  const dropped = !chosen && group.mode === "elective" && hasHistory(data.records[course.id]);
  const [history, setHistory] = useState(false);

  // Thao tác làm mất kết quả đã nhập: làm ngay, cho hoàn tác trong 10 giây (không hỏi xác nhận).
  const undoRecord = (text: string) => {
    const before = getState().data;
    return () => undoToast(text, () => actions.restore(before, { records: [course.id] }));
  };
  const changeSemester = (value: string) => {
    if (!value && (record.status !== "todo" || record.score !== null)) {
      const notify = undoRecord(
        `Đã bỏ học kỳ của ${course.name}${hasScore ? ` và xóa điểm ${record.score}` : ""}.`,
      );
      actions.setRecord(course.id, { semester: null });
      return notify();
    }
    actions.setRecord(course.id, { semester: value ? Number(value) : null });
  };
  const changeStatus = (status: CourseStatus) => {
    if (status === "retake" && hasScore) {
      // Lưu lần học vừa rồi vào lịch sử, mở lần học mới (hoàn tác được trong 10 giây).
      const notify = undoRecord(
        `Đã lưu lần ${attempts + 1} (${semesterName(record.semester)} · ${record.score}) vào lịch sử học lại của ${course.name}.`,
      );
      actions.startRetake(course.id);
      return notify();
    }
    if (hasScore && status !== "done") {
      const notify = undoRecord(`Đã xóa điểm ${record.score} của ${course.name}.`);
      actions.setRecord(course.id, { status, score: null });
      return notify();
    }
    actions.setRecord(course.id, { status });
  };
  const toggle = (checked: boolean) => {
    if (!checked && hasData(data, course.id)) return untickWithUndo(group, course);
    actions.toggleSelection(group.id, course.id, checked);
  };

  const classes = ["course-row"];
  if (chosen && hasScore && !passed) classes.push("is-failed");
  if (ahead) classes.push("is-warn");
  if (!chosen) classes.push("is-unchosen");
  if (props.focus) classes.push("is-focus");

  return (
    <div className={classes.join(" ")} id={`course-${course.id}`}>
      <span className="c-tick">
        {group.mode === "required" ? (
          <span className="tick is-locked" title="Học phần bắt buộc" aria-label="Bắt buộc">
            ✓
          </span>
        ) : (
          <label
            className="tick-label"
            title={other ? `Đã chọn ở: ${other.title}` : "Chọn học phần này"}
          >
            <input
              type="checkbox"
              className="tick-input"
              checked={chosen}
              disabled={!!other}
              aria-label={`Chọn ${course.name}`}
              onChange={(event) => toggle(event.target.checked)}
            />
            <span className="tick" aria-hidden="true">
              {chosen ? "✓" : ""}
            </span>
          </label>
        )}
      </span>
      <span className="c-code">{course.id}</span>
      <span className="c-name">
        {keepWords(course.name)}
        {(course.plan.length > 0 || course.note || course.origin || other) && (
          <small className="c-plan">
            {[
              // học kỳ đề cử của CTĐT (mục 8); ô Học kỳ đặt sẵn theo học kỳ đầu tiên
              course.plan.length > 0 &&
                `CTĐT: ${course.plan.map((semester) => `${semesterName(semester)}`).join(", ")}`,
              course.note,
              course.origin,
              other && `đã chọn ở “${other.title}”`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </small>
        )}
        {dropped ? (
          <button
            className="c-history"
            title="Học phần đã học nhưng không còn chọn: xem kết quả đã lưu"
            onClick={() => setHistory(true)}
          >
            ↻ Đã học, không còn chọn
            {hasScore
              ? ` · ${semesterName(record.semester)} · ${record.score} ${passed ? "Đạt" : "Chưa đạt"}`
              : ""}{" "}
            · Lịch sử học
          </button>
        ) : (
          attempts > 0 && (
            <button
              className="c-history"
              title="Xem các lần học trước của học phần"
              onClick={() => setHistory(true)}
            >
              ↻ Học {attempts + 1} lần · Lịch sử học lại
            </button>
          )
        )}
      </span>
      <span className="c-tc c-center">
        {course.credits}
        <span className="c-label"> TC</span>
      </span>
      <span className="c-kind c-center">
        <span className="badge">{course.kind}</span>
      </span>
      {/* Các ô nhập và kết quả: bảng rộng là các cột (display: contents), dạng thẻ là một hàng tự xuống dòng */}
      <div className="c-fields">
        <label className="c-field c-sem">
          <span className="c-cap">Học kỳ</span>
          <select
            className={`select${ahead ? " is-error" : ""}`}
            aria-label="Học kỳ"
            disabled={!chosen}
            title={chosen ? "Bước 1: chọn học kỳ" : "Tick chọn học phần trước"}
            value={record.semester ?? ""}
            onChange={(event) => changeSemester(event.target.value)}
          >
            <option value="">Chọn HK</option>
            {semesterList(data).map((semester) => (
              <option key={semester} value={semester}>
                {semesterName(semester)}
              </option>
            ))}
          </select>
        </label>
        <label className="c-field c-status">
          <span className="c-cap">Trạng thái</span>
          <select
            className="select"
            aria-label="Trạng thái"
            disabled={!chosen || record.semester === null}
            title={record.semester === null ? "Chọn học kỳ trước" : "Bước 2: chọn trạng thái"}
            value={record.status}
            onChange={(event) => changeStatus(event.target.value as CourseStatus)}
          >
            {Object.entries(STATUS_LABEL).map(([value, label]) => (
              <option
                key={value}
                value={value}
                // Học lại khi lần học hiện tại đã có điểm (chưa đạt hoặc muốn cải thiện).
                disabled={value === "retake" && !hasScore && record.status !== "retake"}
              >
                {label}
              </option>
            ))}
          </select>
        </label>
        <ScoreInput
          courseId={course.id}
          score={record.score}
          disabled={!chosen || record.status !== "done"}
        />
        {/* Hệ 4, Kết quả: hai ô riêng (bảng rộng là hai cột; dạng thẻ có nhãn ở trên) */}
        <span className="c-field c-p4 c-center">
          <span className="c-cap">Hệ 4</span>
          {converted ? converted.point4.toFixed(1) : <span className="c-none">—</span>}
        </span>
        <span className="c-field c-result">
          <span className="c-cap">Kết quả</span>
          <span className="c-result-body">
            {hasScore ? (
              <span className={`badge ${passed ? "good" : "bad"}`}>
                {passed ? "ĐẠT" : "CHƯA ĐẠT"}
              </span>
            ) : (
              <span className="c-none">—</span>
            )}
          </span>
        </span>
      </div>
      {ahead && (
        <div className="c-warn" role="alert">
          <Icon name="warning" size={1} />
          <span>
            Học kỳ bạn chọn ({semesterName(record.semester)}) đang vượt quá học kỳ hiện tại của bạn
            ({semesterName(current)}
            ). Vui lòng cập nhật học kỳ hiện tại.
          </span>
          <button className="btn btn-sm" onClick={() => navigate("data", "semester")}>
            Cập nhật
          </button>
        </div>
      )}
      {history && (
        <RetakeHistory course={course} dropped={dropped} onClose={() => setHistory(false)} />
      )}
    </div>
  );
}

/** Bỏ tick học phần tự chọn đã có kết quả: xóa ngay, cho hoàn tác (tick lại và trả kết quả). */
function untickWithUndo(group: CourseGroup, course: Course) {
  const before = getState().data;
  const kept = hasHistory(before.records[course.id]);
  actions.toggleSelection(group.id, course.id, false);
  undoToast(
    kept
      ? `Đã bỏ chọn ${course.name}; kết quả đã học vẫn được lưu trong lịch sử học.`
      : `Đã bỏ chọn ${course.name} (xóa học kỳ, trạng thái).`,
    () =>
      actions.restore(before, {
        records: [course.id],
        select: { groupId: group.id, courseId: course.id },
      }),
  );
}

function CourseHead() {
  return (
    <div className="course-head">
      <span className="c-center">Chọn</span>
      <span>Mã học phần</span>
      <span>Tên học phần</span>
      <span className="c-center">TC</span>
      <span className="c-center">Loại</span>
      <span>Học kỳ</span>
      <span>Trạng thái</span>
      <span>Điểm (hệ 10)</span>
      <span className="c-center">Hệ 4</span>
      <span>Kết quả</span>
    </div>
  );
}

/* ------------------------------------------------------------------ chọn tự chọn tự do */
function ElectivePicker({ group, onClose }: { group: CourseGroup; onClose: () => void }) {
  const { data } = useAppState();
  const [query, setQuery] = useState("");
  const picked = data.selections[group.id] ?? [];
  const pickedCredits = picked.reduce((sum, id) => sum + (COURSE_BY_ID.get(id)?.credits ?? 0), 0);
  const list = group.courseIds
    .map((id) => COURSE_BY_ID.get(id)!)
    .filter((course) => {
      const needle = fold(query.trim());
      return (
        !needle ||
        fold(course.id).includes(needle) ||
        fold(course.name).includes(needle) ||
        fold(course.origin ?? "").includes(needle)
      );
    });

  return (
    <Modal
      title="Chọn học phần tự chọn tự do"
      onClose={onClose}
      wide
      full
      footer={
        <>
          <span className="dim" style={{ marginRight: "auto" }}>
            Đã chọn {picked.length} học phần · {pickedCredits} TC
          </span>
          <button className="btn btn-primary" onClick={onClose}>
            Xong
          </button>
        </>
      }
    >
      <p className="dim">
        Danh sách theo Phụ lục 1 của CTĐT (không lặp lại các học phần của mục 1 và mục 2 vì đã có ô
        tick riêng ở trên). Chọn thêm cho đủ 34 TC của khối ngành / chuyên ngành.
      </p>
      <input
        className="input"
        type="search"
        autoFocus
        placeholder="Tìm theo mã, tên hoặc nguồn (VD: HTTT, TTNT) …"
        aria-label="Tìm học phần tự chọn tự do"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <ul className="pick-list">
        {list.map((course) => {
          const chosen = picked.includes(course.id);
          const other = chosen ? undefined : takenElsewhere(data, group, course.id);
          return (
            <li key={course.id}>
              <label className={`pick-item${chosen ? " is-on" : ""}${other ? " is-off" : ""}`}>
                <input
                  type="checkbox"
                  className="tick-input"
                  checked={chosen}
                  disabled={!!other}
                  onChange={(event) => {
                    if (!event.target.checked && hasData(data, course.id))
                      untickWithUndo(group, course);
                    else actions.toggleSelection(group.id, course.id, event.target.checked);
                  }}
                />
                <span className="tick" aria-hidden="true">
                  {chosen ? "✓" : ""}
                </span>
                <span className="pick-code">{course.id}</span>
                <span className="pick-name">
                  {keepWords(course.name)}
                  {other && <small className="dim"> · đã chọn ở “{other.title}”</small>}
                </span>
                <span className="badge">{course.origin}</span>
                <span className="pick-tc">{course.credits} TC</span>
              </label>
            </li>
          );
        })}
        {list.length === 0 && <li className="dim">Không tìm thấy học phần nào.</li>}
      </ul>
    </Modal>
  );
}

/* ------------------------------------------------------------------ một nhóm học phần */
function GroupSection(props: {
  group: CourseGroup;
  /** Số thứ tự của nhóm trong khối (1, 2, 3…; phần con của một mục: 3.1, 3.2…). */
  number: string;
  progress: GroupProgress | undefined;
  courses: Course[];
  data: AppData;
  focus: string | null;
  filtering: boolean;
}) {
  const { group, progress, courses, data } = props;
  const [picking, setPicking] = useState(false);
  const short = progress && group.mode === "elective" ? progress.selectShortfall : 0;
  return (
    <div
      className={`group${props.focus === group.id ? " is-focus" : ""}${props.number.includes(".") ? " is-sub" : ""}`}
      id={`group-${group.id}`}
    >
      <div className="group-head">
        {props.number && (
          <span className="group-sec" title={`Mục ${group.section} của CTĐT`}>
            {props.number}
          </span>
        )}
        <h3 className="group-title">{keepWords(group.title)}</h3>
        <span className="badge">{group.rule}</span>
        {group.mode === "elective" && progress && (
          <span className={`badge ${short > 0 ? "warn" : "good"}`}>
            Đã chọn {progress.selected} TC{short > 0 ? ` · chọn thêm ${short} TC` : " · đủ"}
          </span>
        )}
        {progress && (
          <span className="badge">
            Đạt {progress.earned}/{group.credits} TC
          </span>
        )}
        <span className="spacer" />
        {group.picker && (
          <button className="btn btn-sm btn-primary" onClick={() => setPicking(true)}>
            + Chọn học phần
          </button>
        )}
      </div>
      {courses.length > 0 ? (
        <>
          <CourseHead />
          {courses.map((course) => (
            <CourseRow
              key={course.id}
              course={course}
              group={group}
              data={data}
              focus={props.focus === course.id}
            />
          ))}
        </>
      ) : (
        <p className="dim group-empty">
          {props.filtering
            ? "Không có học phần phù hợp bộ lọc."
            : "Chưa chọn học phần nào. Bấm “+ Chọn học phần” để tick các môn tự chọn tự do."}
        </p>
      )}
      {picking && <ElectivePicker group={group} onClose={() => setPicking(false)} />}
    </div>
  );
}

/**
 * Đánh số nhóm trong khối: 1, 2, 3…; các nhóm cùng một mục nhiều phần (SECTIONS) là 3.1, 3.2…
 * Khối chỉ có một nhóm (VD Kiến thức cơ sở ngành) thì không đánh số.
 */
function numberGroups(groups: CourseGroup[]): { group: CourseGroup; number: string }[] {
  let count = 0;
  let sub = 0;
  let last = "";
  const numbered = groups.map((group) => {
    const nested = group.section in SECTIONS;
    if (nested && group.section === last) {
      sub += 1;
      return { group, number: `${count}.${sub}` };
    }
    count += 1;
    sub = 1;
    last = group.section;
    return { group, number: nested ? `${count}.1` : String(count) };
  });
  return count === 1 && numbered.length === 1
    ? numbered.map((item) => ({ ...item, number: "" }))
    : numbered;
}

/** Mục CTĐT có nhiều phần (VD 7.1.3): tiêu đề chung, tổng TC, các phần con bên trong. */
function SectionGroup(props: {
  section: string;
  number: string;
  groups: Map<string, GroupProgress>;
  children: ReactNode;
}) {
  const info = SECTIONS[props.section];
  const members = GROUPS.filter((group) => group.section === props.section);
  const credits = members.reduce((sum, group) => sum + group.credits, 0);
  const earned = members.reduce(
    (sum, group) => sum + (props.groups.get(group.id)?.counted ?? 0),
    0,
  );
  return (
    <div className="section-group">
      <div className="group-head">
        <span className="group-sec" title={`Mục ${props.section} của CTĐT`}>
          {props.number}
        </span>
        <h3 className="group-title">{keepWords(info.title)}</h3>
        <span className="badge">{info.rule}</span>
        <span className="badge">
          Đạt {earned}/{credits} TC
        </span>
      </div>
      <div className="section-parts">{props.children}</div>
    </div>
  );
}

/* ------------------------------------------------------------------ khối Tốt nghiệp */
function GraduationChooser({ data }: { data: AppData }) {
  const [choosing, setChoosing] = useState(false);
  const chosen = GRADUATION_OPTIONS.find((option) => option.id === data.gradOption);
  const hasResults = GROUPS.some(
    (group) =>
      group.gradOption === data.gradOption &&
      (group.mode === "required" ? group.courseIds : (data.selections[group.id] ?? [])).some((id) =>
        hasData(data, id),
      ),
  );

  const pick = (id: GradOptionId) => {
    if (id === data.gradOption) return setChoosing(false);
    const before = getState().data;
    const oldGroups = GROUPS.filter(
      (group) => group.gradOption && group.gradOption === data.gradOption,
    );
    actions.setGradOption(id);
    setChoosing(false);
    if (hasResults)
      undoToast(
        `Đã đổi phương án tốt nghiệp “${chosen?.name ?? "phương án cũ"}”; học phần đã có điểm vẫn được lưu trong lịch sử học.`,
        () =>
          actions.restore(before, {
            gradOption: true,
            records: oldGroups.flatMap((group) => group.courseIds),
            selections: oldGroups.map((group) => group.id),
          }),
      );
  };

  if (chosen && !choosing)
    return (
      <div className="grad-chosen">
        <span className="badge accent">Phương án đã chọn</span>
        <span>
          {chosen.name} · {chosen.summary}
        </span>
        <button className="btn btn-sm" onClick={() => setChoosing(true)}>
          Đổi phương án
        </button>
      </div>
    );

  return (
    <>
      {!chosen && (
        <p style={{ padding: "0 4px 8px" }}>
          <span className="badge warn">Chưa chọn phương án</span> Chọn 01 trong 03 phương án (tối
          thiểu 10 TC) để nhập kết quả.
        </p>
      )}
      <div className={`grad-options${chosen ? "" : " is-unset"}`}>
        {GRADUATION_OPTIONS.map((option, index) => (
          <button
            key={option.id}
            className="grad-card"
            onClick={() => pick(option.id)}
            aria-pressed={option.id === data.gradOption}
          >
            <span className="dim">Phương án {index + 1}</span>
            <span className="display" style={{ fontSize: "1.2rem" }}>
              {option.name}
            </span>
            <span className="dim">{option.summary}</span>
            <span className="badge">10 TC</span>
          </button>
        ))}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ điều kiện phụ */
const CONDITION_LABEL: Record<ConditionState, string> = {
  none: "Chưa",
  pass: "Đạt",
  exempt: "Miễn",
};

/** Chưa / Đạt / Miễn. Không có `onChange` thì chỉ hiển thị (giá trị được suy ra). */
function ConditionSeg(props: {
  label: string;
  hint: string[];
  value: ConditionState;
  onChange?: (value: ConditionState) => void;
}) {
  const { onChange } = props;
  return (
    <div>
      <div className="field-label">{props.label}</div>
      <div className={`seg${onChange ? "" : " is-readonly"}`} role="group" aria-label={props.label}>
        {(Object.keys(CONDITION_LABEL) as ConditionState[]).map((id) =>
          onChange ? (
            <button
              key={id}
              className={`btn${props.value === id ? " is-on" : ""}`}
              aria-pressed={props.value === id}
              onClick={() => onChange(id)}
            >
              {CONDITION_LABEL[id]}
            </button>
          ) : (
            <span
              key={id}
              className={`btn${props.value === id ? " is-on" : ""}`}
              aria-current={props.value === id ? "true" : undefined}
            >
              {CONDITION_LABEL[id]}
            </span>
          ),
        )}
      </div>
      {props.hint.map((line) => (
        <div key={line} className="field-hint">
          {line}
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ mục Giáo dục thể chất */
function PeSection(props: {
  data: AppData;
  open: boolean;
  onToggle: () => void;
  /** Dòng Thể dục còn hiện sau bộ lọc. */
  courses: Course[];
  focus: string | null;
}) {
  const { data } = props;
  const pe = peState(data);
  const exempt = data.conditions.pe === "exempt";
  const earned = exempt
    ? PE_GROUP.credits
    : peCourses()
        .filter((course) => {
          const record = recordOf(data, course.id);
          return record.status === "done" && isPass(record.score);
        })
        .reduce((sum, course) => sum + course.credits, 0);
  return (
    <section className={`block${props.open ? " is-open" : ""}`} id="pe-section">
      <button className="block-head" aria-expanded={props.open} onClick={props.onToggle}>
        <span className="caret" aria-hidden="true" />
        <span className="display">Giáo dục thể chất</span>
        <span className="badge">{exempt ? "Miễn" : `${earned} / ${PE_GROUP.credits} TC`}</span>
        <Bar value={earned} max={PE_GROUP.credits} small label="Tiến độ khối Giáo dục thể chất" />
      </button>
      {props.open && (
        <div className="block-body">
          <div className="pe-info">
            <span className="badge">
              {PE_GROUP.rule} · không tính vào {TOTAL_CREDITS_REQUIRED} TC và GPA
            </span>
            <span className={`badge ${pe.state === "none" ? "warn" : "good"}`}>
              Thể chất: {CONDITION_LABEL[pe.state]}
            </span>
          </div>
          <div className="seg pe-seg" role="group" aria-label="Hoàn thành Giáo dục thể chất bằng">
            <button
              className={`btn${exempt ? "" : " is-on"}`}
              aria-pressed={!exempt}
              onClick={() => actions.setConditions({ pe: "none" })}
            >
              Học Thể dục 1, 2
            </button>
            <button
              className={`btn${exempt ? " is-on" : ""}`}
              aria-pressed={exempt}
              onClick={() => actions.setConditions({ pe: "exempt" })}
            >
              Miễn
            </button>
          </div>
          <div className={`group pe-rows${exempt ? " is-exempt" : ""}`} inert={exempt}>
            <CourseHead />
            {props.courses.map((course) => (
              <CourseRow
                key={course.id}
                course={course}
                group={PE_GROUP}
                data={data}
                focus={props.focus === course.id}
              />
            ))}
          </div>
          <p className="field-hint pe-note">
            {exempt
              ? "Đã chọn Miễn: điều kiện Thể chất ở mục Điều kiện phụ là Miễn, không cần nhập Thể dục 1, 2."
              : `Đạt cả Thể dục 1 và Thể dục 2 (Đã hoàn thành, điểm từ 5.0) thì điều kiện Thể chất chuyển Đạt. Hiện đã đạt ${pe.passed}/${pe.total} môn${pe.doing > 0 ? `, đang học ${pe.doing} môn` : ""}.`}
          </p>
        </div>
      )}
    </section>
  );
}

/** Chỉ giữ chữ số và một dấu thập phân (“.” hoặc “,”): ô điểm chứng chỉ chỉ nhận số. */
export function onlyNumber(text: string): string {
  const cleaned = text.replace(/[^0-9.,]/g, "");
  const index = cleaned.search(/[.,]/);
  return index < 0
    ? cleaned
    : cleaned.slice(0, index + 1) + cleaned.slice(index + 1).replace(/[.,]/g, "");
}

/**
 * Ô điểm chứng chỉ: chỉ nhận số, kiểm theo thang của loại chứng chỉ (`parseLanguageScore`). Kết quả
 * cập nhật ngay khi gõ (số sai thang → bỏ điểm đã lưu, kết quả “CHƯA NHẬP”); rời ô hoặc Enter mà
 * vẫn sai thì viền đỏ, giữ chữ đã nhập để sửa và báo khoảng điểm bên dưới như ô điểm học phần.
 */
function LanguageScoreInput(props: {
  value: number | null;
  cert: LanguageCert;
  second?: boolean;
  label: string;
  onCommit: (value: number | null) => void;
  onBad: (bad: boolean) => void;
}) {
  const [text, setText] = useState(props.value === null ? "" : String(props.value));
  const [bad, setBad] = useState(false);
  /** Giá trị ô này vừa ghi, để không xóa chữ sai khi kho trả về null. */
  const mine = useRef<number | null | undefined>(undefined);
  useEffect(() => {
    if (props.value === mine.current) return;
    setText(props.value === null ? "" : String(props.value));
    setBad(false);
  }, [props.value]);
  const check = (current: string) => {
    const value = current === "" ? null : parseLanguageScore(current, props.cert, props.second);
    return { value, invalid: current !== "" && value === null };
  };
  const flag = (invalid: boolean) => {
    setBad(invalid);
    props.onBad(invalid);
  };
  /** Gõ: ghi ngay (số sai → bỏ điểm đã lưu) nên kết quả không còn là của điểm cũ; sửa đúng thì tắt lỗi. */
  const change = (raw: string) => {
    const next = onlyNumber(raw);
    setText(next);
    const { value, invalid } = check(next);
    if (!invalid) flag(false);
    mine.current = value;
    if (value !== props.value) props.onCommit(value);
  };
  return (
    <input
      className={`input${bad ? " is-error" : ""}`}
      inputMode="decimal"
      aria-label={props.label}
      aria-invalid={bad}
      placeholder={props.label}
      value={text}
      onChange={(event) => change(event.target.value)}
      // Báo lỗi khi rời ô hoặc bấm Enter (như ô điểm học phần), không báo khi đang gõ dở
      onBlur={() => flag(check(text).invalid)}
      onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
    />
  );
}

/** Chọn chứng chỉ và nhập điểm; đổi loại chứng chỉ thì dựng lại (xóa điểm và lỗi cũ). */
function LanguageField({ conditions }: { conditions: AppData["conditions"] }) {
  const language = languageResult(conditions.langType, conditions.langScore, conditions.langScore2);
  const cert = language.cert ?? LANGUAGE_CERTS[0];
  const two = cert.min2 !== undefined;
  const [bad, setBad] = useState<[boolean, boolean]>([false, false]);
  return (
    <div>
      <div className="field-label">Chứng chỉ ngoại ngữ đầu ra</div>
      <div className={`lang-row${two ? " has-two" : ""}`}>
        <select
          className="select"
          aria-label="Loại chứng chỉ"
          value={conditions.langType}
          onChange={(event) =>
            actions.setConditions({
              langType: event.target.value,
              langScore: null,
              langScore2: null,
            })
          }
        >
          {LANGUAGE_CERTS.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
        <LanguageScoreInput
          value={conditions.langScore}
          cert={cert}
          label={cert.label}
          onCommit={(langScore) => actions.setConditions({ langScore })}
          onBad={(value) => setBad((current) => [value, current[1]])}
        />
        {two && (
          <LanguageScoreInput
            value={conditions.langScore2}
            cert={cert}
            second
            label={cert.label2 ?? "Điểm 2"}
            onCommit={(langScore2) => actions.setConditions({ langScore2 })}
            onBad={(value) => setBad((current) => [current[0], value])}
          />
        )}
        {language.state === "pass" && <span className="badge good">ĐẠT CHUẨN</span>}
        {language.state === "fail" && (
          <span className="badge bad" title={`Tối thiểu ${cert.display}`}>
            CHƯA ĐẠT
          </span>
        )}
        {language.state === "empty" && <span className="badge">CHƯA NHẬP</span>}
        {/* Cảnh báo khoảng điểm như ô điểm học phần; mỗi ô sai một dòng */}
        {(bad[0] || bad[1]) && (
          <div className="lang-errors" role="alert">
            {bad[0] && (
              <span className="field-error">
                {two ? `${cert.rule}` : `${cert.name}: ${cert.rule}`}. Vui lòng nhập lại.
              </span>
            )}
            {bad[1] && <span className="field-error">{cert.rule2}. Vui lòng nhập lại.</span>}
          </div>
        )}
      </div>
      <div className="field-hint">Tối thiểu: {cert.display}</div>
      {CONDITION_COURSES.english.map((line) => (
        <div key={line} className="field-hint">
          {line}
        </div>
      ))}
    </div>
  );
}

function ConditionsPanel({ data }: { data: AppData }) {
  const { conditions } = data;
  return (
    // id để các dòng GDQP, ngoại ngữ ở Nhiệm vụ cuộn tới đây
    <div id="group-conditions">
      <Panel
        title="Điều kiện phụ & Ngoại ngữ"
        actions={<span className="badge">Không tính vào {TOTAL_CREDITS_REQUIRED} TC và GPA</span>}
      >
        <div className="cond-grid">
          <ConditionSeg
            label="Giáo dục thể chất (4 TC)"
            hint={[
              "Tự cập nhật theo mục Giáo dục thể chất ở trên: đạt Thể dục 1 và 2 → Đạt; chọn Miễn → Miễn; đang học hoặc chưa học → Chưa.",
            ]}
            value={peState(data).state}
          />
          <ConditionSeg
            label="GDQP – AN (4 TC)"
            hint={CONDITION_COURSES.defense}
            value={conditions.defense}
            onChange={(defense) => actions.setConditions({ defense })}
          />
          <LanguageField key={conditions.langType} conditions={conditions} />
        </div>
      </Panel>
    </div>
  );
}

/* ------------------------------------------------------------------ màn hình */
function FilterSelects({
  filters,
  set,
  data,
}: {
  filters: Filters;
  set: (patch: Partial<Filters>) => void;
  data: AppData;
}) {
  return (
    <>
      <select
        className="select filter-select"
        aria-label="Học kỳ"
        value={filters.semester}
        onChange={(event) => set({ semester: event.target.value })}
      >
        <option value="">Học kỳ: Tất cả</option>
        {semesterList(data).map((semester) => (
          <option key={semester} value={semester}>
            {semesterName(semester)}
          </option>
        ))}
      </select>
      <select
        className="select filter-select"
        aria-label="Khối kiến thức"
        value={filters.block}
        onChange={(event) => set({ block: event.target.value })}
      >
        <option value="">Khối kiến thức</option>
        {BLOCKS.map((block) => (
          <option key={block.id} value={block.id}>
            {block.name}
          </option>
        ))}
      </select>
      <select
        className="select filter-select"
        aria-label="Trạng thái"
        value={filters.status}
        onChange={(event) => set({ status: event.target.value })}
      >
        <option value="">Trạng thái</option>
        {STATUS_FILTERS.map(({ value, label }) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
      <select
        className="select filter-select"
        aria-label="Loại học phần"
        value={filters.kind}
        onChange={(event) => set({ kind: event.target.value })}
      >
        <option value="">Loại</option>
        <option value="BB">BB – Bắt buộc</option>
        <option value="TC">TC – Tự chọn</option>
      </select>
    </>
  );
}

/** Bộ lọc trạng thái; Đạt / Chưa đạt xét theo điểm của lần học hiện tại. */
function matchesStatus(record: CourseRecord, filter: string): boolean {
  const scored = record.status === "done" && record.score !== null;
  if (filter === "pass") return scored && isPass(record.score);
  if (filter === "fail") return scored && !isPass(record.score);
  return record.status === filter;
}

export function CoursesScreen() {
  const { data } = useAppState();
  const stats = computeStats(data);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [focus, setFocus] = useState(() => takeFocus());
  /** Tăng mỗi lần bấm “Sửa học kỳ học phần” để cuộn lại kể cả khi vẫn là học phần cũ. */
  const [jump, setJump] = useState(0);
  const [filterSheet, setFilterSheet] = useState(false);
  const [calculator, setCalculator] = useState(false);
  const focusBlock = useMemo(() => {
    if (!focus) return null;
    if (BLOCKS.some((block) => block.id === focus)) return focus as BlockId;
    const group = GROUPS.find((item) => item.id === focus || item.courseIds.includes(focus));
    return group?.block ?? null;
  }, [focus]);
  const [open, setOpen] = useState<Record<string, boolean>>(() => {
    const result: Record<string, boolean> = {};
    for (const block of BLOCKS)
      result[block.id] =
        focusBlock === block.id ||
        activeGroups(data).some(
          (group) =>
            group.block === block.id &&
            group.courseIds.some((id) => isStudying(recordOf(data, id))),
        );
    if (!Object.values(result).some(Boolean)) result.general = true;
    result.pe =
      (focus !== null && PE_GROUP.courseIds.includes(focus)) ||
      PE_GROUP.courseIds.some((id) => isStudying(recordOf(data, id)));
    return result;
  });
  const set = (patch: Partial<Filters>) => setFilters((current) => ({ ...current, ...patch }));
  /** Mở khối chứa học phần, bỏ lọc rồi cuộn tới học phần đó (nút “Sửa học kỳ học phần”). */
  const jumpTo = (courseId: string) => {
    const block = GROUPS.find((group) => group.courseIds.includes(courseId))?.block;
    if (block) setOpen((value) => ({ ...value, [block]: true }));
    setFilters(NO_FILTERS);
    setFocus(courseId);
    setJump((value) => value + 1);
  };
  const filtering = JSON.stringify(filters) !== JSON.stringify(NO_FILTERS);
  const narrowing = filters.semester !== "" || filters.status !== "";

  useEffect(() => {
    if (!focus) return;
    const target =
      document.getElementById(`course-${focus}`) ??
      document.getElementById(`group-${focus}`) ??
      document.getElementById(`block-${focus}`);
    target?.scrollIntoView({ block: "center" });
  }, [focus, jump]);

  /** Học phần hiển thị của từng nhóm (nhóm chọn qua hộp tìm kiếm chỉ hiện môn đã chọn). */
  const rowsOf = (group: CourseGroup, applyFilters: boolean): Course[] => {
    const query = fold(filters.query.trim());
    return group.courseIds
      .filter((id) => !group.picker || isChosen(data, group, id))
      .map((id) => COURSE_BY_ID.get(id)!)
      .filter((course) => {
        if (!applyFilters) return true;
        const record = recordOf(data, course.id);
        const chosen = isChosen(data, group, course.id);
        if (query && !fold(course.id).includes(query) && !fold(course.name).includes(query))
          return false;
        if (narrowing && !chosen) return false;
        if (filters.semester && String(record.semester ?? "") !== filters.semester) return false;
        if (filters.status && !matchesStatus(record, filters.status)) return false;
        if (filters.kind && course.kind !== filters.kind) return false;
        return true;
      });
  };
  const shownGroups = activeGroups(data);
  // Khối Thể chất ẩn khi đang lọc theo một khối CTĐT cụ thể.
  const peRows = filters.block ? [] : rowsOf(PE_GROUP, true);
  const total =
    shownGroups.reduce((sum, group) => sum + rowsOf(group, false).length, 0) +
    PE_GROUP.courseIds.length;
  // Đếm theo đủ bộ lọc, kể cả Khối kiến thức (BUG-03: trước đây lọc khối nào cũng ra 68/70).
  const visible =
    shownGroups
      .filter((group) => !filters.block || group.block === filters.block)
      .reduce((sum, group) => sum + rowsOf(group, true).length, 0) + peRows.length;
  const current = data.profile.currentSemester;

  return (
    <>
      <Hud />
      <h1 className="screen-title display">Học phần</h1>

      <div className="stat-trio">
        {[
          ["Đã đạt", stats.earned],
          ["Đang học", stats.doing],
          ["Còn thiếu", stats.missing],
        ].map(([label, value]) => (
          <div className="panel trio" key={label}>
            <span className="display">{label}</span>
            <span className="trio-num num">{value}</span>
          </div>
        ))}
      </div>

      {stats.aheadOfSemester.length > 0 && (
        <div className="panel alert-bar" role="alert">
          <Icon name="warning" />
          <p>
            Có {stats.aheadOfSemester.length} học phần chọn học kỳ vượt quá học kỳ hiện tại của bạn
            ({semesterName(current)}): {stats.aheadOfSemester.map((course) => course.id).join(", ")}
            . Vui lòng cập nhật học kỳ hiện tại hoặc sửa học kỳ của học phần.
          </p>
          <button className="btn" onClick={() => jumpTo(stats.aheadOfSemester[0].id)}>
            Sửa học kỳ học phần
          </button>
          <button className="btn btn-primary" onClick={() => navigate("data", "semester")}>
            Cập nhật học kỳ hiện tại
          </button>
        </div>
      )}

      <div className="filters">
        <input
          className="input"
          type="search"
          placeholder="Tìm theo mã hoặc tên môn …"
          aria-label="Tìm học phần"
          value={filters.query}
          onChange={(event) => set({ query: event.target.value })}
        />
        <FilterSelects filters={filters} set={set} data={data} />
        <button
          className="btn btn-sm filter-clear"
          disabled={!filtering}
          onClick={() => setFilters(NO_FILTERS)}
        >
          Xóa lọc ✕
        </button>
        <button className="btn btn-sm filter-toggle" onClick={() => setFilterSheet(true)}>
          Lọc{filtering ? " •" : ""}
        </button>
      </div>
      {/* Dưới bộ lọc: nút Công cụ tính điểm bên trái, số học phần đang hiện bên phải */}
      <div className="filter-under">
        <button className="btn calc-open" onClick={() => setCalculator(true)}>
          <Icon name="calculator" size={1.5} /> Công cụ tính điểm
        </button>
        <div className="filter-count">
          Hiển thị: {visible} / {total} học phần
        </div>
      </div>
      {calculator && <ScoreCalculator onClose={() => setCalculator(false)} />}

      {stats.scoredCount === 0 && !filtering && (
        <Panel className="hint-bar">
          <Mascot scale={2} />
          <p>
            Chưa có điểm nào. Hãy bắt đầu từ môn đang học: chọn <b>Học kỳ</b> → <b>Trạng thái</b> →
            nhập <b>Điểm</b>. Môn tự chọn cần tick ô <b>Chọn</b> trước.
          </p>
        </Panel>
      )}

      {visible === 0 && filtering && filters.block !== "graduation" ? (
        <Panel>
          <div className="empty">
            <Mascot scale={3} />
            <p>Không tìm thấy học phần nào.</p>
            <button className="btn btn-primary" onClick={() => setFilters(NO_FILTERS)}>
              Xóa bộ lọc
            </button>
          </div>
        </Panel>
      ) : (
        BLOCKS.filter((block) => !filters.block || filters.block === block.id).map((block) => {
          const progress = stats.blocks.find((item) => item.id === block.id)!;
          const groups = shownGroups.filter((group) => group.block === block.id);
          // Đánh số nhóm theo thứ tự trong khối (không đổi khi đang lọc).
          const groupRows = numberGroups(groups).map(({ group, number }) => ({
            group,
            number,
            rows: rowsOf(group, true),
          }));
          const visibleRows = groupRows.filter(
            (item) => !filtering || item.rows.length > 0 || item.group.picker,
          );
          // Gom các nhóm liên tiếp cùng một mục nhiều phần vào một khung chung.
          const parts: ReactNode[] = [];
          for (let index = 0; index < visibleRows.length;) {
            const first = visibleRows[index];
            const renderGroup = (item: (typeof visibleRows)[number]) => (
              <GroupSection
                key={item.group.id}
                group={item.group}
                number={item.number}
                progress={stats.groups.get(item.group.id)}
                courses={item.rows}
                data={data}
                focus={focus}
                filtering={filtering}
              />
            );
            if (!(first.group.section in SECTIONS)) {
              parts.push(renderGroup(first));
              index += 1;
              continue;
            }
            const members: typeof visibleRows = [];
            while (
              index < visibleRows.length &&
              visibleRows[index].group.section === first.group.section
            )
              members.push(visibleRows[index++]);
            parts.push(
              <SectionGroup
                key={`section-${first.group.section}`}
                section={first.group.section}
                number={first.number.split(".")[0]}
                groups={stats.groups}
              >
                {members.map(renderGroup)}
              </SectionGroup>,
            );
          }
          const anyRows = groupRows.some((item) => item.rows.length > 0);
          if (filtering && !anyRows && block.id !== "graduation") return null;
          const isOpen = filtering ? true : !!open[block.id];
          return (
            <section
              key={block.id}
              className={`block${isOpen ? " is-open" : ""}`}
              id={`block-${block.id}`}
            >
              <button
                className="block-head"
                aria-expanded={isOpen}
                onClick={() => setOpen((value) => ({ ...value, [block.id]: !value[block.id] }))}
              >
                <span className="caret" aria-hidden="true" />
                <span className="display">{block.name}</span>
                <span className="badge">
                  {progress.earned} / {progress.required} TC
                </span>
                <Bar
                  value={progress.earned}
                  max={progress.required}
                  small
                  label={`Tiến độ khối ${block.name}`}
                />
              </button>
              {isOpen && (
                <div className="block-body">
                  {block.id === "graduation" && <GraduationChooser data={data} />}
                  {parts}
                </div>
              )}
            </section>
          );
        })
      )}

      {(!filtering || peRows.length > 0) && (
        <PeSection
          data={data}
          open={filtering || !!open.pe}
          onToggle={() => setOpen((value) => ({ ...value, pe: !value.pe }))}
          courses={peRows}
          focus={focus}
        />
      )}
      <ConditionsPanel data={data} />

      {filterSheet && (
        <Modal
          title="Bộ lọc"
          onClose={() => setFilterSheet(false)}
          footer={
            <>
              <button
                className="btn"
                onClick={() => setFilters({ ...NO_FILTERS, query: filters.query })}
              >
                Xóa lọc
              </button>
              <button className="btn btn-primary" onClick={() => setFilterSheet(false)}>
                Xem {visible} học phần
              </button>
            </>
          }
        >
          <div style={{ display: "grid", gap: 10 }}>
            <FilterSelects filters={filters} set={set} data={data} />
          </div>
        </Modal>
      )}
    </>
  );
}
