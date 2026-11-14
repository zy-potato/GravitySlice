import { useEffect } from 'react'
import { toast } from 'sonner'
import { DataError, REPORT_REASON_MAX, data } from '@/data'
import { useShell } from '@/app/shell/ShellContext'
import { SafetySheet, type SafetySubject } from '@/components/SafetySheet'

/** 举报与拉黑的对象：界面展示用的 subject + 接口要的 id */
export interface SafetyTarget extends SafetySubject {
  /** 对方的访客 id（拉黑对象；kind = visitor 时也是举报对象） */
  visitorId: string
  /** kind = signal 时举报的信号 id */
  signalId?: string
}

export interface SafetyDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  target: SafetyTarget | null
  /** 拉黑成功之后（外壳已通知各处刷新）：房间页据此退回「消息」 */
  onBlocked?: () => void
  /** 拉黑后触发按钮所在的行会被移除：关闭时焦点的兜底目标（见 SafetySheet） */
  returnFallback?: () => HTMLElement | null
}

function reasonOf(error: unknown, fallback: string): string {
  return error instanceof DataError ? error.reason : fallback
}

/**
 * 举报与拉黑的数据接线（DATA §18.10）：界面见 SafetySheet。
 * 举报成功一律「已收到举报」（重复举报同样，不暴露是否举报过）；拉黑成功轻提示后通知外壳刷新房间、我的信号、附近与搭子。
 */
export function SafetyDrawer({ open, onOpenChange, target, onBlocked, returnFallback }: SafetyDrawerProps) {
  const { visitorId, notifyBlocked } = useShell()

  // 打开时收起还挂着的轻提示：手机上它浮在底部，会盖住抽屉里的选项（同「发起」抽屉）
  useEffect(() => {
    if (open) toast.dismiss()
  }, [open])

  async function report(reason: string): Promise<boolean> {
    if (!target) return false
    const signalId = target.kind === 'signal' ? target.signalId : undefined
    try {
      await data.report(visitorId, {
        targetType: signalId ? 'signal' : 'visitor',
        targetId: signalId ?? target.visitorId,
        reason: reason.slice(0, REPORT_REASON_MAX),
      })
      toast.success('已收到举报', { id: 'safety-report' })
      return true
    } catch (error) {
      // 失败时抽屉还开着：提示放顶部，不盖住抽屉里的按钮
      toast.error(reasonOf(error, '没提交成功，请稍后重试'), { id: 'safety-report', position: 'top-center' })
      return false
    }
  }

  async function block(): Promise<boolean> {
    if (!target) return false
    try {
      await data.block(visitorId, target.visitorId)
      toast.success(`已拉黑${target.name}`, { id: 'safety-block' })
      notifyBlocked()
      onBlocked?.()
      return true
    } catch (error) {
      toast.error(reasonOf(error, '没拉黑成功，请稍后重试'), { id: 'safety-block', position: 'top-center' })
      return false
    }
  }

  return (
    <SafetySheet
      open={open}
      onOpenChange={onOpenChange}
      subject={target}
      onReport={report}
      onBlock={block}
      returnFallback={returnFallback}
    />
  )
}
