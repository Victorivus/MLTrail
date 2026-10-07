/**
 * Course data access: the only place that talks to /api/courses and to
 * /api/predictions for courses. Components use these hooks.
 */
import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";

import { unwrap, type ApiClient } from "@/lib/api/client";
import { useApi } from "@/lib/api/context";
import { apiErrorFromResponse, isApiError, networkError } from "@/lib/api/errors";
import type {
  CourseDetail,
  CourseSummary,
  CourseUpdate,
  Prediction,
  PredictionRequest,
} from "@/lib/api/schema";

export const courseKeys = {
  all: ["courses"] as const,
  list: ["courses", "list"] as const,
  detail: (id: string) => ["courses", "detail", id] as const,
};

/** While the worker fetches terrain tiles; the API answers "ready" or "unavailable" after. */
export const DEM_POLL_MS = 2500;

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export function isDemPending(course: { dem_status: string } | undefined): boolean {
  return course?.dem_status === "pending";
}

export function coursesQueryOptions(api: ApiClient) {
  return queryOptions({
    queryKey: courseKeys.list,
    queryFn: async () => (await unwrap(api.GET("/api/courses"))).items,
    refetchInterval: (query) =>
      query.state.data?.some((course) => isDemPending(course)) ? DEM_POLL_MS : false,
  });
}

/** The user's saved courses, most recently updated first. */
export function useCourses() {
  return useQuery(coursesQueryOptions(useApi()));
}

export function courseQueryOptions(api: ApiClient, courseId: string) {
  return queryOptions({
    queryKey: courseKeys.detail(courseId),
    queryFn: ({ signal }) =>
      unwrap(
        api.GET("/api/courses/{course_id}", { params: { path: { course_id: courseId } }, signal }),
      ),
    // Poll until the terrain model is ready (or known to be unavailable).
    refetchInterval: (query) => (isDemPending(query.state.data) ? DEM_POLL_MS : false),
  });
}

export function useCourse(courseId: string) {
  return useQuery(courseQueryOptions(useApi(), courseId));
}

function summaryOf(course: CourseDetail): CourseSummary {
  return {
    id: course.id,
    name: course.name,
    distance_km: course.distance_km,
    gain_m: course.gain_m,
    loss_m: course.loss_m,
    dem_status: course.dem_status,
    created_at: course.created_at,
    updated_at: course.updated_at,
  };
}

/** Puts a fresh course into the detail cache and the list, without a refetch. */
function storeCourse(queryClient: QueryClient, course: CourseDetail): void {
  queryClient.setQueryData(courseKeys.detail(course.id), course);
  queryClient.setQueryData<CourseSummary[]>(courseKeys.list, (old) => {
    if (!old) return old;
    const rest = old.filter((item) => item.id !== course.id);
    return [summaryOf(course), ...rest];
  });
}

export interface UploadProgress {
  loaded: number;
  total: number;
}

export interface UploadResult {
  course: CourseDetail;
  /** False when the same file had already been uploaded (200): the existing course. */
  created: boolean;
}

/**
 * `fetch` for one request, over XMLHttpRequest, because fetch can't report
 * upload progress. The request has already been through the client's
 * middleware (CSRF header), so its headers are copied as they are.
 */
function progressFetch(body: FormData, onProgress: (progress: UploadProgress) => void) {
  return (request: Request): Promise<Response> =>
    new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open(request.method, request.url);
      xhr.withCredentials = true;
      request.headers.forEach((value, key) => {
        // The browser sets the multipart boundary itself.
        if (key.toLowerCase() !== "content-type") xhr.setRequestHeader(key, value);
      });
      // Text, not a Blob: the answers are JSON, and a string body works with every Response.
      xhr.responseType = "text";
      xhr.upload.addEventListener("progress", (event) => {
        if (event.lengthComputable) onProgress({ loaded: event.loaded, total: event.total });
      });
      xhr.addEventListener("load", () => {
        const headers = new Headers();
        for (const line of xhr
          .getAllResponseHeaders()
          .trim()
          .split(/[\r\n]+/)) {
          const at = line.indexOf(":");
          if (at > 0) headers.append(line.slice(0, at).trim(), line.slice(at + 1).trim());
        }
        const status = xhr.status;
        const nullBody = status === 204 || status === 304;
        resolve(new Response(nullBody ? null : xhr.responseText, { status, headers }));
      });
      xhr.addEventListener("error", () => {
        reject(new TypeError("Network request failed"));
      });
      xhr.addEventListener("abort", () => {
        reject(new DOMException("Aborted", "AbortError"));
      });
      request.signal.addEventListener("abort", () => {
        xhr.abort();
      });
      xhr.send(body);
    });
}

export function useUploadCourse() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      file,
      onProgress,
      signal,
    }: {
      file: File;
      onProgress?: (progress: UploadProgress) => void;
      signal?: AbortSignal;
    }): Promise<UploadResult> => {
      const form = new FormData();
      form.append("file", file, file.name);
      let result;
      try {
        result = await api.POST("/api/courses", {
          // The schema types the multipart part as a string; the serializer sends the real file.
          body: { file: file.name },
          bodySerializer: () => form,
          ...(signal ? { signal } : {}),
          ...(onProgress && typeof XMLHttpRequest !== "undefined"
            ? { fetch: progressFetch(form, onProgress) }
            : {}),
        });
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") throw error;
        throw networkError(error);
      }
      if (!result.response.ok) throw apiErrorFromResponse(result.response, result.error);
      return { course: result.data as CourseDetail, created: result.response.status === 201 };
    },
    onSuccess: ({ course }) => {
      storeCourse(queryClient, course);
      return queryClient.invalidateQueries({ queryKey: courseKeys.list });
    },
  });
}

/** PATCH a course; used for renames and for the debounced save of splits and settings. */
export function updateCourse(api: ApiClient, courseId: string, body: CourseUpdate) {
  return unwrap(
    api.PATCH("/api/courses/{course_id}", { params: { path: { course_id: courseId } }, body }),
  );
}

export function useUpdateCourse(courseId: string) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CourseUpdate) => updateCourse(api, courseId, body),
    onSuccess: (course) => {
      storeCourse(queryClient, course);
    },
  });
}

export function useDeleteCourse() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (courseId: string) => {
      await unwrap(
        api.DELETE("/api/courses/{course_id}", { params: { path: { course_id: courseId } } }),
      );
    },
    onSuccess: (_data, courseId) => {
      queryClient.setQueryData<CourseSummary[]>(courseKeys.list, (old) =>
        old?.filter((course) => course.id !== courseId),
      );
      queryClient.removeQueries({ queryKey: courseKeys.detail(courseId) });
      return queryClient.invalidateQueries({ queryKey: courseKeys.list });
    },
  });
}

export function usePredictCourse() {
  const api = useApi();
  return useMutation({
    mutationFn: (body: PredictionRequest & { course_id: string }): Promise<Prediction> =>
      unwrap(api.POST("/api/predictions", { body })),
  });
}

/** Why a prediction can't run until the user (re)trains their model, if that is the error. */
export function modelProblem(error: unknown): "noModel" | "staleModel" | null {
  if (!isApiError(error) || error.status !== 409) return null;
  if (error.type.endsWith("/no-active-model")) return "noModel";
  if (error.type.endsWith("/stale-model")) return "staleModel";
  return null;
}
