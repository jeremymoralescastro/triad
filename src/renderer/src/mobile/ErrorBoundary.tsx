import { Component, type ReactNode } from 'react'

/** If a screen crashes, show a way back instead of a blank app (the music keeps playing either way). */
export class ErrorBoundary extends Component<{ children: ReactNode; label?: string; onReset?: () => void }, { error: Error | null }> {
  state: { error: Error | null } = { error: null }
  static getDerivedStateFromError(error: Error) { return { error } }
  componentDidCatch(error: Error) { console.error('[ui] crashed:', error) }
  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="grid h-full place-items-center p-6 text-center">
        <div>
          <p className="text-[15px] font-semibold">{this.props.label ?? 'Something went wrong here.'}</p>
          <p className="mt-1 text-[12.5px] text-mute">{String(this.state.error.message || this.state.error)}</p>
          <button onClick={() => { this.setState({ error: null }); this.props.onReset?.() }} className="lens mt-4 h-10 rounded-full px-5 text-[14px] font-semibold">Try again</button>
        </div>
      </div>
    )
  }
}
