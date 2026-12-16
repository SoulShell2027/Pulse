import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Stage } from './scene/Stage'
import type { Data } from './model'
import '@pulse/ui/style.css'
import './style.css'

// Standalone viewer. Does not load the dashboard, its API client or device list.
declare const __PREVIEW__: Data

function Preview() {
  const [paused, pause] = useState(false)
  return (
    <Stage
      showcase
      data={__PREVIEW__}
      gpu={__PREVIEW__.live.gpus[0]}
      detail={() => {}}
      onHost={() => {}}
      paused={paused}
      error={false}
      onPause={() => pause(!paused)}
    />
  )
}
createRoot(document.getElementById('root')!).render(<Preview />)
