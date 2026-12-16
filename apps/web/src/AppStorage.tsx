import { useState } from 'react'
import { Database, ChevronRight } from 'lucide-react'
import { Dialog } from '@pulse/ui'
import { time } from './model'
import type { AppStorage } from './appCatalog'

const warnings = {
  load: '部分记录未能恢复，请检查本机应用记录目录。',
  write: '最近一次保存失败，请检查磁盘空间和写入权限。',
  cleanup: '保存已关闭，部分磁盘记录未能清除。',
}

export function AppStorageControl({
  state,
  host,
  paused,
  refresh,
  notify,
}: {
  state: AppStorage
  host: string
  paused: boolean
  refresh: () => void
  notify: (message: string) => void
}) {
  const [open, show] = useState(false)
  const [saving, begin] = useState(false)
  const [removing, confirm] = useState(false)
  const [error, fail] = useState(false)
  const cleanup = state.warning === 'cleanup'
  const label = state.warning ? '存储异常' : state.enabled ? '本机保存' : '仅内存'
  async function change(enabled: boolean, dismiss: () => void) {
    if (paused || saving || !state.canManage) return
    begin(true)
    fail(false)
    try {
      const result = await fetch('/api/apps/storage', {
        method: 'PUT',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-Pulse-Storage': '1' },
        body: JSON.stringify({ enabled }),
        signal: AbortSignal.timeout(8000),
      })
      if (!result.ok || (await result.json()).enabled !== enabled) throw Error()
      dismiss()
      notify(enabled ? '已开启应用记录保存' : '已关闭保存并清除磁盘记录')
    } catch {
      fail(true)
    } finally {
      begin(false)
      refresh()
    }
  }
  return (
    <>
      <button
        type="button"
        className="app-storage-open"
        data-warning={state.warning}
        aria-haspopup="dialog"
        onClick={() => {
          confirm(false)
          fail(false)
          show(true)
        }}
      >
        <Database size={15} aria-hidden />
        运行记录 · {label}
        <ChevronRight size={14} aria-hidden />
      </button>
      {open && (
        <Dialog title="应用运行记录" close={() => show(false)}>
          {(dismiss) => (
            <div className="app-inspector app-help">
              <h3>
                <Database size={17} aria-hidden />
                {host} · {label}
              </h3>
              {state.warning && <p role="alert">{warnings[state.warning]}</p>}
              {state.enabled ? (
                <p>
                  约每 30 秒保存一次，重启后可回看最近 24 小时。
                  {state.savedAt ? '上次保存于 ' + time(state.savedAt) + '。' : '等待首次保存。'}
                </p>
              ) : (
                <p>重启看板后内存记录会清空。开启保存后，从当前 30 秒分组开始保留最近 24 小时的记录。</p>
              )}
              <p>
                记录包含应用名、监听地址和端口、资源峰值、定时检查结果及事件。所有看板访客可见。不会记录命令行或网页内容。
              </p>
              {!state.canManage && <p>仅能在这台主机上修改保存设置。</p>}
              {state.canManage && paused && <p>请先恢复实时更新。</p>}
              {removing && (
                <p role="alert">确认清除本机磁盘上的应用记录？将继续在内存中记录，硬件历史保留。</p>
              )}
              {error && <p role="alert">未能确认更改，请检查本机存储状态后重试。</p>}
              <div className="app-storage-actions">
                <button
                  type="button"
                  disabled={saving}
                  onClick={removing ? () => confirm(false) : dismiss}
                >
                  {removing ? '取消' : '关闭'}
                </button>
                {state.canManage &&
                  (state.enabled || cleanup ? (
                    <button
                      type="button"
                      disabled={paused || saving}
                      data-destructive
                      onClick={removing ? () => void change(false, dismiss) : () => confirm(true)}
                    >
                      {saving
                        ? '正在清除…'
                        : removing
                          ? '确认清除'
                          : cleanup
                            ? '重试清除'
                            : '关闭并清除磁盘记录'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={paused || saving}
                      onClick={() => void change(true, dismiss)}
                    >
                      {saving ? '正在开启…' : '开启本机保存'}
                    </button>
                  ))}
              </div>
            </div>
          )}
        </Dialog>
      )}
    </>
  )
}
