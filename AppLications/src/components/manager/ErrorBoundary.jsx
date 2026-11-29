import React from 'react';

// A tab that throws must not take the whole manager down. The boundary is
// keyed by tab id in SteamManager, so switching tabs also clears the error.
class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('[SteamManager] tab render failed:', error, info?.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="sm-empty" role="alert">
        <p>This tab failed to render.</p>
        <p style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 6 }}>
          {String(this.state.error?.message ?? this.state.error)}
        </p>
        <button
          className="sm-btn primary"
          style={{ marginTop: 12 }}
          onClick={() => this.setState({ error: null })}
        >
          Retry
        </button>
      </div>
    );
  }
}

export default ErrorBoundary;
