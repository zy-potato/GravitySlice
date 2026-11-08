import { Toaster } from 'sonner'

/** 全站轻提示：顶部居中、胶囊形、surface 底 + 1px 描边、无阴影（DESIGN §8） */
export function AppToaster({ theme = 'system' }: { theme?: 'light' | 'dark' | 'system' }) {
  return (
    <Toaster
      position="top-center"
      containerAriaLabel="通知"
      theme={theme}
      toastOptions={{
        style: {
          background: 'var(--surface)',
          border: '1px solid var(--line)',
          borderRadius: '999px',
          color: 'var(--text)',
          fontSize: '15px',
          lineHeight: '22px',
          boxShadow: 'none',
          padding: '10px 20px',
        },
      }}
    />
  )
}
