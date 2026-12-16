import { useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChevronRight } from 'lucide-react'
import { Dialog } from '@pulse/ui'

type Entry = { label: string; meta?: ReactNode; alert?: boolean }

export function ReadoutButton({ label, meta, alert, open }: Entry & { open: () => void }) {
  return (
    <button
      className="readout-trigger"
      type="button"
      aria-haspopup="dialog"
      data-alert={alert || undefined}
      onClick={(event) => {
        event.currentTarget.focus({ preventScroll: true })
        open()
      }}
    >
      <span>{label}</span>
      {meta != null && <small>{meta}</small>}
      <ChevronRight size={16} aria-hidden />
    </button>
  )
}

export function ReadoutDialog({
  title,
  children,
  close,
  toolbar,
  scrollKey,
}: {
  title: string
  children: ReactNode
  close: () => void
  toolbar?: ReactNode
  scrollKey?: string
}) {
  return createPortal(
    <Dialog title={title} color="var(--aqua)" close={close} toolbar={toolbar} scrollKey={scrollKey}>
      <div className="readout-content">{children}</div>
    </Dialog>,
    document.body,
  )
}

export function Readout({
  title,
  children,
  showTrigger = true,
  ...entry
}: Entry & { title?: string; children: ReactNode; showTrigger?: boolean }) {
  const [opened, show] = useState(false)
  return (
    <>
      {showTrigger && <ReadoutButton {...entry} open={() => show(true)} />}
      {opened && (
        <ReadoutDialog title={title ?? entry.label} close={() => show(false)}>
          {children}
        </ReadoutDialog>
      )}
    </>
  )
}
