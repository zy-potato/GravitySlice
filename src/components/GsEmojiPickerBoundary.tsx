import { Component, type ReactNode } from 'react'

/**
 * 面板分块没加载出来（断网、应用刚更新）：就地一行提示，不波及所在页面。
 */
export class GsEmojiPickerBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? (
      <p role="alert" className="text-xs text-text-secondary">
        表情没加载出来，刷新后再试
      </p>
    ) : (
      this.props.children
    )
  }
}
