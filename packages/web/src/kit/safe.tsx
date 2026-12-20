// What cannot be drawn takes only itself down: a plugin's face, a page in its panel, the canvas. What is shown instead
// is the caller's to say; the console has the error.
import { Component, type ReactNode } from 'react';

interface Props {
  name: string; instead: ReactNode | ((again: () => void) => ReactNode); children: ReactNode;
  /** What it is drawn from: another is another try. */
  from?: string | null;
}

export class Safe extends Component<Props, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e: unknown) { console.error(`[fleet] ${this.props.name} could not be drawn:`, e); }
  componentDidUpdate(before: Props) { if (this.state.failed && before.from !== this.props.from) this.again(); }
  private readonly again = () => this.setState({ failed: false });
  render() {
    if (!this.state.failed) return this.props.children;
    const { instead } = this.props;
    return typeof instead === 'function' ? instead(this.again) : instead;
  }
}
