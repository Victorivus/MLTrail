import { createContext, useContext } from "react";

import type { CourseEditor } from "./use-course-editor";

/** The course editor, shared by the course page's panels (map, profile, tools, segments). */
export const CourseEditorContext = createContext<CourseEditor | null>(null);

export function useEditor(): CourseEditor {
  const editor = useContext(CourseEditorContext);
  if (!editor) throw new Error("useEditor must be used inside <CourseEditorContext>");
  return editor;
}
