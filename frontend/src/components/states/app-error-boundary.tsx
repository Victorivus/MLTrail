import { Component, type ErrorInfo, type ReactNode } from "react";

/**
 * Last-resort boundary around the whole app (providers included). Route
 * errors are caught by each route's errorComponent first; this only renders
 * if something outside the router throws. It must not depend on i18n or the
 * router, which may be what failed, so its fallback is passed in.
 */
interface Props {
  fallback: (error: unknown) => ReactNode;
  children: ReactNode;
}

interface State {
  error: unknown;
  hasError: boolean;
}

export class AppErrorBoundary extends Component<Props, State> {
  override state: State = { error: null, hasError: false };

  static getDerivedStateFromError(error: unknown): State {
    return { error, hasError: true };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error("Unhandled error", error, info.componentStack);
  }

  override render(): ReactNode {
    return this.state.hasError ? this.props.fallback(this.state.error) : this.props.children;
  }
}
