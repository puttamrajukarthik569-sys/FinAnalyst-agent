import { Component } from "react";

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error, info) {
    console.error("FinPulse encountered a rendering error.", error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <main className="runtime-error" role="alert">
          <section className="runtime-error-card">
            <p className="eyebrow">FINPULSE / RECOVERY</p>
            <h1>This workspace couldn’t load.</h1>
            <p>Reload the app to try again. Your financial data has not been changed.</p>
            <button className="button button-primary btn-aurora-glow" onClick={() => window.location.reload()}>
              Reload app
            </button>
          </section>
        </main>
      );
    }

    return this.props.children;
  }
}
