import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: null,
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected UI error occurred.',
    };
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Deliberately avoid logging sensitive candidate/profile details from component state.
  }

  private handleReset = (): void => {
    this.props.onReset?.();
    this.setState({ hasError: false, errorMessage: null });
  };

  override render() {
    if (this.state.hasError) {
      return (
        <section className="resume-card" role="alert" data-testid="ui-error-boundary">
          <h2 className="section-title">Workspace Error</h2>
          <p className="muted-note">
            JobMatch AI hit a rendering error: {this.state.errorMessage}
          </p>
          <button
            type="button"
            className="primary-button"
            onClick={this.handleReset}
          >
            Recover Workspace
          </button>
        </section>
      );
    }
    return this.props.children;
  }
}
