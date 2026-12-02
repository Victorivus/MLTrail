import { createFileRoute, redirect } from "@tanstack/react-router";

/** The course list is now the Prediction page's GPX tab; old links and bookmarks land there. */
export const Route = createFileRoute("/_app/courses/")({
  beforeLoad: () => {
    throw redirect({ to: "/prediction", search: { tab: "gpx" }, replace: true });
  },
});
