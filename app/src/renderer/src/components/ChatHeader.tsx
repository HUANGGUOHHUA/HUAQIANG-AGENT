import {
  Bot,
  FolderOpen,
  Moon,
  PanelRightClose,
  PanelRightOpen,
  Settings2,
  ShieldCheck,
  Sun
} from 'lucide-react'
import type { UiSettings } from '../../../shared/types'
import { cn, shortPath } from '../lib/utils'

interface ChatHeaderProps {
  title: string
  settings: UiSettings
  running: boolean
  rightOpen: boolean
  theme: 'dark' | 'light'
  onToggleTheme: () => void
  onToggleRight: () => void
  onOpenSettings: () => void
  onChooseWorkspace: () => void
  view: 'chat' | 'avatar' | 'guardian'
  onToggleView: () => void
  onToggleGuardian: () => void
  mode: 'chat' | 'work'
  onModeChange: (mode: 'chat' | 'work') => void
}

export default function ChatHeader({
  title,
  settings,
  running,
  rightOpen,
  theme,
  onToggleTheme,
  onToggleRight,
  onOpenSettings,
  onChooseWorkspace,
  view,
  onToggleView,
  onToggleGuardian,
  mode,
  onModeChange
}: ChatHeaderProps): React.JSX.Element {
  return (
    <header className="main-header">
      <div className="main-title-wrap">
        <div className="main-eyebrow">
          <span>华强以太</span>
          <span className="eyebrow-sep">/</span>
          <span>LOCAL AGENT</span>
          {running && (
            <span className="header-running">
              <i /> 运行中
            </span>
          )}
        </div>
        <h2 className="main-title">{title}</h2>
      </div>

      <div className="header-actions">
        <div className="mode-switch" role="group" aria-label="模式">
          <button
            type="button"
            className={cn(mode === 'chat' && 'active')}
            onClick={() => onModeChange('chat')}
            title="聊天模式：只对话，不调用工具"
          >
            聊天
          </button>
          <button
            type="button"
            className={cn(mode === 'work' && 'active')}
            onClick={() => onModeChange('work')}
            title="工作模式：可读写文件、执行命令、调用工具"
          >
            工作
          </button>
        </div>
        <button
          type="button"
          className="header-workspace"
          onClick={onChooseWorkspace}
          title={`切换工作区：${settings.workspace}`}
        >
          <FolderOpen size={14} strokeWidth={1.8} />
          <span>{shortPath(settings.workspace, 36)}</span>
        </button>
        <span className="header-divider" />
        <button
          type="button"
          className={cn('icon-btn', rightOpen && 'active')}
          onClick={onToggleRight}
          title={rightOpen ? '收起侧栏' : '展开侧栏'}
          aria-label="切换右侧栏"
        >
          {rightOpen ? <PanelRightClose size={17} /> : <PanelRightOpen size={17} />}
        </button>
        <button
          type="button"
          className={cn('icon-btn', view === 'guardian' && 'active')}
          onClick={onToggleGuardian}
          title={view === 'guardian' ? '返回对话' : '社区守护工作台'}
          aria-label="切换社区守护视图"
        >
          <ShieldCheck size={17} />
        </button>
        <button
          type="button"
          className={cn('icon-btn', view === 'avatar' && 'active')}
          onClick={onToggleView}
          title={view === 'avatar' ? '返回对话' : '数字人模式'}
          aria-label="切换数字人视图"
        >
          <Bot size={17} />
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={onToggleTheme}
          title={theme === 'light' ? '切换到深色主题' : '切换到白色主题'}
          aria-label={theme === 'light' ? '切换到深色主题' : '切换到白色主题'}
        >
          {theme === 'light' ? <Moon size={17} /> : <Sun size={17} />}
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={onOpenSettings}
          title="设置"
          aria-label="设置"
        >
          <Settings2 size={17} />
        </button>
      </div>
    </header>
  )
}
