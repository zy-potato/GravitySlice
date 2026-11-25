/** 徽标上的数字：> 99 显示 99+（DATA §34.6） */
export function formatUnread(count: number): string {
  return count > 99 ? '99+' : String(count)
}
